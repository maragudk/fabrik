# Permissions

What an OAuth client may do with an account: the `atproto` base scope, the transition scopes, granular permissions by resource type, the scope string syntax, permission sets, and how to request and roll out scopes. Read it when choosing an app's scopes, writing the `scope` in client metadata, designing a permission set, or debugging a request the PDS rejects for lack of permission. The OAuth flow itself is in `oauth.md`.

Granular permissions and permission sets arrived in late 2025 and replace the `transition:*` scopes that older code and older memory reach for. `space` permissions are newer still.

## What goes in a scope

An OAuth `scope` is a space-separated list. Each item is one of:

- `atproto` -- required in every request. Alone, it is a complete "sign in with atproto": the app learns the account's DID and gets no access to anything.
- A granular permission, such as `repo:com.example.post`.
- A permission set reference, such as `include:com.example.authBasicFeatures`.
- A transition scope.

The `scope` in the client metadata lists everything the client might ever request. One authorization request may ask for any subset. (The Permission Requests guide says the two "need to match"; the spec and the OAuth Patterns guide both say subset.)

Permissions describe abilities, not endpoints, and cover only what needs the account's authority. Reading public records needs no permission at all, which is why `repo` is about writes only.

## Transition scopes

| Scope | Grants |
|---|---|
| `transition:generic` | The old app-password level: write any record type, upload blobs, read and write preferences, call or proxy most endpoints on any service, and mint service auth tokens for them. No account management, no DMs. |
| `transition:chat.bsky` | The `chat.bsky.*` endpoints. Does nothing without `transition:generic`. |
| `transition:email` | The email address and its confirmation status, returned by `com.atproto.server.getSession`. |

Avoid them in new apps. `transition:generic` lets an app rewrite or delete records belonging to every other app the user has, and the consent screen says so. The spec's stated goal is to deprecate and remove them.

## Resource types

| Resource | Grants | Positional parameter | Other parameters | Allowed in a permission set |
|---|---|---|---|---|
| `repo` | Writing records in the public repository | `collection` | `action` | Yes |
| `rpc` | Authenticated calls to other services | `lxm` | `aud`, `inheritAud` | Yes |
| `blob` | Uploading blobs | `accept` | | No |
| `identity` | Changing the handle or DID document | `attr` | | No |
| `account` | Hosting details such as the email address | `attr` | `action` | No |
| `space` | Reading, writing, and managing Spaces | `spaceType` | `authority`, `skey`, `collection`, `action`, `manage` | Yes |

`repo`:

- `collection` -- one or more record type NSIDs, or `*` for every collection.
- `action` -- any of `create`, `update`, `delete`. Default: all three.

`rpc` covers both requests proxied through the PDS (the `atproto-proxy` header) and service auth tokens from `com.atproto.server.getServiceAuth`; see `xrpc.md` for those mechanisms.

- `lxm` -- one or more endpoint NSIDs, or `*`.
- `aud` -- the target service as a DID with a service fragment, such as `did:web:api.example.com#svc_appview`, or `*` for any service. Required in a scope string. The fragment is required too.
- `lxm` and `aud` cannot both be `*`: "any endpoint on any service" cannot be expressed in one permission.
- `inheritAud` -- only inside permission sets; see below.

`blob`:

- `accept` -- MIME types or globs such as `image/*` or `*/*`, the same syntax as `accept` on a Lexicon `blob` field.

`identity`:

- `attr` -- `handle` (update the handle, including its entry in the DID document) or `*` (full control of DID document and handle). A PDS that does not control the DID, as with `did:web`, may be unable to act on it.

`account`:

- `attr` -- `email` or `repo`. No wildcard.
- `action` -- `read` (default) or `manage`. `account:email` shows the address and verification status; with `manage` the app can also change it. `account:repo?action=manage` allows importing a whole repository as a CAR file, as in account migration; `read` on `repo` does nothing.

The spec expects more `account` and `identity` attributes, and more resource types, over time.

### `space`

The spec says this section does not yet describe the full semantics and points to proposal 0016 in `bluesky-social/proposals`. How Spaces work is in `spaces.md`. App passwords cannot access Spaces, so these permissions are the way in for apps.

| Parameter | Values | Default |
|---|---|---|
| `spaceType` (positional, required) | NSID of a space type, or `*` for all types | |
| `authority` | `self`, a DID, or `*` | `self`: spaces the account is the authority of |
| `skey` | A space key, or `*` | `*` |
| `collection` | Record type NSIDs, or `*` | The `collections` array in the space type's declaration |
| `action` | Any of `read_self`, `read`, `create`, `update`, `delete` | All |
| `manage` | Any of `create`, `update`, `delete` | None |

