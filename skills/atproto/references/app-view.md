# Building an application

How an atproto app fits together end to end, and the recipe the official Statusphere tutorial follows today. Read this first when asked to build an app, a feed generator, or a bot; it points to the sibling files for each step.

## The shape of an app

```
browser --> your app --(user's OAuth session)--> user's PDS: create/put/delete record
                ^                                      |
                |                                      v
        pages (or XRPC) <-- your database <-- indexer <-- Tap or Jetstream <-- relay firehose
```

- **Sign-in.** Users sign in with OAuth. The flow tells your app which PDS hosts the user's repository and grants it permission to read and write there. Your app never sees a password.
- **Writes** go to the user's PDS, into the user's own repository, using their session. The PDS commits the record and emits it on its event stream; relays aggregate those streams into the firehose.
- **Reads** come from your own database. You listen to the network, validate the records you care about against their Lexicons, index them, and serve views. You consume the stream even for records your own app wrote, because other apps can write the same record types.
- **"AppView" is a role, not a protocol component.** The docs call it application-level tooling: the app server and the view server, usually bundled. The docs describe AppViews as answering XRPC over HTTP, but nothing requires that; Statusphere renders pages straight from its database. Expose XRPC endpoints when other clients should call you (see `xrpc.md`).
- An app that only reads and writes the signed-in user's own repository needs no indexer at all.
- You do not need to run a relay. A PDS of your own is optional and mostly about signup (see "Signup" below and `hosting.md`).
- Data in Spaces is not public and does not flow through relays; see `spaces.md`. Moderation means subscribing to or running a labeler; see `moderation.md`.

Markus's stack for this shape is Go, SQLite or Postgres, and server-rendered HTML with gomponents and Datastar.

## Recipe

The Statusphere tutorial (`xyz.statusphere.status`, an emoji status per user) is TypeScript on Next.js. These are its steps in language-neutral form.

1. **Choose or define Lexicons.** Work through "reuse, extend, or define" below before writing a schema. Statusphere installs a published Lexicon by NSID with `lex install xyz.statusphere.status`. See `lexicon.md` and `lexicon-style.md`.
2. **Generate types.** `lex build` generates TypeScript types from the installed schemas. For Go, see `indigo-go.md`.
3. **Add OAuth login.** Statusphere builds on the docs' OAuth tutorial: a server-side client that stores sessions keyed by DID. It requests one scope per collection it writes: `atproto repo:xyz.statusphere.status`. See `oauth.md` and `permissions.md`.
4. **Write records.** On a form post, restore the user's OAuth session by DID and create a record in the collection (`{status, createdAt}`) on their PDS. The response carries the record's `uri` and `cid`. See `xrpc.md` for the record endpoints.
5. **Create your tables.** Statusphere has `account(did, handle, active)` and `status(uri, authorDid, status, createdAt, indexedAt, current)`, with `uri` as the primary key. See "Database shape" below.
6. **Run Tap** next to the app, filtered to your collections and delivering to a webhook:

   ```bash
   go install github.com/bluesky-social/indigo/cmd/tap@latest
   tap run \
     --webhook-url=http://localhost:3000/api/webhook \
     --collection-filters=xyz.statusphere.status \
     --signal-collection=xyz.statusphere.status
   ```

   `--collection-filters` limits which records Tap delivers. `--signal-collection` makes Tap track every repo on the network that has a record in that collection; without it Tap tracks only the repos you add with `POST /repos/add` (`{"dids": [...]}`, port 2480 by default). When a repo starts being tracked, Tap backfills it from its PDS and then cuts over to live events, so the same handler does backfill and live indexing. Set `TAP_ADMIN_PASSWORD` and check the `Authorization` header in the webhook, since anyone who can reach the webhook can otherwise write to your index.
