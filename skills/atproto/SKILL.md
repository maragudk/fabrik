---
name: atproto
description: Guide for building on the AT Protocol (atproto, the "atmosphere", the protocol behind Bluesky) -- apps and app views, Lexicons, OAuth and permission scopes, reading and writing records, syncing from the firehose, Jetstream, or Tap, identity (DIDs, handles), blobs, labels and moderation, Spaces (non-public data), and self-hosting a PDS. Use this skill whenever the user is building or debugging anything on atproto or Bluesky -- writing Lexicon JSON, calling `com.atproto.*` or `app.bsky.*` endpoints, handling `at://` or `at:space/` URIs, DIDs (`did:plc:...`, `did:web:...`), handles, TIDs, OAuth client metadata or scopes such as `repo:...` and `include:...`, the indigo Go SDK (`github.com/bluesky-social/indigo`), the `goat`, `lex`, or `tap` tools, feed generators, labelers, or a PDS. Triggers even if the user never says "atproto" -- "lexicon", "PDS", "app view", "firehose", "jetstream", "did:plc", or an `at://` URI is enough. The protocol and its tooling changed a lot during 2026, so consult this skill instead of answering from memory.
license: MIT
---

# AT Protocol (atproto)

A guide for building on atproto, the protocol behind Bluesky and the wider atmosphere of interoperable apps. This file is the overview and the router. The detail lives in `references/`, one file per topic, each distilled from the official docs at <https://atproto.com/docs> as they stood on 2026-12-17.

The docs keep moving. Each reference ends with the pages it was drawn from. When a task hangs on an exact flag, field, or limit, fetch that page and trust it over this skill.

## Mental model

Users publish JSON **records** into per-user **repositories**. The change streams of those repositories sync across the network and drive applications. All public data is signed by its author, so anyone can rebroadcast it and anyone can verify it.

- **DIDs** are the permanent account IDs (`did:plc:...`, `did:web:...`). **Handles** are mutable DNS names that point at a DID.
- A **repository** holds one account's public records, grouped into **collections**. A record's address is `at://<did>/<collection>/<rkey>`.
- **Lexicons** are the schemas. A Lexicon names a record type or an HTTP endpoint by **NSID** (`com.example.thing`), and the collection a record sits in is the NSID of its schema.
- **XRPC** is plain HTTPS with routes named by Lexicon: `/xrpc/<NSID>`.
- **Blobs** (images, video) are stored beside the repository and referenced from records.
- **Spaces** hold non-public records, with access granted by a space authority. They sync by a separate path and never reach relays.

## The services

| Service | Role |
|---|---|
| **PDS** (Personal Data Server) | Hosts accounts: repository, blobs, signing key, OAuth login. The source of truth for its accounts. |
| **Relay** | Aggregates the event streams of many PDSes into one firehose. An optimization, not an authority, and it does not interpret records. |
| **Application** (AppView) | Indexes the records it cares about and serves views of them. This is usually what you build. |
| **Labeler** | Publishes signed moderation labels about accounts and records. |
| **Jetstream, Tap** | Sync helpers between a relay and your app: Jetstream gives filtered JSON, Tap gives verified JSON plus backfill. |
| **PLC directory** | Stores and serves the operation logs behind `did:plc` identities. |

How an app works: users sign in with OAuth, which tells your app where their PDS is. Your app reads and writes records by calling that PDS. To see what everyone else wrote, your app syncs from a relay (through Jetstream or Tap), validates records against Lexicons as it would validate HTTP input, and indexes them in its own database. Moderation comes from labelers you subscribe to or run.

## What changed in 2026

Model memory of atproto is likely to predate these. Read the reference before relying on recall.

- **Spaces** bring non-public data to the protocol: `space` Lexicons, `at:space/...` URIs, `space:` scopes, their own sync path. Live on the network since December 2026. See `spaces.md`.
- **Granular permissions and permission sets** replace the broad `transition:generic` scope. Apps request `repo:<nsid>`, `rpc:...`, `blob:...`, or `include:<permission-set>`. See `permissions.md`.
- **New tooling.** The TypeScript SDK is `@atproto/lex` with a `lex` CLI that installs Lexicons from the network and generates code. `goat` is the Go CLI for records, identities, accounts, and creating, linting, and publishing Lexicons. See `lexicon.md` and `indigo-go.md`.
- **Lexicons are published on the network**, as records, located through a `_lexicon` DNS TXT record. See `lexicon.md`.
- **Tap and Jetstream** are the recommended ways to ingest. The raw firehose is the layer beneath them. See `sync.md`.
- **Sync 1.1** changed the firehose events and how they are verified. See `sync.md`.

## What to read

Read the reference for the task before writing code or giving specifics. For a question that spans topics, start with `app-view.md`; it ties the others together.