- `authority=*` covers spaces of any authority, including the account's own. The guide describes it as every space the user is a member of.
- `read` covers every member's repository in the space. `read_self` covers only the account's own, which is not enough to sync a space.
- The `collection` default is read from the published space type Lexicon. Publish the space type, or list `collection` explicitly.
- `manage` is about the spaces themselves: creating them, changing their policy and members, deleting them. Creating a space always needs `manage=create`.

| Scope | Grants |
|---|---|
| `space:com.example.notes?manage=create` | The user's own notes spaces: create them, read them, write the collections the type declares |
| `space:com.example.forum?authority=*` | Every forum the user belongs to: read, and write the declared collections |
| `space:com.example.forum?authority=*&action=read` | The same forums, read-only |
| `space:*?authority=*&action=read_self` | List all the user's spaces and read the user's own repository in each |

## Scope string syntax

```
resource[:positional][?name=value&name=value...]
```

- Case-sensitive, printable ASCII, no whitespace (whitespace separates scopes).
- The positional part is shorthand for the resource's positional parameter: `account:repo?action=manage` equals `account?action=manage&attr=repo`. A parameter cannot appear in both places, so `repo:com.example.a?collection=com.example.b` is invalid.
- Repeat a parameter for several values: `repo?collection=com.example.post&collection=com.example.like`, or `repo:com.example.post?action=create&action=update`.
- Percent-encode reserved characters. The spec writes the `#` of an `aud` as `%23`: `rpc:app.bsky.actor.getProfile?aud=did:web:api.bsky.app%23bsky_appview`. Several guides print a raw `#` in the same string; the scope builder emits `%23`, so use that.
- A wildcard is the whole value `*` or nothing. `repo:com.example.*` is not valid, by design, to discourage overbroad requests; list the collections or use a permission set. For `blob`, the glob forms are `*/*` and `type/*`.
- Wildcards are forbidden inside permission sets for `collection` on `repo`, `lxm`, and `spaceType`, and never exist for `account`.

Valid examples from the spec:

```
repo:app.example.profile
repo:*?action=delete
rpc:app.example.moderation.createReport?aud=*
rpc?lxm=*&aud=did:web:api.example.com%23svc_appview
blob:*/*
blob?accept=video/*&accept=text/html
identity:handle
account:email
include:app.example.authFull?aud=did:web:api.example.com%23svc_chat
```

## Permission sets

A permission set is a Lexicon whose `main` definition has type `permission-set`. It bundles permissions under a title and description that the consent screen shows instead of a list of NSIDs. Sets are public; any client may request any published set.

```json
{
  "lexicon": 1,
  "id": "com.example.authBasicFeatures",
  "defs": {
    "main": {
      "type": "permission-set",
      "title": "Basic App Functionality",
      "title:lang": { "ja": "基本的なアプリ機能" },
      "detail": "Creation of posts and interactions",
      "permissions": [
        { "type": "permission", "resource": "repo", "collection": ["com.example.post"] },
        { "type": "permission", "resource": "repo", "collection": ["com.example.like"], "action": ["delete"] },
        { "type": "permission", "resource": "rpc", "inheritAud": true, "lxm": ["com.example.getFeed", "com.example.getProfile"] },
        { "type": "permission", "resource": "rpc", "aud": "*", "lxm": ["com.example.getFeedSkeleton"] }
      ]
    }
  }
}
```

Inside a set, each permission is a JSON object: `resource` plus the same parameters as in scope strings, with array parameters as arrays. `title` and `detail` are optional, as are their `title:lang` and `detail:lang` maps keyed by language code.

Request the set with `include:`, the NSID as the positional part, and optionally an `aud`:

```
include:com.example.authBasicFeatures?aud=did:web:api.example.com%23svc_appview
```

Rules:

- Audience. An `rpc` permission in a set cannot name a fixed DID. Its `aud` is either `*`, or absent with `inheritAud: true`, in which case it takes the `aud` from the `include:`. If the `include:` carries no `aud`, every inheriting `rpc` permission is invalid and dropped without an error. Setting both `aud` and `inheritAud` on one permission is invalid too.
- Namespace authority. A set can only grant resources in its own NSID group or below it. `app.example.feed.authOnlyPost` can cover `app.example.feed.post` and `app.example.feed.getPostThread`, but not `app.example.actor.profile`; `app.example.authFull`, one level up, can cover all three. There are no siblings and no parents. The one exception: a `space` permission's `spaceType` must obey this, but its `collection` may name record types from any namespace.
- Never in a set: `blob`, `account`, and `identity` permissions, and wildcard `collection`, `lxm`, or `spaceType`. An app that needs uploads adds `blob:*/*` next to the `include:`.
- Unknown parts. Servers ignore any permission in a set that has an unknown resource or an unexpected parameter name or value, and keep the rest. It is safe for forward compatibility, and it means a typo removes a permission silently.
- Naming. Start the name segment with `auth`: `com.example.authBasicFeatures`, `app.example.feed.authOnlyPost`.