7. **Handle events.** For a `record` event with action `create` or `update`, validate the record against the Lexicon and upsert by AT URI; for `delete`, delete by AT URI. If validation fails, acknowledge the event and skip it (Statusphere returns HTTP 200), because a retry cannot fix a malformed record. For an `identity` event, see the next section.
8. **Serve views** from the database: join records with the account table to show handles, aggregate as needed. Statusphere falls back to resolving a DID through Tap, which caches identities, when it has no account row yet.

The docs show only a TypeScript client for Tap (`@atproto/tap`). In Go, receive the webhook posts or read Tap's WebSocket yourself; both carry plain JSON. See `sync.md` for the event format, delivery modes, and ordering guarantees.

### Choosing how to ingest

| Source | What you get | Use when |
|---|---|---|
| Tap | A Go binary you run. Verifies repo structure and signatures, backfills each tracked repo from its PDS, then streams live; filtered JSON over WebSocket (with acks) or webhook. | You need a complete, verified copy of some collections. The docs call it the best way to sync records. Its README still labels it beta. |
| Jetstream | Filtered plain JSON over one WebSocket, hosted (the feed tutorial uses `jetstream.us-east.bsky.network`) or self-hosted. Live tail, replay from history, or snapshots. | Feeds, bots, and anything that tolerates starting from now or from a replay window. |
| Raw firehose | `com.atproto.sync.subscribeRepos`: binary CBOR frames with CAR slices. | You are building infrastructure, or need what the two above hide. indigo is the most complete SDK for it. |

Details for all three are in `sync.md`.

## Identity and account events

Records are not the only thing to index. `accounts.md` has the full lifecycle; the consequences for an indexer are:

- **Key everything by DID.** Handles change; treat the handle as a cached display value and refresh it when an identity event arrives.
- **Inactive accounts.** When an account becomes inactive, stop serving its content right away. For `deleted` (and takedowns), you may defer the actual deletion; for `deactivated` (and suspensions), keep the data but make it unavailable. On reactivation, flip the status back; if you had deleted the data, refetch the repo or wait for new commits.
- **Migration** to another PDS needs no action beyond updating your identity cache.
- **Deletes carry no record body**, by design, so you must be able to delete by AT URI alone.
- **Ignore commits for accounts you hold as inactive.** Relays should filter these, but the docs expect downstream software to be resilient to partial or incorrect event transmission.
- Tap folds both kinds into one `identity` event (handle, active flag, status). Jetstream delivers `account` events as a separate kind (the feed tutorial subscribes with `kinds: ['commit', 'account']`).

Statusphere deletes the account row and all its statuses on status `deleted`, and otherwise upserts the handle and active flag. Its feed query does not filter on the flag, so it would keep showing statuses of deactivated accounts; filter on it in your read queries.

## Database shape (recommended practice, not from the docs)

One table per record type you index:

| Column | Notes |
|---|---|
| `did`, `rkey` (or `uri`) | Primary key. Statusphere keys on the full AT URI; `(did, rkey)` per collection is equivalent and makes "everything by this account" an index prefix. |
| `cid` | Lets you detect a changed record and build strong references. |
| typed columns or `record` JSON | The validated record. Never store an unvalidated one. |
| `created_at` | The record's own `createdAt`. The author's client wrote it, so treat it as a claim. |
| `indexed_at` | Your clock at indexing time. Order feeds by this when ordering must not be gameable. |

One account table: `did` (primary key), `handle` (nullable), `active`, `status`. Join it in every read query, both for display and to hide inactive accounts. Store DIDs in foreign keys, never handles.

Restart safety depends on the source:

- **Tap** owns the firehose cursor and redelivers until you acknowledge, so delivery is at least once. Commit your transaction before acknowledging (or before returning 200 from the webhook), and make handlers idempotent: upsert by key, delete if exists.
- **Jetstream or the raw firehose** leave the cursor to you. Persist it in the same database transaction as the rows derived from the event, so a crash can neither skip nor half-apply an event.

SQLite is enough to start. The docs mention ClickHouse for backfills with very many records.

## Reading your own writes

