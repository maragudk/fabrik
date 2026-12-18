# Spaces

Spaces are atproto's mechanism for non-public data: records with an access perimeter, stored in each member's own PDS and synced without relays. Read this file when a task touches private, gated, or group data, `at:space/` URIs, `space:` scopes, the `com.atproto.space.*` methods, `@atproto/lex-space`, or `jetstream-spaces`. Spaces launched to the live network as a public beta on December 1, 2026, so anything remembered about "private data on atproto" predates them.

The guides are current, but the specs lag: `/specs/space` is a short stub that defers to proposal 0016, and the AT URI, label, and permission specs each carry a note saying they do not yet cover Spaces. Facts below marked "per the proposal" come from the proposal's README, not from atproto.com. The proposal describes itself as a beta: intended for production, details may still change, with changes meant to stay backwards compatible.

## Contents

- [The model](#the-model)
- [Addressing](#addressing)
- [Space types](#space-types)
- [Reading and writing](#reading-and-writing)
- [Permissions](#permissions)
- [Sync](#sync)
- [Moderation](#moderation)
- [Designing an app on Spaces](#designing-an-app-on-spaces)
- [Sources](#sources)

## The model

A Space is a namespaced container for records under the authority of one DID. Think of it as a miniature atproto network with its own records. Three values identify it:

| Part | Syntax | Role |
|---|---|---|
| Space authority | DID | Decides who can read the Space and whose writes count as part of it. A user's own DID for personal data, or a dedicated DID for a group, so the group can change hands without anyone migrating an account. |
| Space type | NSID | The kind of Space. Resolves to a Lexicon `space` definition, and is the unit of OAuth consent. |
| Space key (`skey`) | record key syntax | Distinguishes Spaces of one type under one authority. |

What a Space is, and is not:

- **Each member writes to their own repo on their own PDS.** An account has one "space repo" per Space it writes to. The authority stores nobody else's records; a Space is the aggregate of its members' repos, and an app assembles the view, as it does for public data.
- **One record lives in exactly one Space.** Spaces are not permissions attached to individual records, and a record cannot be shared into a second Space.
- **Membership is binary.** An account is in a Space or it is not, and read access covers the whole Space. Apps implement roles and finer permissions on top.
- **Access control, not encryption.** Space data is not end-to-end encrypted and carries no cryptographic confidentiality guarantee. It sits in the PDS like any other record, so PDS hosts and every authorized app can read it.
- **Not part of the public network.** Space records never reach a relay or the firehose, and they are unreadable without access.
- **Still atmospheric.** Records follow Lexicons, so any app granted access to a Space can read and write it and build its own view. Groups and social boundaries can be reused across apps the way the public social graph is.

Identity, Lexicons, blobs, and PDS hosting work as they do for public data. Per the proposal, the storage and sync layer differs:

| | Public data | Spaces |
|---|---|---|
| Repo scope | One repo per account | One space repo per (account, Space) |
| Commit | MST root | LtHash set-hash digest (order-independent) |
| Commit authenticity | Signature | HMAC over a per-request shared secret |
| Export format | CAR | STAR archive |
| Addressing | `at://` | `at:space/` |
| Access | Public | Gated by a Space credential |

The HMAC is deliberate: a signature would be proof of authorship that survives a leak, while a MAC the reader could have computed itself proves nothing to third parties. To support it, each account publishes an extra P-256 key, `#atproto_kem`, in its DID document; the reference PDS upgrade adds it to active `did:plc` accounts with a PLC operation.

Per the proposal, two host roles exist, and a PDS normally plays both: the **repo host** stores and serves an account's space repos, and the **space host** (the authority's PDS, its `#atproto_pds` endpoint) answers for a Space as a whole by issuing credentials, listing writers, and routing notifications. A **syncer** is an app or service that keeps its own copy of a Space.

The spec lists four use cases:

- **Personal data**: one account across devices and apps (bookmarks, drafts, preferences).
- **Gated content**: access decided by a managing service (paid newsletters, subscriber-only posts).
- **Shared content**: access decided by social graph relationships (private posts, stories).
- **Groups**: membership, roles, and several content types (forums, group discussions, communities).

### Access policies

A Space gets an access policy at creation. There are three defaults:

| Policy | Who has access |
|---|---|
| `personalspace` | Only the Space authority. |
| `memberspace` | The authority and any other invited users. |
| `managedspace` | Delegated to an application that handles permissions. |

Per the proposal:

- The policy objects are `com.atproto.personalspace.policy`, `com.atproto.memberspace.policy`, and `com.atproto.managedspace.policy`. Every PDS must support these three; a host may implement others, and `createSpace` fails with `UnsupportedPolicy` for one it lacks.
- Under every policy the authority's own account can always read and write.
- Read and write are separate. Read access decides whether a Space credential is issued. Write access decides whether the authority tracks the account in the writer set and notifies syncers of its writes. It does not stop an account from writing into its own space repo, so apps still decide which records to show.
- `memberspace` keeps a member list on the PDS, each entry with `read` and `write` booleans, managed with `com.atproto.memberspace.putMembers`, `removeMembers`, and `listMembers`. Options: `publicRead`, `publicWrite`, `allowedApps` (restrict to listed OAuth client IDs), `publishPolicy`, and `publishMembers`.
- `managedspace` names a `managingApp` (`did#serviceId`), which implements `com.atproto.managedspace.checkAccess` and answers `read` and `write` for an account. Use it for dynamic rules such as follower gating or paid subscriptions.
- `publishPolicy` and `publishMembers` make the PDS write the policy (`com.atproto.space.policy`, rkey `self`) and member list (`com.atproto.memberspace.member`, rkey the member's DID) as records in the authority's repo in the Space, where readers can sync them. Trust these records only in the authority's repo, since any member can write records of those types into their own.
- `updateSpace` replaces the policy wholesale. Changing to a different policy type discards the old policy's state, such as a member list.

## Addressing

Space records use a second URI form under the `at:` scheme. It names the Space first, then the record within it:

```
at:space/{authority}/{spaceType}/{skey}/{author}/{collection}/{rkey}
```

```
at:space/did:plc:abc/com.example.forum/general                                          (a Space)
at:space/did:plc:abc/com.example.forum/general/did:plc:xyz/com.example.forum.post/3m... (a record)
at:space/did:plc:abc/com.example.bookmarks/self/did:plc:abc/com.example.bookmark/3m...  (author is the authority)
```

The authority and the author are separate segments because the authority controls the Space but is not necessarily the author of a record in it.

The AT URI spec has not been updated for this form yet. Per the proposal:

- Only two lengths are valid: a Space (through `skey`) and a record (through `rkey`).
- Both the authority and the author must be DIDs, never handles.
- There is no `at://` form of a Space URI.
- `skey` has the same syntax as a record key, up to 512 bytes.
- Both lengths are valid under the Lexicon `at-uri` string format, and a new `space-ref` format covers a reference to just a Space.

## Space types

A space type is a Lexicon whose `main` definition has the primary type `space`. Fields, from the Lexicon spec:

| Field | Required | Meaning |
|---|---|---|
| `key` | yes | Space key syntax for Spaces of this type. Same syntax and semantics as `key` on a record schema. |
| `title` | no | Short name that may be shown to users. `title:lang` holds localized variants. |
| `collections` | yes | NSIDs of the record types expected in Spaces of this type. No wildcard. |

```json
{
  "lexicon": 1,
  "id": "com.example.bookmarks",
  "defs": {
    "main": {
      "type": "space",
      "key": "literal:self",
      "title": "Bookmarks",
      "collections": ["com.example.bookmark"]
    }
  }
}
```

- `"key": "literal:self"` means one Space of this type per account, like a profile record.
- `collections` is a default, not a fence. Other record types can be written to a Space but may need additional permissions (`collection=*` or an explicit `collection`). Per the proposal, it may list NSIDs from other namespaces, and the consent screen shows `title` in place of the raw NSID (at most 64 characters).
- Publish the space type. An app's default write permissions come from the published Lexicon, so an unpublished type forces every app to list `collection` explicitly in its scope.
- Install and build space types like any other Lexicon; see `lexicon.md`.

## Reading and writing

Records in a Space are ordinary atproto records, defined by Lexicons. The differences are where they live and who can read them.

**PDS support.** The account's PDS must support Spaces. The reference PDS includes support as of December 1, 2026; operators of the stock reference PDS get it by updating. Support is per host, so an account on a PDS that has not upgraded cannot use a Spaces app.

**Auth.** Apps get access through `space:` OAuth scopes (see [Permissions](#permissions)). App passwords cannot access Spaces. The docs' tutorial logs in with the full account password on a test account and says production apps should use OAuth; per the proposal, a PDS may accept full-password sessions to keep migration and repair tools working, apps should not rely on it, and support is expected to be deprecated.

**Operations.**

- *Create a Space* before writing to it. The creator becomes the authority. Writing to a Space that does not exist fails with `SpaceNotFound`. Per the `@atproto/lex-space` README, the same error comes back when the Space exists but does not grant the user access, because authorities do not disclose which.
- *Open* a Space by URI, or by authority plus key (the key can be omitted when the type's key is a literal).
- *Create, put, and delete* work as for public records, and always write to the user's own repo in the Space. Per the proposal, the space repo is created by the first write.
- *List and get* target the user's own repo by default. Pass another member's DID as the repo to read theirs; that needs a `read` grant and a Space credential.
- *Blobs* are uploaded as normal and then referenced from a Space record. Fetching one needs Space access, from the repo that references it.
- *List a user's Spaces*, filtered by space type or by authority.

The docs show all of this only in TypeScript, with `@atproto/lex-space` from the reference SDK (`npm install @atproto/lex @atproto/lex-space`). There is no Go equivalent of this client yet (see below), so this is the one TypeScript example in this file:

```ts
import { Client, currentDatetimeString, getBlobCid } from '@atproto/lex'
import { SpaceClient, listSpaces, personalspace } from '@atproto/lex-space'
import { com } from './lexicons/index.js'

// client: a Client on an OAuth session that holds the space: scopes

// Create a Space (the caller becomes its authority) ...
const space = await SpaceClient.createSpace(client.agent, com.example.bookmarks.main, {
  policy: personalspace.policy.$build({}),
})
// ... or open an existing one. The Space credential is fetched on demand, cached, and renewed.
const forum = SpaceClient.openSpace(
  com.example.forum.main,
  'at:space/did:plc:abc/com.example.forum/general',
  { agent: client.agent },
)

// Writes always go to the user's own repo in the Space.
const { uri, cid } = await space.create(
  com.example.bookmark.$build({ url: 'https://atproto.com', createdAt: currentDatetimeString() }),
)
await space.put(com.example.bookmark.$build({ url, createdAt, note: 'read later' }), { rkey })
await space.delete(com.example.bookmark.$type, { rkey })

// Reads default to the user's own repo; pass repo to read another member's.
const { records, cursor } = await space.list(com.example.bookmark.$type, { limit: 50 })
const bookmark = await space.get(com.example.bookmark.$type, { rkey })
const post = await forum.get(com.example.forum.post.$type, { repo: 'did:plc:xyz', rkey })
const { body } = await forum.getBlob({ repo: 'did:plc:xyz', cid: getBlobCid(post.value.image) })

// The user's Spaces of one type.
const { spaces } = await client.call(listSpaces, { spaceType: com.example.forum.$spaceType })
```

`list` returns each record with a `valid` flag; check it, because not every host enforces the space type and a Space can hold records of any collection. The package README covers managing members and policies, error types, and building a sync service.

**Where requests go.** From the `@atproto/lex-space` README; a client without that package has to route the same way:

| Request | Sent to | Authenticated with |
|---|---|---|
| The user's own repo (all writes, and reads of it) | The user's PDS | The user's OAuth session |
| Another account's repo | That account's PDS | The Space credential |
| The Space as a whole (the writer set) | The space host (the authority's PDS) | The Space credential |

**XRPC methods.** Per the proposal, all under `com.atproto.space.`:

| Implemented by | Methods | Auth |
|---|---|---|
| The user's PDS | `createRecord`, `putRecord`, `deleteRecord`, `applyWrites`, `clearRecords`, `listSpaces`, `createSpace`, `updateSpace`, `deleteSpace`, `getDelegationToken` | OAuth |
| Any repo host | `getRecord`, `listRecords`, `getBlob`, `listBlobs`, `getLatestCommit`, `getRepo`, `listRepoOps` | OAuth (own repo) or Space credential |
| The space host | `authorizeSpaceSync` (tokens in the body), `listWriters` (Space credential), `removeWriter`, `getSpace` (OAuth) | varies |
| A syncer | `confirmRegistration`, `notifySpaceUpdate` | notify token in the body |

Write methods accept only OAuth, because a write is attributed to the authoring user. Account migration adds `importRepo`, `exportSpaceMeta`, and `importSpaceMeta`; see `accounts.md` for migration in general.

**Go support.** In the indigo checkout of 2026-12-17, `atproto/spaces` holds one package, `lthash`: the LtHash set hash (BLAKE3 XOF, 1024 little-endian `uint16` lanes) behind space repo commits. Elsewhere indigo has the pieces but no client: `atproto/syntax` parses Space URIs (`ParseSpaceURI`, `ParseSpaceRef`, `ParseAnyATURI`), `api/atproto` has generated calls for the `com.atproto.space.*` Lexicons, and `atproto/auth` parses `space` permissions. Nothing there does the credential exchange, request signing, or MAC verification that `SpaceClient` does. For a Go app, the practical route today is to write through the user's PDS with the generated calls and to read through `jetstream-spaces`, which ships Go client packages. See `indigo-go.md` for Go code.

## Permissions

An app is granted access per space type and authority with a `space:` scope. The full parameter table and the scope string grammar are in `permissions.md`; this is what the parameters mean for a Spaces app.

| Scope | Grants |
|---|---|
| `space:com.example.notes?manage=create` | The user's own notes Spaces: create them, read them, and write the collections the type declares |
| `space:com.example.forum?authority=*` | Every forum the user is a member of: read, and write the collections the type declares |
| `space:com.example.forum?authority=*&action=read` | The same forums, read-only |
| `space:*?authority=*&action=read_self` | List all of the user's Spaces, and read the user's own repo in each |

- **`authority`** defaults to `self`: Spaces the user is the authority of. `authority=*` covers any Space the user is a member of (including their own), and a DID names one authority. A bare `space:<type>` therefore reaches only the user's own Spaces, which is right for personal data and wrong for a group client.
- **`action=read` versus `read_self`.** `read` lets the app read every member's repo in the Space. `read_self` covers only the user's own repo and is not enough to sync the Space. Per the proposal, the mechanism is that `read` grants `getDelegationToken` and `read_self` does not. `read` implies `read_self`, and reads are never narrowed by `collection`.
- **`action` default** is `read`, `create`, `update`, and `delete`.
- **`collection`** limits what the app can create, update, and delete. It defaults to the `collections` of the published space type. Per the proposal, that default is resolved when the grant is evaluated, so adding a collection to the type widens existing grants; list collections explicitly to avoid that, or use `collection=*` for any record type. With `spaceType=*` the default is empty.
- **`manage`** defaults to nothing. Creating a Space always needs `manage=create`. Per the proposal, `manage=update` covers `updateSpace`, the `memberspace` member methods, and `removeWriter`, and `manage=delete` covers `deleteSpace`.
- Unlike `blob`, `account`, and `identity`, `space` permissions can go in a permission set (`"resource": "space"` with the same parameters). Inside a set `spaceType` cannot be a wildcard and must sit under the set's namespace, while `collection` may name any NSID.

## Sync

There is no relay and no firehose for Space data. Each Space is its own sync boundary: a service that wants a copy has to be let in, then fetch each member's records itself.

### The notification path

1. Bob writes a record to his repo in the Space, on his own PDS.
2. Bob's PDS notifies the space host, the PDS of the authority.
3. The space host notifies every sync service registered for the Space.
4. Each sync service fetches the new record from Bob's PDS with a Space credential, and verifies it.

A notification only says that a repo changed. Records always come from the writer's PDS, never from the space host.

### Getting in: delegation tokens and Space credentials

A sync service has no access of its own; it borrows a member's. The member's PDS issues a **delegation token**, and the space host exchanges it for a short-lived **Space credential**. Per the proposal:

- The app calls `getDelegationToken` on the user's PDS (needs a `read` grant). The token is single-use, lasts 60 seconds by default, and asserts only that the app acts for the user. Whether the user may read the Space is the authority's call.
- The app calls `authorizeSpaceSync` on the space host with the token and a fresh P-256 `did:key`. The credential it gets back is signed by the authority, so any repo host verifies it without contacting the authority. It lasts 10 minutes by default (60 at most) and is reused across every repo host in the Space until it expires.
- The credential is bound to that key, and every request carries an HTTP Message Signature (RFC 9421) made with it. Otherwise any repo host shown the credential could replay it against the others.
- Short expiry is the main revocation mechanism. Reauthorize before expiry.
- One member's session is enough to sync a Space for all of an app's users. If the app loses every session for a Space that requires a delegation token, it can no longer reauthorize and has to stop syncing.
- A Space with `allowedApps` also requires a client attestation, a JWT signed with the OAuth client's published key, so the app must be a confidential client. A `memberspace` with `publicRead` requires no delegation token, but a syncer still obtains a credential.

### The writer set

The space host keeps the Space's **writer set**, the list of repos in the Space, so a sync service knows which PDSes to fetch from. Per the proposal:

- `listWriters` returns each repo with its current revision and commit digest, and accepts a space revision to list only repos updated since.
- It lists accounts that have written at least one record. It does not list accounts merely allowed to write, or readers; readers are never enumerated at the protocol level.
- It is the authority's claim, not a source of truth for contents. A repo outside the writer set is not part of the Space; an app may still exclude repos inside it.
- Removals are sequenced like writes and may be garbage collected after 72 hours, so a syncer that has been away longer lists the whole set and drops what is missing.

### Pulling a repo

Per the proposal, a syncer keeps its own running LtHash over its copy of each repo. It calls `listRepoOps` with its last revision, applies the operations (record values are inlined by default), and compares its digest with the returned commit. A match means the copy is exact. A mismatch, or a revision the host no longer has, means falling back to `getRepo`, which returns the whole repo as a STAR archive. The operation log is a transport optimization that hosts may compact and that resets on account migration, so correctness rests on the digest comparison and sync heals itself.

### Registering for notifications

Per the proposal, a syncer registers by adding `notify: { endpoint, token }` to its `authorizeSpaceSync` call. The space host first calls `confirmRegistration` on the endpoint with a challenge to echo, then sends `notifySpaceUpdate` for each change. Use one stable secret token per Space and reject calls that carry an unknown one. A registration lasts as long as the latest credential; when it lapses, the next update produces an expiry notice in place of the update. Each notification carries the current and previous space revision, so a gap reveals missed notifications, which `listWriters` recovers.

### Account events still come from the public network

Deactivations and deletions are not delivered through Space sync, so a Space indexer also follows the public network (public Jetstream is enough) for account events. Per the proposal, the same goes for identity events such as a rotated `#atproto_kem` key; an app that syncs only Spaces still needs `#account` and `#identity` events, and a lighter stream carrying just those two is possible future work.

Per the proposal, a deleted Space is announced with `notifySpaceUpdate`; the syncer reauthorizes, gets `SpaceDeleted`, and deletes every copy it holds. A taken-down or deactivated authority only suspends its Spaces (`RepoTakendown` or `RepoDeactivated`), and syncers keep their data.

### `SpaceReader`: one Space

`SpaceReader` in `@atproto/lex-space` syncs a single Space (TypeScript only). Open it with a member's session; it exchanges the delegation token, renews the credential, lists the writers, and pulls each repo. The first pull of a repo returns a full snapshot verified against the repo's latest commit. To stay current, either poll or register an endpoint; the package README's "Building a sync service" section covers both.

That is one Space. An app usually follows many, each with its own credential, registration, writer set, and repos, plus public account events and a durable copy to replay from.

### `jetstream-spaces`: many Spaces

`jetstream-spaces` is a service that runs next to your app's backend and syncs every Space the app follows. It fetches and verifies records from each member's PDS, keeps them in a private archive, and serves them back as one stream with Jetstream's replay-then-live model (see `sync.md`). Each event has the usual Jetstream fields plus a `space` field naming the Space the record belongs to. It is written in Go; build and run it as a sidecar:

```bash
./jetstream-spaces \
  --public-origin https://sync.example.com \
  --notification-listen :3004 \
  --listen 127.0.0.1:3002 \
  --broker-token-file ./broker-secret \
  --public-jetstream-url https://jetstream.us-east.bsky.network/ \
  --data-dir ./data/jetstream-spaces
```

It listens in two places:

- `--listen` is a private address that only your app should reach. It serves the records of every Space you sync. (The README calls this flag `--addr`; the binary accepts both names.)
- `--notification-listen` receives notifications from space hosts. It must be reachable at the public HTTPS address set with `--public-origin`, normally through a reverse proxy.

What it leaves to the app:

- **Viewer access.** The stream contains every Space the service follows, so the app decides which viewer sees what.
- **Blobs.** It syncs only references to blobs. Fetch the bytes separately, with the viewer's own access.
- **Authorization.** Per its README, the app tells it which Spaces to follow and lends it read access from signed-in users over a private control connection; it only reads, and it holds no user sessions.

Per its README, Go apps use two packages from the repo: `appclient` for the control connection, and `jetstream` with `jetstream.WithSpaces()` for replay and live events. `demo/trailfeed` is a Go example app. The README and the `docs/` directory cover deployment, flags, and the integration contract; do not copy flag lists from here.

## Moderation

Spaces keep the two layers of public atproto, infrastructure takedowns and labels, but public labelers cannot see into a Space unless they are admitted. PDS hosts may still scan for illegal material as baseline compliance; content moderation beyond that is up to the Space's maintainers.

**Labels are records.** A label on Space data is a `com.atproto.label.record` record written into the same Space as its subject:

```json
{
  "$type": "com.atproto.label.record",
  "uri": "at:space/did:plc:abc/com.example.forum/general/did:plc:xyz/com.example.forum.post/3m...",
  "val": "!takedown",
  "cts": "2026-11-16T12:00:00.000Z"
}
```

- Space labels are not individually signed; the space repo they are written into authenticates them. They have no `src`, `sig`, `ver`, or `neg` fields. Per the proposal, the fields are `uri`, `val`, and `cts`, plus optional `cid` and `exp`, and the labeler is the repo the record sits in.
- A label that points across a Space boundary is ignored.
- Indexers sync label records like any other Space data, then use the usual `atproto-accept-labelers` header to decide which labels to show.
- Label records are for Space data only. Public data keeps using signed labels; see `moderation.md`. Per the proposal, do not experiment with label records on public repositories, because their semantics there are undefined.
- Per the proposal, when one repo holds several labels with the same `uri`, `cid`, and `val`, use the one with the latest `cts`.

**Who can label.** The authority is always in its Space's writer set, so it can always publish labels and is the default labeler for its Space. Any other labeler has to be admitted like any other reader (it needs a Space credential) and be in the writer set for its labels to sync. A labeler should not publish regular public labels (through `subscribeLabels`) about records in non-public Spaces, because that leaks metadata.

**Takedowns.** By convention, a `!takedown` label from the Space authority removes content from its Space, and sync services and apps should respect it.

**Removing members.** The authority removes accounts with `com.atproto.memberspace.removeMembers` and `com.atproto.space.removeWriter`. For restricted Spaces this removes read and write access. Deactivation and deletion work as for public data. If the authority itself is taken down or deactivated, its Spaces are suspended, not deleted.

**Not standardized yet.** Space label negations, Space labels on accounts, and (per the proposal) a universal reporting interface and a universal labeler declaration record. Space types may define their own behavior for now.

## Designing an app on Spaces

What your app has to do itself:

- **Check access per viewer.** Being able to sync a Space does not mean every user of your app may see it. A Space credential lets the app sync; it says nothing about which of the app's users should see the result. Per the proposal there is no universal rule set: the app must understand the space type and sync whatever supports the decision, such as published member or policy records, or the answers of its own managing service. Apply the check on every serving path, including blobs.
- **Serve blobs with the viewer's access.** Neither the stream nor a record carries blob bytes. Fetch them from the author's PDS with Space access and gate them like the records.
- **Key your index by Space.** One author can write the same collection and record key into two Spaces, so `(author, collection, rkey)` is not unique. Include the Space, and keep authority and author distinct.
- **Keep the stream on the backend.** It contains every Space the service follows and is not meant for browsers.
- **Follow public account events** and hide or delete Space data accordingly. Per the proposal, the rules that apply to all Space data are: do not show or distribute data of inactive author accounts; an inactive authority affects all data in its Spaces; deleted records are deleted; and a deleted Space means dropping your copy.
- **Respect the authority's `!takedown` labels**, and validate records against the Lexicon yourself.
- **Pick the policy that matches who decides.** `personalspace` with the user's DID as authority and a `literal:self` key for per-user private data; `memberspace` for an invite list the PDS can hold; `managedspace` when your service decides, which means implementing `checkAccess`.
- **Ask for the narrowest scope that works.** Remember that `authority` defaults to `self`, that syncing other members needs `read` rather than `read_self`, and that creating a Space needs `manage=create`. Check which scopes were actually granted.

For groups, the ecosystem convention on top of Spaces is the Atmosphere Groups spec (atmospheregroups.org), in which a group is its own DID with Spaces under it, so the same group works across apps. It is a community spec, not part of the protocol.

What remains unspecified or unfinished:

- The Spaces spec on atproto.com is a stub; the proposal is the working specification. The AT URI, label, and permission specs have not been updated.
- How an authority decides access is left to the policy, and how an app maps Space access to its own users is left to the app.
- Label negations, account labels, reporting, and label records on public data (see above).
- End-to-end encryption is out of scope; an app may layer it on top.
- A lightweight stream of only account and identity events does not exist yet.
- Go has protocol pieces and the `jetstream-spaces` clients, but no high-level read/write client.

## Sources

- https://atproto.com/guides/spaces
- https://atproto.com/guides/spaces-data
- https://atproto.com/guides/space-sync
- https://atproto.com/guides/moderating-spaces
- https://atproto.com/guides/private-app-tutorial
- https://atproto.com/guides/permission-requests (the "Space permissions" section)
- https://atproto.com/specs/space
- https://atproto.com/specs/lexicon (the "Space Type" section)
- https://atproto.com/specs/permission (the `space` section)
- https://atproto.com/specs/at-uri-scheme and https://atproto.com/specs/label (notes on Spaces)
- https://atproto.com/blog/the-spaces-public-beta-is-now-live and https://atproto.com/blog/getting-ready-for-the-spaces-public-beta
- https://atproto.com/blog/space-sync and https://atproto.com/blog/moderation-in-spaces
- https://github.com/bluesky-social/proposals/tree/main/0016-permissioned-data (the proposal; the working spec)
- https://github.com/bluesky-social/jetstream-spaces (README and `docs/`)
- https://github.com/bluesky-social/atproto/tree/main/packages/lex/lex-space (README)
- https://github.com/bluesky-social/indigo/tree/main/atproto/spaces
