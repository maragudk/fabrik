# Sync: firehose, Jetstream, Tap, and backfill

How to get public repository data off the network: which mechanism to pick, the firehose wire format and Sync 1.1 event semantics, the verification and resync rules, the sync endpoints, and how to backfill. Read it before writing or reviewing anything that consumes network data (an indexer, feed generator, labeler, bot, or mirror).

## Choosing a mechanism

| Use | When | Cost |
|---|---|---|
| Jetstream | Most consumers. Filtered JSON over a WebSocket, live or replayed from an archive. | Not self-authenticating: you trust the Jetstream operator, or run your own. |
| Tap | You need verified data plus backfill of existing records for specific repos or collections, with the live cutover handled for you. | You run a service (single Go binary, SQLite or Postgres). Beta. |
| Raw firehose (`com.atproto.sync.subscribeRepos`) | You are building infrastructure (relay, mirror, Tap-like service) or must verify everything yourself. | Binary CBOR and CAR decoding, signature and MST verification, resync logic, and the whole network's event volume. |

An app that only reads its own Lexicons can often skip bulk backfill entirely; see "Backfilling by hand".

## The firehose

A repository event stream carries repo changes (`#commit`, `#sync`), identity hints (`#identity`), and hosting status (`#account`). Every PDS serves one for its own accounts; a relay subscribes to many PDS hosts and re-emits one combined stream under the same endpoint with the same message types. It is public and unauthenticated.

```shell
websocat wss://bsky.network/xrpc/com.atproto.sync.subscribeRepos
```

