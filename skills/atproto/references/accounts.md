# Accounts: hosting status, lifecycle, migration, recovery

How an account exists on the network over time. Read this when an indexer or app view has to react to `#account` and `#identity` events, when hiding or deleting data for inactive accounts, or when moving or recovering an account. The identifiers themselves are in `identity.md`; the wire format of the events is in `sync.md`.

Terms: an *identity* is the immutable DID. An *account* is that identity's hosting on a PDS. An identity can have accounts on several PDSes, but only one is current: the one its DID document points to.

## Hosting status

Every service that redistributes an account's data (PDS, relay, app view) keeps its own hosting status for it: an `active` boolean plus an optional `status` string. `com.atproto.sync.getRepoStatus` and the `#account` event both carry the pair.

| `status` | `active` | Meaning | What a downstream service does |
|---|---|---|---|
| (none) | true | Normal. | Serve content. |
| `deactivated` | false | The user paused the account. Implied temporary. Also the initial state of a new account during migration. | Stop serving; keep the data. |
| `suspended` | false | A host or service paused the account. Implied temporary. | As for `deactivated`. |
| `deleted` | false | The user or host deleted the account. Implied permanent, but can be reverted. | Stop serving; remove the content. |
| `takendown` | false | A host or service took the account down. Implied long-term, but often reverted. | Stop serving; delete promptly or hold, by local policy. |
| `desynchronized` | may be true | The service hit a problem syncing the repo and may be missing content. | Informational. |
| `throttled` | may be true | The service paused processing new content after a rate limit. | Informational. |

- Drive visibility from `active` alone. `status` only refines infrastructure behavior (delete or keep). New status values may be added, so an unknown string with `active: false` still means "stop serving."
- When an account is not active, do not serve its repo exports (CAR), records, derived views and embeds, blobs, or derived blobs such as thumbnails.
- Identity data (DID document, handle) and the status itself are not content, and may still be served. Saying "this account is deactivated" is encouraged.
- A tombstoned identity (DID) counts as `deleted`.
- An account never seen before has no status.

### How status propagates

Status is not signed, unlike repo data, so it cannot be verified or passed along between arbitrary parties. It travels hop by hop: each service adopts the status its upstream reports, and a relay that overrides it (an infrastructure takedown, for example) broadcasts its own `#account` event.

- A downstream service should not show an account as active when its upstream says inactive. "Upstream" is informal; with several relays that disagree, the service needs its own policy.
- An unreachable PDS is not a status change. Leave the account as it was, at least for a while, so that an outage does not take accounts offline.
- When in doubt, call `com.atproto.sync.getRepoStatus` on the account's current PDS (from the DID document). Inactive there generally means inactive everywhere, above all for deactivation and deletion by the user. The PDS can still misreport, and it does not know about takedowns further downstream.
- Status changes can be expensive to process. Rate-limit them per DID and per upstream host.

### Deleted records

Removing single records is separate from account status: when a record is deleted from a repo, stop serving it. Do not distinguish "deleted" from "never existed" unless the Lexicon defines explicit tombstones. Delete events on the firehose deliberately omit the record content. The PDS is the source of truth; a deleted record may survive in services that fell out of sync or do not follow the protocol.

## Lifecycle transitions and their events

What the PDS emits on its event stream, and what the rest of the network should do. The orders are recommendations, not formally specified, so write consumers that tolerate missing, repeated, and out-of-order events.

| Transition | PDS emits | Relays and downstream services |
|---|---|---|
| Creation | `#identity` once the DID resolves and points at this PDS, `#account` once the account answers as active, `#commit` once the repo exists (it may be empty). Recommended in that order. | Process and pass through. |
| Deletion | `#account` with `active: false`, `status: deleted`. No further `#commit`. | Stop serving at once. Permanent deletion and updates to aggregates (counts) may be deferred by local policy. Errors may say "gone" or "not found." A relay need not purge its time-limited backfill window immediately. |
| Takedown | As for deletion, with status `takendown`. | As for deletion. |
| Deactivation | `#account` with `active: false`, `status: deactivated`. No further `#commit`. | Make content unavailable but keep it; ideally say the account is deactivated. Local copies may be deleted if the state lasts a long time. |
| Suspension | As for deactivation, with status `suspended`. | As for deactivation. |
| Reactivation | `#account` with `active: true`. After a deletion or a long inactive period, also an empty `#commit`, so that consumers resync. | Update the status. A service that no longer has the repo may fetch a CAR export from the PDS or a relay in the background, or wait for the next `#commit`. |
| Migration | See below. | Refresh the identity cache; record the new `rev` when the `#commit` arrives. Nothing else. |

