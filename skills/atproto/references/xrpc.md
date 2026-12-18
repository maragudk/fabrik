# XRPC: the HTTP API

The conventions every atproto HTTP endpoint follows (paths, parameters, errors, authentication, proxying, pagination), then the record read and write endpoints used daily and how to read your own writes. Read this when calling or implementing an endpoint, debugging an auth or status-code problem, or writing records to a PDS. OAuth is in `oauth.md`, scopes in `permissions.md`, blob upload in `blobs.md`, and WebSocket subscriptions in `sync.md`.

## Endpoints

The path is `/xrpc/<NSID>`, at the top level of the host, never under a prefix. The NSID is the `id` of the Lexicon that defines the request and response. The endpoint lives on whichever service implements it: a PDS, an AppView, a labeler.

| Lexicon type | HTTP | Semantics |
|---|---|---|
| `query` | GET | Cacheable; should not mutate state |
| `procedure` | POST | Not cacheable; may mutate state |

```text
GET /xrpc/com.atproto.repo.listRecords?repo=alice.com&collection=app.bsky.feed.post&limit=10
```

**Parameters** (the Lexicon's `parameters`) become URL query parameters:

- An array is the same name repeated.
- Booleans are the strings `true` and `false`. Strings are not quoted.
- If the schema gives a `default`, send it anyway, so that equivalent requests share a cache key.
- URL length limits in servers and client libraries bound what fits in parameters.

**Bodies.** The Lexicon declares the content type of the request and response body, either an exact MIME type or a pattern such as `image/*`. JSON bodies use the atproto data model's JSON encoding (`$link`, `$bytes`, `$type`; see `repository.md`). Send `Content-Type` whenever there is a body.

Use HTTPS on the open internet. CORS support is encouraged but not required. Whether HTTP redirects are supported is not yet decided, so do not depend on them.

## Errors and status codes

An error response is JSON:

```json
{ "error": "InvalidRequest", "message": "human-readable detail" }
```

`error` (required) is an ASCII name without whitespace that should match an error declared in the endpoint's Lexicon; branch on it. `message` (optional) is for people.

| Status | Meaning | Retry? |
|---|---|---|
| `200` | Success; a body, if any, has a `Content-Type` | |
| `400` | Invalid request, not processed | no |
| `401` | Authentication required; expect `WWW-Authenticate` | after authenticating |
| `403` | The client lacks permission | no |
| `404` | Missing resource -- or the server does not speak atproto or lacks this endpoint; the error body (or its absence) tells which | no |
| `413` | Body too large; split the request if possible | no |
| `429` | Limit exceeded; back off, honoring `Retry-After` if present | after backing off |
| `500` | Internal error | after a delay |
| `501` | Endpoint known but not implemented (also returned when a WebSocket is requested and unsupported) | no |
| `502`, `503`, `504` | Temporary or permanent downtime | after a delay |

Clients should set timeouts, retry a limited number of times, and use randomized exponential backoff. Be ready for a non-JSON error body: servers should return JSON errors for everything under `/xrpc/`, but a load balancer or reverse proxy in front often answers with HTML.

## Authentication

Not every endpoint requires authentication, and there is not yet a consistent way to find out which do (a Lexicon cannot say so). The spec lists four mechanisms:

| Mechanism | Use |
|---|---|
| OAuth | The primary client-to-server scheme. Use it for anything with an end-user login. See `oauth.md`. |
| Legacy session (password or app password) | Bearer JWTs from `com.atproto.server.createSession`. Acceptable for bots and command-line tools. |
| Admin token | HTTP Basic, for administrative endpoints on a server you run. |
| Inter-service JWT | One service calling another on behalf of an account. |

### Legacy sessions and app passwords

- `com.atproto.server.createSession` takes an account identifier (handle or email) and a password, and returns `accessJwt` and `refreshJwt`. Send the access token as `Authorization: Bearer <accessJwt>`.
- The access token lasts only a few minutes. Get a new one from `com.atproto.server.refreshSession`, authenticating with the refresh token in place of the access token.
- Log in once and keep the session. Login has a lower rate limit than other calls, so a script that logs in on every run will hit it.
- Treat both tokens as opaque strings. Their JWT fields are not a stable part of the spec.
- If you implement the server side, separate the two with the `typ` header: `at+jwt` for access (RFC 9068; "at" means access token) and `refresh+jwt` for refresh.

An app password is a separate, revocable password that logs in the same way but grants reduced permissions: no destructive account actions and no changes to authentication settings, including app passwords themselves. Clients need no special handling. App passwords usually look like `xxxx-xxxx-xxxx-xxxx`, which lets a client warn someone who is about to type their main password.

### Admin token

A temporary scheme: HTTP Basic with user `admin` and a fixed token as the password, so the request carries no identity beyond "admin". It currently covers `com.atproto.admin.*`, `com.atproto.server.createInviteCode`, and `com.atproto.server.createInviteCodes`.

### Inter-service JWT

A short-lived JWT signed with the account's atproto signing key (the key that signs repo commits). The receiver validates it against the key in the account's DID document.

| Field | Where | Required | Value |
|---|---|---|---|
| `alg` | header | yes | `ES256K` for a `k256` key, `ES256` for `p256` |
| `typ` | header | yes | `JWT` for now; a more specific value is planned |
| `kid` | header | no | Fragment of the signing key in the DID document, with the `#` and without the DID. Defaults to `#atproto` |
| `iss` | body | yes | DID of the account the request is made for |
| `aud` | body | yes | DID of the receiving service plus its service fragment, e.g. `did:web:example.com#atproto_labeler` |
| `exp` | body | yes | Expiry, UNIX seconds. Keep it short (60 seconds is a good lifetime) because there is no revocation |
| `iat` | body | yes | Creation time, UNIX seconds |
| `lxm` | body | see below | NSID of the one endpoint the token authorizes |
| `jti` | body | yes | Random nonce; receivers should use it to reject replays |

If you receive these tokens:

- Check that `aud` is your own DID and service type; otherwise a token minted for another service can be forwarded to you. A bare DID in `aud` is legacy: you may accept it for compatibility, but it means "service type undefined", not "any service".
- Accept only the key you expect, usually `#atproto`, or a specific one such as `#atproto_label` where the service calls for it. This keeps the keys registered in a DID document separated by purpose.
- Check `lxm` against the endpoint being called. The spec lists the field as optional in the JWT, says it is required for requests to authenticated XRPC endpoints, and notes it may become formally required. Always send it; decide deliberately whether to reject tokens without it.
- Two things changed in spring 2026. `iss` could previously carry a fragment; `kid` replaced that. And the reference PDS used to put a bare DID in `aud` when proxying; it is being updated to include the service fragment, so both forms are in the wild.

## Service proxying

A client talks to its user's PDS and asks it to forward a request to another service:

```text
atproto-proxy: did:web:labeler.example.com#atproto_labeler
```

The value is the service's DID and a service entry id, joined by `#`. The PDS resolves the DID, takes the endpoint URL from the matching `service` entry in the DID document, and forwards the request with an inter-service JWT issued for the user. A service that wants to be called this way therefore needs a DID document with a service entry and must validate those JWTs.

Conditions: the target DID must resolve to a well-formed document with a matching service entry; the path must be `/xrpc/<NSID>`; the request must come from an authenticated user with an active account on that PDS; and the PDS's own rate limits apply.

## Headers

| Header | Direction | Purpose |
|---|---|---|
| `Authorization` | request | Credentials, per the mechanism in use |
| `Content-Type` | both | Required when there is a body |
| `atproto-proxy` | request | Forward to another service (above) |
| `atproto-accept-labelers` | request | Labelers whose labels the response should include |
| `atproto-content-labelers` | response | Labelers that could actually be queried |
| `Atproto-Repo-Rev` | response | How far the service has indexed the caller's repo (below) |
| `WWW-Authenticate` | response | Sent with `401` |
| `Retry-After` | response | May be sent with `429` |

The labeler headers are detailed in `moderation.md`.

## Cursor pagination

Many list endpoints take a `cursor` parameter and return a `cursor` field. Omit it on the first request, send back the returned value on the next, keep every other parameter the same, and stop when a response has no cursor. The spec has not yet defined what a cursor alongside an empty page means, or a repeated cursor value, so guard a paging loop against both.

## Reading and writing records

These endpoints are implemented by the PDS that hosts the repo. `repo` accepts a handle or a DID. Parameter names below come from the `com.atproto.repo.*` Lexicons, which remain the authority.

| Endpoint | Type | Parameters or input | Returns |
|---|---|---|---|
| `com.atproto.repo.getRecord` | query | `repo`, `collection`, `rkey`; optional `cid` to ask for a specific version | `uri`, `cid`, `value` |
| `com.atproto.repo.listRecords` | query | `repo`, `collection`; optional `limit`, `cursor`, `reverse` | `records` (each `uri`, `cid`, `value`), `cursor` |
| `com.atproto.repo.createRecord` | procedure | `repo`, `collection`, `record`; optional `rkey`, `validate`, `swapCommit` | write result (below) |
| `com.atproto.repo.putRecord` | procedure | `repo`, `collection`, `rkey`, `record`; optional `validate`, `swapRecord`, `swapCommit` | write result |
| `com.atproto.repo.deleteRecord` | procedure | `repo`, `collection`, `rkey`; optional `swapRecord`, `swapCommit` | optional `commit` |
| `com.atproto.repo.applyWrites` | procedure | `repo`, `writes`; optional `validate`, `swapCommit` | one result per write |
| `com.atproto.identity.resolveHandle` | query | `handle` | `did` |

- `record` must carry its own `$type`, the collection NSID.
- `putRecord` is idempotent: it creates the record if absent and overwrites it otherwise. Use it for records with a fixed key, such as a profile at `self`.
- `applyWrites` applies a batch of creates, updates, and deletes as one transaction. Each element of `writes` is tagged with `$type` `com.atproto.repo.applyWrites#create`, `#update`, or `#delete`.
- `swapRecord` and `swapCommit` are compare-and-swap guards: the write fails unless the record's current CID, or the repo's current commit CID, equals the value given.
- `validate` has three states, which matters for your own Lexicons. `true`: the PDS must validate against the Lexicon and fails the write if it cannot find it. `false`: no Lexicon validation, though data model rules still apply (a malformed blob object is rejected at any depth). Unset: validate if the PDS knows or can resolve the Lexicon, otherwise accept ("fail-open").

A successful create or put returns:

```json
{
  "uri": "at://did:plc:u5cwb2mwiv2bfq53cjufe6yn/app.bsky.feed.post/3k4duaz5vfs2b",
  "cid": "bafyreibjifzpqj6o6wcq3hejh7y4z4z2vmiklkvykc57tw3pcbx3kxifpm"
}
```

The Lexicons also define two optional fields: `commit` (`cid` and `rev` of the resulting repo commit) and `validationStatus`, the flag that says whether Lexicon validation happened.

In Go these are `RepoGetRecord`, `RepoListRecords`, `RepoCreateRecord`, `RepoPutRecord`, `RepoDeleteRecord`, `RepoApplyWrites`, and `IdentityResolveHandle` in indigo's `api/atproto`; see `indigo-go.md`.

### Unauthenticated reads

Some endpoints need no credentials. The docs' examples:

- Bluesky's public AppView at `https://public.api.bsky.app`, for example `/xrpc/app.bsky.actor.getProfile?actor=alex.bsky.team`.
- Handle resolution by plain GET: `https://bsky.social/xrpc/com.atproto.identity.resolveHandle?handle=youraccount.bsky.social` returns `{"did": "did:plc:..."}`. For anything that matters, resolve and verify handles as `identity.md` describes; this endpoint reports what one server believes.
- A whole repo: `com.atproto.sync.getRepo` on the account's PDS (see `sync.md`).

### Backlinks

A repo answers "what did this account write", not "who links to this record". For the second question, backlink services such as Microcosm's Constellation are covered in `app-view.md`.

## Read-after-write

A write goes to the user's PDS. Every other service learns of it later, through the firehose, so an AppView's answers are eventually consistent: a user can save a change, reload, and not see it.

- A service reports its progress with the `Atproto-Repo-Rev` response header: the `rev` of the latest commit it has indexed from the *requesting* account's repo. A client that kept the `rev` of its own write can tell whether the response reflects it.
- Bluesky's PDS distribution uses this when it proxies: it reads the header on the AppView's response, looks for local records of that user newer than the given rev, and patches them into the response. This covers only the requesting user's own records, and it is "basic" behavior of that distribution, not a guarantee of the protocol.

For an app that writes to its users' repos and also indexes them:

- Use the write response. It gives the `uri` and `cid`, so store the record in your own database at once (the docs' example app does this "optimistic local insert") and show it immediately, without waiting for the event to come back through the network.
- Make the indexer's handling of that same record an upsert keyed on the AT URI, since the firehose or Tap will deliver it again. Store the `cid` on the optimistic insert too, or the row stays incomplete until the event arrives.
- If other clients call your service through a PDS, set `Atproto-Repo-Rev` on your responses so that they, or the PDS, can tell how current you are.

## Implementing a server

- Return the JSON error shape for every `/xrpc/` path, with error names from the Lexicon; this is most useful on `400`, `500`, and `502`.
- Validate input against the Lexicon. Partial validation against the data model is possible even without one.
- Blob upload, download, and PDS upload limits are in `blobs.md`.
- Set `Atproto-Repo-Rev` if you index repos and serve views of them.

## Sources

- https://atproto.com/specs/xrpc
- https://atproto.com/specs/sync (the `Atproto-Repo-Rev` header)
- https://atproto.com/specs/lexicon (validation options)
- https://atproto.com/specs/label (labeler headers)
- https://atproto.com/guides/reads-and-writes
- https://atproto.com/guides/reading-data
- https://atproto.com/guides/writing-data
- https://atproto.com/guides/sdk-auth
- https://atproto.com/guides/faq
- indigo `api/atproto` (generated from the `com.atproto.repo.*` Lexicons), for parameter and output field names