Public relays the docs name (each sets its own rate limits and policies): `relay.fire.hose.cam` and `relay3.fr.hose.cam` (microcosm), `atproto.africa` (Blacksky), `relay.upcloud.world` (Upcloud), two from Bluesky PBC (the Sync 1.1 relay post names `relay1.us-east.bsky.network` and `relay1.us-west.bsky.network`; the docs' example uses `bsky.network`), and three from firehose.network. Bluesky's are the reference PDS's default.

Repo data on the stream is self-certifying (signed commits, verifiable diffs). Identity and account events are not: resolve DIDs and handles yourself, and treat account status as the emitting host's claim. A relay could also drop every event for a repo without you noticing; only gaps within a repo's commit chain are detectable.

### Framing

- Each binary WebSocket frame is two concatenated DRISL-CBOR objects: a header, then a payload.
- Header: `op` (integer) and `t` (string). `op: 1` is a message whose type is `t`, a short fragment such as `#commit`. `op: -1` is an error; `t` is absent.
- Error payload: `error` (string, required) and `message` (optional). The stream closes right after. `subscribeRepos` declares `FutureCursor` and `ConsumerTooSlow` (you fell too far behind).
- Message payloads are objects without a `$type`; the header carries the type.
- Ignore frames with an unknown `op` or `t`, and unknown fields. Invalid framing or CBOR is a hard error: drop the connection rather than skip the frame.
- A firehose frame is at most 5 MB, all overhead included. The data validation guide suggests CBOR parser limits of 4 to 5 MB for frames.
- Before the upgrade, failures are plain HTTP: 405 (not GET), 426 (no `Upgrade`), 429 (retry after a delay), 500 and 502 to 504 (retry), 501 (no streams here; do not retry). The body may be a load balancer's HTML page, not XRPC JSON.
- Use `wss://` on port 443. WebSocket libraries handle redirects during upgrade inconsistently, so connect to the final host.

The event stream spec is still marked work in progress; maximum frame size, redirects, and compression are listed as open.

### Cursors and sequence numbers

Sequenced messages carry `seq`: a positive integer below 2^53, increasing, possibly with gaps. It is scoped to one host and endpoint, so a cursor from one relay means nothing on another; relays also order messages differently. `seq` is unrelated to a repo's `rev`.

| `cursor` parameter | Server behavior |
|---|---|
| omitted | Start at the current position. |
| within the rollback window | Replay messages with `seq` greater than or equal to the cursor, then go live. Expect to see your last event again. |
| older than the window | First message is `#info` (name `OutdatedCursor`), then the whole window, then live. You have a gap. |
| `0` | Oldest available `seq`, the whole window, then live. |
| higher than the current `seq` | `FutureCursor` error, connection closed. |

The window is meant to cover disruptions of hours or days, not the stream's history (the reference relay's is configurable; its README's example is 24 hours). Persist the `seq` of the last event you finished processing, not the last one received. If you process concurrently, track the two separately. Process events for one account in order; different accounts can run in parallel. If `seq` ever goes backward or repeats, the spec suggests dropping the connection and involving an operator instead of resetting your cursor.

### Message types

All sequenced messages have `seq`, `time` (an informal estimate that relays may rewrite), and the account DID as `did` -- except `#commit`, which calls it `repo`.

**`#commit`** -- a new commit, usually with its diff.

| Field | Notes |
|---|---|
| `rev` | TID revision. Must match `rev` in the commit block. |
| `since` | `rev` of the preceding commit this diff is relative to. Nullable. |
| `commit` | CID of the commit object, which is in `blocks`. |
| `blocks` | CAR slice: the signed commit (first root in the CAR header), new MST nodes, created and updated records, and the extra MST nodes needed for inversion. At most 2,000,000 bytes; each record block at most 1,000,000 bytes. |
| `ops` | At most 200 entries of `action` (`create`, `update`, `delete`), `path` (`<collection>/<rkey>`), `cid` (new record CID; null on delete), and `prev` (previous record CID on update and delete; absent on create). |
| `prevData` | MST root CID (`data`) of the previous commit. Marked optional in the Lexicon but required for verification. |
| `tooBig`, `blobs`, `rebase` | Deprecated but still in the schema's required list. Ignore them. |

A commit can be empty (new `rev` and signature, no record changes), for example after a key rotation, migration, or reactivation. A delete op carries no record value, deliberately; keep what you indexed if you need to know what went away.

**`#sync`** -- asserts the repo's current state. Fields: `did`, `rev`, and `blocks`, a CAR holding only the commit object. It carries no records. If it matches the `rev` and `data` you hold, ignore it; otherwise the repo was reset or your chain is broken, and you refetch the repo.

**`#identity`** -- the DID document or handle may have changed. Fields: `did` and optional `handle` (possibly `handle.invalid`). It does not say what changed, a present `handle` does not mean the handle changed, and events can be missing or redundant. Treat it as a prompt to purge or refresh your identity cache for that DID.

**`#account`** -- hosting status at the service that emitted the event. Fields: `did`, `active` (boolean), and optional `status`: `takendown`, `suspended`, `deleted`, `deactivated` (all with `active: false`), plus `desynchronized` and `throttled` from the account spec, where `active` may be true. Decide visibility on `active`; `status` only explains. New values may appear.

**`#info`** -- unsequenced notice, not persisted. `name` is `OutdatedCursor`.

The older `#handle`, `#migration`, and `#tombstone` messages are gone, replaced by `#identity` and `#account`. The spec warns that deprecated fields may be removed from the Lexicon even though that breaks evolution rules, so tolerate their absence.

### What Sync 1.1 changed for a consumer

- **Inductive verification.** `prevData`, `ops[].prev`, and the extra MST nodes in `blocks` let you check each commit against the previous state without holding the repo. You keep only `rev` and `data` per repo. The alternative, holding every repo's full MST, is too expensive at scale.
- **`#sync` replaces the special paths.** There are no `tooBig` commits to chase and `rebase` is unused. Hard size limits bound every commit, and a reset or ambiguous state arrives as `#sync`, which you answer by fetching the repo.
- **Relays are non-archival.** They no longer mirror full repos, which is why running one is bandwidth-bound and not storage-bound. On the reference relay, `getRepo` is an HTTP redirect to the account's PDS, so follow redirects and expect PDS rate limits.
- **A relay may still pass unverified commits.** The reference relay has a lenient mode (`RELAY_LENIENT_SYNC_VALIDATION`) that forwards commits failing MST inversion, for PDS hosts that have not upgraded. The docs do not say that every public relay enforces strictly, so verify yourself if it matters.

### Validation checklist

Relays do some checks, but the consumer is responsible. Condensed from the sync spec:

1. Resolve identity yourself. Ignore `#commit` and `#sync` for a DID with no working atproto identity (no signing key, no PDS entry, or tombstoned).
2. If you subscribe directly to PDS hosts, accept repo events for a DID only from the host its DID document names.
3. Ignore `#commit` and `#sync` for accounts that are not `active`.
4. Verify the commit signature against the current signing key. On failure, refresh the identity once and retry (the key may have rotated); reject if it still fails.
5. Check the message fields against the signed commit object in `blocks`; reject mismatches.
6. Invert `ops` against the partial MST in `blocks` (a create becomes a delete, and so on) and compare the resulting root with `prevData`. An incomplete or wrong `ops` list fails here.
7. Ignore a `rev` at or below the last one you processed for that DID. Reject a `rev` more than a few minutes in the future.
8. If `since` is not your last `rev`, or `prevData` is not your last `data`, mark the repo out of sync.
9. Reject oversized messages and malformed repo structures (missing fields, bad MST).
10. Records: a record that is not CBOR or exceeds size limits may fail the event. If one record fails your validation, skip that record and keep processing the others. If the commit or MST is bad, mark the repo invalid, keep what you indexed, and mark it valid again on the next valid commit. Relays do not validate records against Lexicons; an app view may.
11. Rate-limit events per account and per upstream, including the recovery paths (identity refresh, resync). Rate-limit your own outbound requests per host, and refuse URLs that point at local or internal addresses, since hostnames come from untrusted input.

### Staying in sync

The spec's pattern for an indexer that wants some collections across the whole network:

- Per account, store the identity cache, hosting status (upstream and your own local override, so you can take accounts down yourself), last `rev` and `data`, and a sync status: `desynchronized` (the default), `in-progress`, or `synchronized`.
- Per record in scope, store DID, path, and CID in a table sorted by DID and path.
- `synchronized` repo: validate the commit, apply its ops to the record table, and advance `rev` and `data`. A `#sync` that matches your state is a no-op.
- A broken chain or a non-matching `#sync` sets the repo to `desynchronized`. Drop repo events while in that state; queue them while `in-progress`.
- Resync workers pick up `desynchronized` repos, mark them `in-progress`, fetch the full repo CAR, walk its records, and diff against the record table: missing in the table is a create, a different CID is an update, missing in the CAR is a delete. Then store the new `rev` and `data`, drain the queued events, and mark the repo `synchronized`.
- Fetch the CAR from your direct upstream first. A reset repo makes every consumer refetch at once, and the upstream can cache or redirect instead of letting the PDS take the herd.
- Validate every commit for accounts in scope, even commits that touch no collection you index, because the chain breaks otherwise.
- To backfill, insert accounts as `desynchronized`. `com.atproto.sync.listReposByCollection` lists the DIDs that have records in a collection.

In Go, `events.HandleRepoStream` with a scheduler from `events/schedulers` handles framing and dispatch, and `atproto/repo` has `VerifyCommitMessage`, `VerifySyncMessage`, and `VerifyCommitSignature`; see `indigo-go.md`. `goat firehose --verify-mst` checks a stream from the command line.

## Sync endpoints

The sync spec does not list these in one place; the `com.atproto.sync.*` Lexicons are authoritative. What the docs and the reference relay's README say:

| Endpoint | Served by | Purpose |
|---|---|---|
| `subscribeRepos` | PDS, relay | The firehose. |
| `getRepo` | PDS; relay (reference relay redirects to the PDS) | Full repo as one CAR: all records, MST nodes, and the signed commit. Unauthenticated. |
| `getRecord` | Full mirrors, per the account lifecycle guide | Named beside `getRepo` there; not described further. |
| `getRepoStatus` | PDS, relay | Hosting status (`active`, `status`) of one account at that host. Ask the account's PDS when sources disagree. |
| `getLatestCommit` | Relay (optional) | Listed in the relay README; not described in the docs. |
| `listRepos` | PDS; optional on a relay | Enumerate repos, to drive a backfill. |
| `listReposByCollection` | Some relays | DIDs with records in a collection. Not required by the protocol; the Bluesky relays serve it through a separate `collectiondir` service. |
| `listHosts`, `getHostStatus`, `requestCrawl` | Relay | Relay-specific. `listHosts` enumerates the PDS hosts a relay subscribes to; a PDS calls `requestCrawl` to get picked up. |
| `listBlobs` | PDS | Blob CIDs for a repo; see `blobs.md`. |

If you serve repo copies yourself, apply deletions and status changes within seconds or minutes. The spec rules out redistributing static bulk snapshots for that reason. The `Atproto-Repo-Rev` response header, which tells a client how far a service has indexed its repo, is covered in `xrpc.md`.

## Jetstream

Jetstream consumes the firehose and serves it as filtered JSON over a WebSocket. Current Jetstream (the README's "full-network archive, replay, and streaming service"; the original lives on as `jetstream-legacy`) also keeps an archive of the whole network, which gives three ways to consume:

- **Live tail** -- one WebSocket, events as they happen.
- **Replay** -- history pulled over HTTP, then a cutover to the WebSocket.
- **Snapshot** -- a point-in-time copy of the archive over HTTP, with no live tail.

```
wss://jetstream2.us-east.bsky.network/subscribe?wantedCollections=app.bsky.feed.post
```

A commit event on that endpoint looks like this (also `identity` and `account` kinds):

```json
{
  "did": "did:plc:eygmaihciaxprqvxpfvl6flk",
  "time_us": 1725911162329308,
  "cursor": 12345,
  "kind": "commit",
  "commit": {
    "rev": "3l3qo2vutsw2b", "operation": "create",
    "collection": "app.bsky.feed.like", "rkey": "3l3qo2vuowo2b",
    "cid": "bafyrei...", "record": { "$type": "app.bsky.feed.like", "...": "..." }
  }
}
```

User documentation is at https://bsky.network/docs/jetstream; fetch it for current hosts and parameters. Bluesky's 2024 announcement listed `jetstream1` and `jetstream2` under both `us-east.bsky.network` and `us-west.bsky.network`. The points below come from the repository's design document (`docs/README.md`) and Go package documentation, and may move:

- Two WebSocket endpoints. `/subscribe` keeps the original JSON and parameters (`wantedCollections`, `wantedDids`). `/xrpc/network.bsky.jetstream.subscribeEvents` is the newer stream, with `kinds`, `dids`, and `collections`; it rejects the old parameter names with a 400.
- Resume with `?cursor=` set to an event's `cursor`, a per-instance sequence number. A `time_us` value is also accepted, for compatibility with the original Jetstream.
- A WebSocket cursor only reaches back a bounded window (36 hours by default). Older history comes from the archive over HTTP, which a client library plans and downloads for you. The Go client is the module root, `github.com/bluesky-social/jetstream`; its package documentation shows live tail, replay, and snapshot.
- Delivery is at least once, so write idempotent handlers, and rewind a little when switching hosts. Events for one DID stay in order; there is no global order.
- Replay does not hide dead records. You receive the create and later the delete, account, or sync event that removes it, and you fold them yourself. Keep the account, identity, and sync events in your subscription for that reason, even when filtering by collection. `/subscribe` never emits sync events.
- Self-hosting starts with a full-network backfill (many hours, a few TB of disk), during which the server answers 503.

Trade-off: Jetstream events carry no signatures or MST nodes, so nothing proves who wrote a record. The announcement advises against it for moderation, anti-abuse, or anything where "who said what" matters. The current design stores each record's raw CBOR so that records can be spot-checked against the PDS, and names cryptographic proof storage as a non-goal. The announcement also notes that Jetstream is not formally part of the protocol.

## Tap

Tap is a single-tenant Go service that sits between a relay and your app. It subscribes to the firehose, verifies repo structure, MST integrity, and signatures, backfills each tracked repo from its PDS, resyncs repos that fall out of sync, and delivers filtered JSON events. It keeps its state in SQLite or Postgres, chosen by `TAP_DATABASE_URL` (default `sqlite://./tap.db`), and listens on `:2480`. Resync is automatic: a repo whose commit fails Sync 1.1 validation is marked desynchronized and refetched from its PDS, with live events buffered meanwhile and replayed after (marked `live: false`).

```shell
go install github.com/bluesky-social/indigo/cmd/tap@latest
tap run --disable-acks=true

# in another terminal
websocat ws://localhost:2480/channel
curl -X POST http://localhost:2480/repos/add \
  -H "Content-Type: application/json" \
  -d '{"dids": ["did:plc:ewvi7nxzyoun6zhxrhs64oiz"]}'
```

(The guide's snippet runs `go run ./cmd/tap run ...`, which only works inside an indigo checkout.)

What happens when a repo is added:

1. Tap fetches the full repo from the account's PDS with `getRepo`.
2. Firehose events for that repo are buffered meanwhile.
3. Historical events, marked `live: false`, are delivered first.
4. The buffered live events are drained.
5. New events arrive as they happen, marked `live: true`.

Delivery semantics:

- At least once. An event is redelivered if Tap restarts before the ack or the ack times out, so handlers must be idempotent.
- Ordered per repo, not globally. A live event waits for everything before it and must be acked before anything after it is sent; historical events for a repo are sent concurrently with each other.
- Three modes: WebSocket with acks (the default), fire-and-forget (`--disable-acks`, can lose data, meant for testing), and webhook (`TAP_WEBHOOK_URL`, where a 200 response is the ack).
- In the default mode, an unacked live event holds back that repo's later events until Tap retries it after a timeout. The only client library the docs name is TypeScript (`@atproto/tap`), and the README does not document the ack message; in `cmd/tap/types.go` it is `{"type": "ack", "id": <event id>}` sent back on the socket.
- Several WebSocket clients share the stream; events are spread across them.

Which repos Tap tracks: the ones you add through `/repos/add` (the default), every repo with a record in `TAP_SIGNAL_COLLECTION`, or the whole network with `TAP_FULL_NETWORK` (terabytes, and days to weeks to backfill). `TAP_COLLECTION_FILTERS` then narrows which records are delivered. To sync every record of one type, set the collection as both the signal and the filter. Identity events are always delivered for tracked repos.

Events are `{"id", "type": "record", "record": {live, rev, did, collection, rkey, action, cid, record}}` or `{"id", "type": "identity", "identity": {did, handle, is_active, status}}`. Identity events cover both handle and account status changes.

For local development, `--no-replay` skips replaying from a stale firehose cursor on restart. Set `TAP_ADMIN_PASSWORD` if Tap is reachable from the internet. The README has the full configuration and HTTP API: https://github.com/bluesky-social/indigo/blob/main/cmd/tap/README.md. Deployment is in `hosting.md`.

## Backfilling by hand

Per repo, the same shape as Tap's cutover:

1. Look up the `rev` you hold for the DID.
2. If you have none, start buffering the repo's firehose events, then download and process the repo from `com.atproto.sync.getRepo`.
3. Take the `rev` from the downloaded commit.
4. Replay the buffer, skipping events whose `rev` is at or below it.

Enumerate repos with `com.atproto.sync.listRepos` on a relay or on each PDS, or with `listReposByCollection` when you only care about some collections.

- You make one `getRepo` call per account, so rate-limit yourself, or the PDS or relay firewall will block you.
- The whole network is hundreds of GB and demanding to process. Backfilling the Bluesky Lexicons is slow and expensive; backfilling other Lexicons typically is not.
- An app with its own Lexicons can backfill its data as it writes it, using the same code paths, and never needs a bulk run (the Statusphere tutorial does this; see `app-view.md`). For wider lookups, the guide suggests Jetstream and backlinks with selective backfill.

## Account status and consumption

- Track hosting status per DID from `#account`. It is the emitting host's status, passed hop by hop, and not self-certifying; `getRepoStatus` on the account's PDS settles doubt.
- `active: false`: stop serving the account's records, derived views, blobs, and repo exports at once. For `deleted` and `takendown`, purge on your own schedule. For `deactivated` and `suspended`, keep the data and show the account as unavailable.
- Ignore `#commit` and `#sync` for an account that is not active. A PDS should not send them, and relays should not forward them.
- Reactivation is an `#account` with `active: true`. If you purged the content, refetch the repo or wait for the next `#commit`; a PDS should send an empty one after a long absence.
- A migration reaches you from a relay as `#identity`, `#account`, and `#commit` from the new PDS. Refresh the identity cache and advance `rev`; nothing else is needed.
- For a new account the recommended order is `#identity`, `#account`, `#commit`, but it is not guaranteed. Expect partial or misordered events.

The full lifecycle is in `accounts.md`.

## Sources

- https://atproto.com/specs/sync
- https://atproto.com/specs/event-stream
- https://atproto.com/specs/repository (diffs, commits, operation inversion)
- https://atproto.com/specs/account
- https://atproto.com/guides/sync
- https://atproto.com/guides/streaming-data
- https://atproto.com/guides/backfilling
- https://atproto.com/guides/the-at-stack
- https://atproto.com/guides/account-lifecycle
- https://atproto.com/guides/self-hosting
- https://atproto.com/guides/data-validation
- https://atproto.com/blog/relay-updates-sync-v1-1, https://atproto.com/blog/introducing-tap, https://atproto.com/blog/jetstream (background)
- https://github.com/bluesky-social/indigo/blob/main/cmd/tap/README.md
- https://github.com/bluesky-social/indigo/blob/main/cmd/relay/README.md
- https://github.com/bluesky-social/jetstream (README, `docs/README.md`, `doc.go`); user docs at https://bsky.network/docs/jetstream
- The `com.atproto.sync.subscribeRepos` Lexicon (deprecated fields, error names, `#info`)