Rules that hold for every transition:

- Ignore `#commit` events for an account whose local status is not active, and do not pass them on.
- A relay drops `#account` and `#commit` events that do not come from the PDS named in the account's DID document, and checks the same before honoring a reactivation.

Migration events, in order:

1. The new PDS creates the account as `deactivated` and emits nothing.
2. Once the DID document points at the new PDS, the new PDS emits `#identity`.
3. On activation, the new PDS emits `#account` (active) and then `#commit`: ideally empty, signed with the new signing key, and with a higher `rev`. The account spec allows a `#sync` event here instead of, or in addition to, the `#commit`.
4. The old PDS emits `#account` with `status: deactivated`. Relays usually drop it, because the old PDS is no longer current.

So a relay's subscribers see three events for a migration, all from the new PDS: `#identity`, `#account`, `#commit`.

## Migrating between PDSes

At the protocol level, an account has migrated when its DID document points at the new PDS, the account is active there, and the repo there has a valid signature and commit `rev`. The flow below is the usual cooperative way to get there. Its mechanisms are not formally part of the protocol and may change. To just move an account, use `goat account migrate` (it needs the full account password, not an app password) or the community tool PDS MOOver.

| Step | Where | Endpoint |
|---|---|---|
| 1. Check whether sign-up is gated (`inviteCodeRequired`, `phoneVerificationRequired`) | new | `com.atproto.server.describeServer` |
| 2. Get a service auth token, signed with the current signing key | old | `com.atproto.server.getServiceAuth` |
| 3. Create the account with the existing DID, the token as `Authorization: Bearer` | new | `com.atproto.server.createAccount` |
| 4. Export the repo as a CAR file (public endpoint) | old | `com.atproto.sync.getRepo` |
| 5. Import the repo | new | `com.atproto.repo.importRepo` |
| 6. Copy blobs one by one | both | `com.atproto.sync.listBlobs` (old), `com.atproto.repo.listMissingBlobs` (new) |
| 7. Copy private preferences | both | `app.bsky.actor.getPreferences`, `app.bsky.actor.putPreferences` |
| 8. Fetch the DID document values the new PDS wants | new | `com.atproto.identity.getRecommendedDidCredentials` |
| 9. Request an email token for the PLC operation | old | `com.atproto.identity.requestPlcOperationSignature` |
| 10. Sign the PLC operation (token plus the new signing key, rotation keys, PDS location, and so on) | old | `com.atproto.identity.signPlcOperation` |
| 11. Submit the signed operation | new | `com.atproto.identity.submitPlcOperation` |
| 12. Compare both sides | both | `com.atproto.server.checkAccountStatus` |
| 13. Activate | new | `com.atproto.server.activateAccount` |
| 14. Deactivate (`deleteAfter` schedules deletion) | old | `com.atproto.server.deactivateAccount` |

What to know at each stage:

