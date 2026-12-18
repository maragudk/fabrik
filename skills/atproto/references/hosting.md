# Hosting and operating atproto services

How to self-host the pieces of the stack -- PDS, relay, Tap, an AppView, Ozone -- and what the docs say about taking a PDS to production. Read this when deploying, sizing, or hardening any of them. For what an app needs in the first place, see `app-view.md`.

## What to run

| Component | Kind | Cost profile | Run it when |
|---|---|---|---|
| PDS | Data-level: hosts accounts and repos | Modest VPS | You host your own account, or want signup inside your app |
| Tap | Sync utility in front of your indexer | Single Go binary with SQLite or Postgres | Your app indexes records from the network |
| AppView (your app) | Application-level | Grows with the Lexicons you replicate | You are building an app |
| Ozone | Labeler and moderation UI | 1-2 GB memory, 1-2 CPU cores to start | You moderate a PDS or an app |
| Relay | Application-level: aggregates PDS streams | Bandwidth-heavy, storage-light | Rarely; apps normally bootstrap off an existing relay |

A typical app deployment is the app, a database, and Tap, with an optional PDS for signups on a separate domain.

## PDS

- **Install** from https://github.com/bluesky-social/pds, which has the install script, Docker images, and an FAQ. It targets a modestly resourced VPS. The implementation itself is TypeScript, in `packages/pds` of https://github.com/bluesky-social/atproto. Configuration lives in `pds.env`.
- **Admin tooling:** the PDS Docker image includes `goat`, the Go command-line tool, for admin functions. Some moderation-related PDS endpoints are not exposed via XRPC; `goat` can reach them (see `pds_admin.go` in https://github.com/bluesky-social/goat).
- **Account self-service:** the reference PDS serves an account management page at `https://<pds-host>/account` (devices, authorized apps, password, email).
- **Other implementations:** Tranquil PDS (Rust) and Cocoon (Go) are community PDSes. PDS Gatekeeper is a community add-on that adds 2FA and other security features to a self-hosted PDS.
- **Entryway:** Bluesky runs many PDSes behind an "entryway" service. That is their deployment pattern, documented at https://docs.bsky.app/docs/advanced-guides/entryway.

### Changing a PDS hostname

1. Change the PLC entry for each hosted account, so every DID document points at the new host. The docs suggest a community tool for this: https://boat.kelinci.net/plc-applicator.
2. Update DNS, then change the domain name in `pds.env`.

This is possible but not turnkey once accounts are active, since each account is migrated individually. The hostname is also where users type their password, so password managers remember it. Choose it once.

## Going to production

The docs frame this as hardening for a service with many thousands of users.

### Domains

Give the PDS and any app you run separate registrable domains. The PDS serves image and video blobs from the same domain name as its OAuth and session pages, so an app sharing that domain, even on a sibling subdomain, invites credential theft. The docs' example: for an app at `greensky.app`, do not use `pds.greensky.app`; use something like `greensky-pds.net`. A PDS at `pds.greensky.social` would likewise rule out a later OAuth client at `chat.greensky.social`. The PDS sends restrictive CORS headers by default.

### Backups and recovery

The install script configures SQLite: one database per account's repository (by default under `/pds/actors/`) plus a few PDS-wide databases. The docs recommend Litestream for backup:

- Set `PDS_SQLITE_DISABLE_WAL_AUTO_CHECKPOINT` to `true`. The PDS then keeps the write-ahead log open and leaves checkpointing to Litestream.
- Run Litestream under systemd or another scheduler, with a script that finds the most recently updated databases and backs them up. Litestream checkpoints and trims the WAL, so it does not grow without bound.
- Make sure that script also runs on SIGTERM when containers or pods are torn down.

Disaster recovery, as the docs describe it: restore the latest per-account databases (possibly hours stale) and the PDS-wide databases (roughly complete), run a recovery script that reapplies repo operations from the PDS's own firehose output, including identity and account updates, then start the PDS. The docs do not link such a script.

### PLC keys

Two environment variables decide who can change your users' identities:

- `PDS_PLC_ROTATION_KEY_K256_PRIVATE_KEY_HEX` -- the rotation key the PDS uses for PLC operations, including recovering accounts. Keep it in a KMS or HSM. On AWS, use KMS through `PDS_PLC_ROTATION_KEY_KMS_KEY_ID` instead.
- `PDS_RECOVERY_DID_KEY` -- a public key added to each user's DID. Store its private key somewhere safe; it is what recovers accounts after a catastrophic loss that includes the rotation key above.

See `identity.md` for rotation keys and `accounts.md` for recovery.

### Blob storage

The install script stores blobs on local disk. That is fine for a small deployment. For production the docs strongly recommend S3-compatible object storage (for example Minio or a VPS provider's offering).

### Rate limits and scaling out

- The PDS ships with repo operation limits. If you remove them, the relay may limit your whole PDS, because relays apply default event rate limits per PDS host. Keep them unless you also run the relay.
- The install script runs one Node process. The processes are stateless on top of SQLite, so you can run several, but they then need Redis to share state such as rate-limit counters: `PDS_REDIS_SCRATCH_ADDRESS` (for example `localhost:6379`) and `PDS_REDIS_SCRATCH_PASSWORD`.
- With several processes, the docs suggest Litestream sidecar containers for the SQLite databases.

### Moderation as an operator

- Moderation actions can be applied at both the PDS level and the AppView level.
- If you run a relay, its admin web interface has forms for account-level and PDS-level actions.
- Ozone can be granted permission to read PDS-private information such as account email, which helps with account recovery. For that reason, run separate Ozone instances for PDS moderation and for a standalone AppView, unless one organization does both.

### Spam and signups

Running a PDS with open signup makes you responsible for what it emits.

- Keep invite codes enabled; they are the most effective control against automated signups. To issue a code and register an account in one step, do it programmatically (the PDS repo README shows how) rather than turning invites off.
- Relays limit new signups from a new PDS until it has a track record, and may limit again on a spam influx. Plan for it, and contact relay operators before an expected signup wave.
- A captcha in the signup flow and a labeler for abusive accounts are the next steps.

## Relays

- **Cost:** a full-network relay needs no special hardware and, per the docs, is not particularly expensive; the main cost is ingress and egress bandwidth. It is not storage-intensive, because since Sync 1.1 relays need not keep archival copies of repositories.
- **Scope:** relays usually run full-network, but partial-network relays (a community, an app, a region) are a valid, cheaper deployment.
- **Implementations:** the reference relay in indigo (Go, `cmd/relay`, see its README) and Blacksky's `rsky-relay` (Rust).
- **Role:** a relay does not interpret records. It rate-limits and polices individual PDSes, stores events temporarily, and rebroadcasts them.
- **Public relays** exist from Bluesky PBC (the default for the reference PDS), microcosm, Blacksky, Upcloud, and firehose.network, each with its own limits and policies. The list is in the "AT Stack" guide. Apps normally bootstrap off one of these rather than running their own.

See `sync.md` for the protocol side.

## Tap

Tap is a single Go binary that listens on port 2480 and keeps its state in SQLite (by default `./tap.db`) or Postgres. Ways to run it:

```bash
# from source
go install github.com/bluesky-social/indigo/cmd/tap@latest
tap run

# container; mount /data to persist state
docker run -p 2480:2480 -v ./data:/data ghcr.io/bluesky-social/indigo/tap:latest
```

- The Dockerfile is at `cmd/tap/Dockerfile` in indigo. The same directory has `RAILWAY_DEPLOY.md`, a quick start for Railway.
- Set `TAP_ADMIN_PASSWORD` whenever Tap is reachable from outside. All its HTTP endpoints then require Basic auth with username `admin`, and Tap sends the same credentials to your webhook, so the webhook can authenticate Tap.
- Tap's state is what lets it resume, so give it a persistent volume.
- The README describes Tap as designed for moderate scale (millions of repos, 30k+ events per second) and as still in beta.

Configuration and delivery modes are in `sync.md` and the Tap README; using Tap from an app is in `app-view.md`.

## AppViews

The docs call hosting an AppView possible but resource-intensive, and something you do only to provide application infrastructure. The cost is driven almost entirely by which Lexicons you replicate:

- The first job is replicating all network data for the Lexicons you handle. For your own Lexicons that is small; for the Bluesky Lexicons it is large (see `app-view.md` on backfill cost).
- For backfills with very many records, the docs report good experience with ClickHouse.
- Put the app on a different domain from any PDS you run (see "Domains").
- If you want users new to the network to sign up inside your app, the docs recommend hosting a PDS alongside it.
- Community services can replace parts of an AppView: Microcosm's tooling provides query APIs (backlinks, for instance) without a dedicated AppView. Blacksky publishes a documented example of a full AppView architecture at https://blackskyweb.xyz/overview/.

## Ozone

Ozone is the labeling service and moderation web interface. Run it on its own small VPS (1-2 GB of memory and 1-2 CPU cores suffice to start), following `HOSTING.md` in https://github.com/bluesky-social/ozone. Create a dedicated account for the labeler before installing: setup marks that account as a moderation service in its PLC registration (with an email confirmation) and publishes an `app.bsky.labeler.service` record to it. See `moderation.md` for labels, labelers, and using Ozone.

## Deploy recipes

Community-contributed deployments that do not use the official tooling, or target other environments, are collected at https://github.com/bluesky-social/deploy-recipes.

## Sources

- https://atproto.com/guides/self-hosting
- https://atproto.com/guides/going-to-production
- https://atproto.com/guides/the-at-stack
- https://atproto.com/guides/account-management
- https://atproto.com/guides/backfilling
- https://atproto.com/guides/using-ozone
- PDS install repo: https://github.com/bluesky-social/pds
- Tap README: https://github.com/bluesky-social/indigo/blob/main/cmd/tap/README.md
- Relay README: https://github.com/bluesky-social/indigo/blob/main/cmd/relay/README.md