Your index is eventually consistent with the PDS: a write returns before the event comes back through the relay and your indexer.

- The docs' advice for clients that both read and write is to use the write response (`uri`, `cid`) rather than re-reading. The product guidelines say to update the UI immediately.
- Recommended practice for a server-rendered app: after a successful write, upsert the row into your own database in the same request. The event that arrives later hits the same idempotent upsert.
- If clients reach your XRPC API through the user's PDS, set the `Atproto-Repo-Rev` response header to the `rev` of the latest commit you have indexed from the requesting user's repo. The reference PDS uses it to patch the response with that user's newer local records. It covers only the requester's own records. See `xrpc.md`.

## Reusing Lexicons and the social graph

Decide in this order when you need to store something:

1. **Reuse as-is** when an existing record already means what you mean. Search Lexicon Garden (https://lexicon.garden) first. Speaking the same Lexicons as an existing app means users bring their content and audience with them.
2. **Extend** when it is the same thing with extra data: add your own types to an open union, or write a sidecar record under the same record key in a collection you own. Other apps keep reading the original.
3. **Define your own** for a new kind of thing. Write only into namespaces you control, and do not define a second schema for something that already exists.

Reusing the Bluesky graph (follows, blocks, profiles, posts) solves cold start but costs indexing:

- Backfilling your own Lexicons is cheap and uses the same code path as live indexing. Backfilling the Bluesky Lexicons is resource-intensive and slow; a full replica of the public network is hundreds of gigabytes, one `getRepo` call per account, and you must rate-limit yourself to avoid being blocked.
- Cheaper routes: call an existing AppView (`app.bsky.graph.getFollows`), combine Jetstream with selective backfill, or query backlinks. Microcosm's Constellation answers "which records link to this record or identity" over HTTP (`blue.microcosm.links.getBacklinks` with `subject` and a `source` like `app.bsky.feed.like:subject.uri`), which the docs present as a way to build query layers without a dedicated AppView.
- Do not import a user's whole graph automatically. The guidelines ask for opt-in: following someone in one app does not mean wanting to follow them in another.
- Backfill before launch so first users see a populated app.

## Feed generators

A feed generator is a small service that returns a list of post URIs; the requesting AppView hydrates them into full posts. It never serves post content.

1. A user requests a feed from an AppView by the AT URI of the feed's declaration record.
2. The AppView resolves that record, finds the feed generator's service DID in it, and resolves the DID document to the service endpoint.
3. The AppView calls `app.bsky.feed.getFeedSkeleton` there, authenticated with a service auth JWT signed by the user's repo signing key (see `xrpc.md`).
4. The generator returns the skeleton; the AppView hydrates it and returns it to the user.

What to build:

- **Two endpoints:** `GET /xrpc/app.bsky.feed.getFeedSkeleton` (params `feed`, `limit`, `cursor`; returns `feed`, a list of `{post: <at-uri>}`, and an optional `cursor`) and `GET /xrpc/app.bsky.feed.describeFeedGenerator` (returns the service `did` and the `feeds` it hosts). In Go the docs say to implement these as plain HTTP handlers, and their example also serves `/.well-known/did.json` for the service's DID; https://github.com/jazware/go-bsky-feed-generator is the community example they link.
- **The declaration record:** one `app.bsky.feed.generator` record per algorithm, in the repo of the account that publishes it (`at://<publisher-did>/app.bsky.feed.generator/<name>`). It points to the service DID and holds the feed's profile information. One service can host many feeds. The docs publish it with the `publishFeedGen.ts` script in https://github.com/bluesky-social/feed-generator. The service must be reachable over HTTPS.
- **Cursor:** opaque to everyone but you, passed through the AppView untouched. Make it unique per feed item, for example timestamp plus CID (`1683654690921::bafyrei...`), or pagination misbehaves. The tutorial's own cursor is a bare timestamp, which does not meet that.
- **Auth** is optional if you only serve one unpersonalized feed; verify the JWT when you personalize by requester. `goat account service-auth --aud <service-did>` mints a token for testing.
- **Indexing:** index as little as the algorithm needs, since you never hydrate. The feeds guide recommends the firehose; the tutorial uses Jetstream filtered to `app.bsky.feed.post` plus account events, and drops posts on delete and when an account goes inactive. Unless the feed is about older posts, the docs suggest garbage-collecting anything older than 48 hours.
- **Language:** clients may send `Accept-Language` with comma-separated BCP-47 codes. If you filter by it, say so with a `Content-Language` response header.
- **Feedback:** optionally implement `app.bsky.feed.sendInteractions` to receive likes, reposts, shares, and similar signals from users.

## Bots

For a bot or CLI script, the docs use a password session with an app password instead of OAuth; that is the one place they consider app passwords appropriate. See `xrpc.md` for sessions.

- Self-label the account as a bot: set `labels` on its `app.bsky.actor.profile` record to `{"$type": "com.atproto.label.defs#selfLabels", "values": [{"val": "bot"}]}`. Read the existing profile first and write it back whole, because a put replaces the record.
- Posting on a schedule is welcome. Interact with other users (reply, like, repost) only when they tagged the bot; anything else risks being flagged as spam.
- Respect the host's rate limits.
- The tutorial's reply bot polls `app.bsky.notification.listNotifications` and filters on unread mentions, but never marks anything read. Track what you have answered yourself.

## Signup

The docs say apps should generally offer "log in or sign up" themselves. Anyone with an account on any PDS can already log in. For people new to the network, the docs recommend hosting your own PDS alongside the app so they can sign up without learning what a PDS is. The PDS needs a different domain from the app, not a subdomain of it, because the PDS serves user-uploaded blobs from the same domain as its OAuth and session pages. See `hosting.md`.

## Product guidelines that change engineering decisions

The docs' guidelines are opinions, not protocol rules. The ones that affect code:

- **OAuth, not app passwords**, for anything user-facing. Request permissions through a permission set, ideally one per namespace, rather than `transition:generic` (see `permissions.md`).
- **Ask for a handle at sign-in, never a DID or a PDS URL.** Offer typeahead (`app.bsky.actor.searchActorsTypeahead` on `public.api.bsky.app`).
- **Store DIDs, show handles.**
- **Support `did:web` as well as `did:plc`,** and PDS implementations other than the reference one. Test login with several account types.
- **Sign-out revokes the session,** rather than only clearing a cookie.
- **Expect the unknown** when reading: ignore unrecognized fields, render a fallback for unknown types in open unions, and skip malformed records rather than failing the page.
- **Follow edits and deletes promptly.** Reference other people's content by AT URI rather than copying it.
- **Validate against the Lexicon before writing,** and design schemas to evolve: optional fields, open unions. Treat your Lexicons as a public API.
- **Plan for moderation reports before launch** (see `moderation.md`).
- Give shareable pages Open Graph tags, and update the UI optimistically after writes.

The guidelines page also carries a ready-made prompt for an agent to review an app against it.

## Sources

- https://atproto.com/guides/understanding-atproto
- https://atproto.com/guides/the-at-stack
- https://atproto.com/guides/overview
- https://atproto.com/articles/atproto-for-distsys-engineers
- https://atproto.com/guides/statusphere-tutorial
- https://atproto.com/guides/backfilling
- https://atproto.com/guides/streaming-data
- https://atproto.com/guides/account-lifecycle
- https://atproto.com/guides/writing-data
- https://atproto.com/guides/social-graph
- https://atproto.com/guides/feeds
- https://atproto.com/guides/custom-feed-tutorial
- https://atproto.com/guides/bot-tutorial
- https://atproto.com/guides/account-management
- https://atproto.com/guides/self-hosting
- https://atproto.com/guides/product-guidelines
- https://atproto.com/guides/tutorials
- Tap README: https://github.com/bluesky-social/indigo/blob/main/cmd/tap/README.md