- After step 3 the new account is `deactivated`. The user can log in to it, but the network still treats the old PDS as current, and OAuth and service-auth proxying do not work against the new one. Until the DID document changes (step 11), the migration can be abandoned with no effect on the existing account.
- Importing the repo again is harmless and recommended on a retry; the PDS works out the difference. To send less, take the `rev` that `checkAccountStatus` reports on the new PDS and pass it as `since` to `getRepo`; the result is a valid, smaller repo diff. If a large import fails with an odd error (a CORS error, when run in a browser), check memory on the new PDS first.
- Upload blobs only after the repo is imported and indexed. Blobs that no record references are not linked to the account and get garbage collected. `listMissingBlobs` avoids re-uploading blobs the new PDS already has. Fetching blobs of a deactivated account requires that account's auth. Missing blobs can be uploaded later, as long as the CID matches exactly.
- The reference PDS limits blob uploads to 1,000 per 24 hours per IP address. An operator can lift this for trusted sources with `PDS_RATE_LIMIT_BYPASS_IPS`, or with `PDS_RATE_LIMIT_BYPASS_KEY` and the `x-ratelimit-bypass` header; both bypass every rate limit.
- The preference endpoints are specific to the Bluesky app. Other apps may define their own, and state held outside the PDS (chat, for example) does not move.
- The old PDS signs the PLC operation with the rotation key it holds; the new PDS submits it, which lets the new PDS reject an operation that would leave the account broken. The email token expires quickly. This is the moment to add a self-controlled rotation key to the operation (see Recovery).
- A self-controlled identity (`did:web`, or `did:plc` with the user's own rotation key) skips steps 9 to 11: the user updates the DID document directly.
- After step 14, clients may need to log out and back in. Services with stale identity caches can fail service-auth checks for up to 24 hours. A service should refresh its cached identity when a signature fails to verify, not only when the cache expires.
- The old PDS may be able to help with PLC identity recovery during a fixed 72-hour window, but only if the old account has not been fully deleted by then, so a `deleteAfter` shorter than 72 hours gives that up.

When the old PDS is offline or uncooperative (an "adversarial migration"), the cooperative steps are not available. The user needs control of the identity already: update the DID document to carry a self-controlled signing key, create the service auth token offline (`goat account service-auth-offline`), create the account, and import the repo from a relay mirror or a backup. Without a copy of the repo, the account still works under the same identity, minus its old content.

## Recovery with rotation keys

A `did:plc` identity has two kinds of keys:

- The signing key signs repo data. The PDS holds it.
- Rotation keys authorize changes to the DID document, including replacing the signing key and the PDS. They are in priority order: an earlier key can override changes made by a later one. By default the PDS holds the only rotation key.

A user who adds their own rotation key ahead of the PDS's key can repoint the identity at a new PDS without the old host's help. This is optional. Without it, recovery depends on the PDS operator, or on working with the PLC directory inside the 72-hour recovery window. The docs mention that window without specifying it; the DID PLC specification (https://web.plc.directory) has the rules.

Registering a key with `goat`, as the docs show it:

```bash
goat key generate                                  # prints the secret key and the public did:key
goat account login -u YOUR_HANDLE -p YOUR_PASSWORD # full account password, not an app password
goat account plc request-token                     # the token arrives by email
goat account plc add-rotation-key --first --token YOUR_TOKEN did:key:YOUR_PUBLIC_KEY
goat account plc current                           # the key should be listed
```

- `--first` puts the key at the top of the list, above the PDS's key. Without top priority, the PDS's key could override it.
- Losing the secret key loses this recovery path; leaking it lets someone else take the identity. Several rotation keys in separate places give redundancy.
- `goat` stores the password and session tokens in cleartext in the home directory. Run `goat account logout` afterwards.
- Check the result from outside at `https://plc.directory/<did>/log/audit`.

Recovering with the key: prepare a new PDS, use the rotation key to point the DID document at it and add a temporary signing key, create the account there with a service auth token, import the data, then update credentials and activate. This is the adversarial migration above.

Recovery restores the identity, not the data, so keep backups:

```bash
goat repo export $ACCOUNT_DID        # repo as a CAR file
goat blob export $ACCOUNT_DID        # blobs
goat bsky prefs export > prefs.json  # private Bluesky preferences
```

## Account management

- An app should offer its own "log in or sign up" flow. It may run a PDS as the default home for new accounts, but it does not have to: an account on any PDS can log in to any atproto app, because the app resolves the identity to find the PDS and starts the auth flow there (see `oauth.md`).
- The reference PDS serves an account page at `https://<pds-host>/account`. There the user can list logged-in devices and log them out, list apps with access and revoke them, change the password, and change the email address.
- `goat account` does much of this from the command line, including against PDSes without that page: log in and out, show hosting status for any account (`goat account status`), activate and deactivate, change the handle, create service auth tokens, create an account, migrate, and manage the PLC identity (`goat account plc`). Install with `brew install goat` or `go install github.com/bluesky-social/goat@latest`, and run `goat account --help` for the current commands.
- Besides hosting the repo, the PDS owns the account-level work: sign-up, deletion, email verification, password reset, takedown and suspension, and custody of the signing key and the PLC rotation key. Choosing a PDS is therefore also choosing who manages the identity.

## Sources

- https://atproto.com/specs/account
- https://atproto.com/guides/account-lifecycle
- https://atproto.com/guides/account-migration
- https://atproto.com/guides/account-recovery
- https://atproto.com/guides/account-management
- https://atproto.com/guides/the-at-stack (PDS and DID PLC sections)
- https://github.com/bluesky-social/goat (README)