Publish a set like any other Lexicon (see `lexicon.md`); authorization servers find it through Lexicon resolution.

### Resolution, caching, and updates

- The authorization server resolves each requested set when a session starts. If it cannot resolve the set and has no cached copy, the authorization request fails.
- Servers cache sets. A cached copy goes stale after at most 24 hours (the recommended value, and a firm upper bound) and no sooner than an access token's lifetime, and a failed refresh falls back to the stale copy. There is no way to purge the cache; an earlier proposal for one is not in the spec.
- An access token's permissions are fixed. When the client refreshes its tokens, the server may recompute the session's permissions from the current sets. So adding a record type or endpoint to a published set reaches existing sessions without re-authorization, within about a day.
- That only works inside the set's namespace. The session is still limited to the scopes in the original grant, so a new `include:`, a new granular scope, or anything in another namespace needs a new authorization flow.
- Removing a set or narrowing it breaks apps that rely on it.

## Requesting permissions

A minimal client metadata document for an app with its own record types, from the Permission Sets guide (a public client):

```json
{
  "client_id": "https://example.com/oauth-client-metadata.json",
  "client_name": "My Example App",
  "client_uri": "https://example.com",
  "redirect_uris": ["https://example.com/oauth/callback"],
  "grant_types": ["authorization_code", "refresh_token"],
  "response_types": ["code"],
  "scope": "atproto repo:com.example.post repo:com.example.like blob:*/*",
  "token_endpoint_auth_method": "none",
  "dpop_bound_access_tokens": true
}
```

Choosing what to request:

- Ask for what the features need and no more. Every extra set or scope lengthens the consent screen.
- Building a client for an existing service: use the set that service publishes.
- Building your own Lexicons: publish a set for them. Request individual scopes when there are only a few.
- `blob`, `account`, and `identity` are always individual scopes.
- These combine: one or more `include:` items plus a few individual scopes is the usual shape.

Published sets the docs name: `app.bsky.authFullApp` (a full Bluesky client), `app.bsky.authCreatePosts` (posting only), and `place.stream.authFull` (Stream.place). The scope builder's catalog pairs the `app.bsky` sets with `aud=did:web:api.bsky.app%23bsky_appview`, lists more of them (`authViewAll`, `authDeleteContent`, `authManageProfile`, and others), and has `chat.bsky.authFullChatClient` with `aud=did:web:api.bsky.app%23bsky_chat`. For Bluesky profile data alone, the guide suggests `rpc:app.bsky.actor.getProfile` with the same app view audience.

The scope builder at https://atproto.com/guides/scope-builder assembles a scope string interactively from that catalog and from any set given as an `at://` URI or a lexicon.garden link. It is the quickest way to get the current names and audiences right. Its output is a request, not a grant.

### Progressive requests

Because a flow may request a subset of the metadata `scope`, an app can start small and ask for more when a feature needs it. The docs show two patterns, in TypeScript only:

- Before sign-in, let the user pick features and build the scope string from the picks.
- For a signed-in user, start a new authorization flow with the larger scope, remember the old session alongside the pending request, and replace the old session in the callback. Store the preference so later logins ask for the larger scope directly.

A permission set makes the second pattern unnecessary for growth inside the app's own namespace. In Go, indigo's high-level flow always requests the configured scopes; see `oauth.md`.

### Granted is not requested

The token response's `scope` lists what the user approved, and the user may decline individual permissions while approving the rest. `account:email` is the one the docs single out. Record the granted scopes per session and gate features on them, not on what was requested.

### Rolling out a change

- New scopes need user approval, so existing users must re-authorize before the app can use them.
- Deploy the updated `oauth-client-metadata.json` before the app version that requests the new scopes. A request for a scope the metadata does not declare is invalid, and servers cache metadata for an unspecified time.
- A new or changed permission set must be published first as well, and existing sessions see the change only at their next token refresh after the server's cache turns over.

## Sources

- https://atproto.com/specs/permission
- https://atproto.com/specs/oauth (authorization scopes, transitional scopes)
- https://atproto.com/specs/lexicon (the `permission-set` and `permission` types)
- https://atproto.com/guides/permission-requests
- https://atproto.com/guides/permission-sets
- https://atproto.com/guides/oauth-patterns (progressive scope requests)
- https://atproto.com/guides/scope-builder
- https://atproto.com/guides/private-app-tutorial (app passwords and Spaces)