| You are doing | Read |
|---|---|
| Building an app end to end, a feed generator, or a bot | [`references/app-view.md`](references/app-view.md) |
| Writing Go against indigo, or using `goat` | [`references/indigo-go.md`](references/indigo-go.md) |
| Sign-in, OAuth clients, client metadata, DPoP, sessions | [`references/oauth.md`](references/oauth.md) |
| Choosing scopes, defining a permission set | [`references/permissions.md`](references/permissions.md) |
| Authoring Lexicons; installing, generating, linting, publishing them | [`references/lexicon.md`](references/lexicon.md) |
| Naming and design conventions for Lexicons | [`references/lexicon-style.md`](references/lexicon-style.md) |
| Calling XRPC endpoints, reading and writing records, service auth, proxying | [`references/xrpc.md`](references/xrpc.md) |
| Getting data off the network: Jetstream, Tap, the firehose, backfill | [`references/sync.md`](references/sync.md) |
| Private or shared-with-a-group data | [`references/spaces.md`](references/spaces.md) |
| DIDs, handles, AT URIs, NSIDs, TIDs, record keys | [`references/identity.md`](references/identity.md) |
| Account status, deletion, deactivation, migration, recovery | [`references/accounts.md`](references/accounts.md) |
| Images, video, and other blobs | [`references/blobs.md`](references/blobs.md) |
| Labels, labelers, reports, Ozone | [`references/moderation.md`](references/moderation.md) |
| The data model, repository internals, MST, CAR files, size limits | [`references/repository.md`](references/repository.md) |
| Running a PDS, relay, or Tap; going to production | [`references/hosting.md`](references/hosting.md) |

## Default stack for Markus's Go projects

- **Protocol work**: the indigo Go SDK (`github.com/bluesky-social/indigo`) for identity, syntax, XRPC, OAuth, repositories, and Lexicon validation. `indigo-go.md` has snippets that compile against current indigo.
- **Ingestion**: Tap or Jetstream feeding the indexer. Both are Go binaries that run beside the app.
- **Storage**: SQLite or Postgres for the index, with the stream cursor stored in the same database.
- **HTML**: gomponents and Datastar, per their own skills.
- **Command line**: `goat` for poking at the network and for Lexicon work.

## Gotchas

These bite people the first time they build on atproto, or are the likeliest to be stale in memory.

- **Store DIDs, not handles.** A handle is a claim until verified both ways: handle to DID, then the DID document's first valid `alsoKnownAs` entry back to the handle. Key rows by DID or DID-form AT URI. `handle.invalid` is a placeholder handle on a valid account.
- **Go's `net/url` cannot parse AT URIs** (the DID authority contains colons). Use indigo's `atproto/syntax`. Do not trust a TID record key as a timestamp or as unique.
- **Drive visibility from the `active` flag** of account events, not the `status` string, and filter on it in read queries. Inactive means stop serving records, blobs, and derived views at once; only `deleted` and `takendown` mean purge. A delete event carries no record body.
- **Handlers must be idempotent.** Tap and Jetstream both deliver at least once, ordered per repo and not globally. Commit your index writes before you ack (Tap) or store the cursor in the same transaction as the rows it produced (Jetstream, firehose).
- **Jetstream is not self-authenticating.** Do not use it where "who said what" must be proven, such as moderation; use Tap or verify the firehose yourself.
- **Request granular scopes,** not `transition:generic`: `repo:<nsid>` per collection, `blob:*/*` for uploads, or a permission set via `include:`. `blob`, `account`, and `identity` scopes can never go in a permission set. Check which scopes the user actually granted.
- **OAuth has no pre-registration and trusts no issuer by default.** After the token response, verify that the `sub` DID really is served by that authorization server, even for login-only apps, or any server can log in as any DID (SDKs do this). Refresh tokens are single-use, so serialize refreshes per session.
- **App passwords are for bots and scripts only.** User-facing apps use OAuth, and app passwords cannot reach Spaces at all.
- **Published Lexicons cannot change their constraints,** in either direction. Add optional fields only; mint a new NSID (conventionally `...V2`) for anything else. Publishing is per NSID group: each group needs its own `_lexicon` DNS TXT record. No floats in the data model, and `$type` is required on records and union members.
- **Never serve PDS blobs straight to browsers.** Fetch server-side and serve from your own CDN or proxy. Stripping EXIF is the uploading client's job, which means your app. A blob uploaded but never referenced is garbage collected.
- **A PDS needs its own registrable domain,** not a subdomain of your app, because it serves user blobs from the same origin as its login pages.
- **Spaces are access control, not encryption,** and never reach relays. Your app still decides which of its users may see a Space it can sync, and serves blobs with the viewer's access. Index Space records by Space as well as author, collection, and rkey.
- **`putRecord` replaces the whole record.** Read, modify, and write back with a swap CID, or you wipe fields other apps set (the docs' own profile example does this). In indigo, `LexiconTypeDecoder` fails on any `$type` without a registered Go type; use `api/agnostic` for collections you have no types for.
- **A bare `lex` may be the Unix lexer generator** (`/usr/bin/lex` on macOS), not the atproto tool. Run `npx @atproto/lex` (or `pnpm exec lex`, or `ts-lex`); see `lexicon.md`.

## The docs

Guides live at `https://atproto.com/guides/<name>` and specs at `https://atproto.com/specs/<name>`. The spec index is <https://atproto.com/specs/atp>, and SDKs for other languages are listed at <https://atproto.com/sdks>.

The site is built from MDX in <https://github.com/bluesky-social/atproto-website>, under `src/app/[locale]/{guides,specs}/<name>/en.mdx`, with each guide's code samples in a `_snippets/` directory beside it. Reading the source there is often easier than scraping the rendered page.

Worked examples: the [Statusphere tutorial](https://atproto.com/guides/statusphere-tutorial), the [cookbook](https://github.com/bluesky-social/cookbook) of small example apps (Go OAuth web and CLI apps among them), and [Bluesky's own Lexicons](https://github.com/bluesky-social/atproto/tree/main/lexicons).
