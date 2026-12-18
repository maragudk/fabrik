# Moderation: labels and labelers

Moderation in atproto is built on labels: small signed annotations that a labeler service publishes about accounts and records, and that apps hydrate into responses and act on. Read this when an app shows or hides content based on labels, lets users report content, consumes a labeler's output, or runs a labeler. Labels are not moderation-only; the same primitive works for any annotation.

## The layers

Three systems stack:

1. **Takedowns** by infrastructure (PDS, relay, AppView), which filter content out of APIs. Every service still moderates what it hosts and serves. Account-level takedown status is in `accounts.md`.
2. **Labels** published by labelers, which are either built into an app or chosen by the user.
3. **User controls** such as mutes and blocks.

Labels live on the labeler service, not in any user's repository (self-labels, below, are the exception).

## The label object

This file describes label schema version 1.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `ver` | integer | yes | Schema version, always `1` |
| `src` | DID | yes | The labeler that issued the label |
| `uri` | URI | yes | The subject: an `at://` URI for a record, the bare `did:` for an account |
| `cid` | CID string | no | Pins the label to one version of the subject |
| `val` | string, 128 bytes max | yes | The label value |
| `neg` | boolean | no | `true` retracts an earlier label with the same `src`, `uri`, and `val`. Omit it when false |
| `cts` | datetime | yes | Created-at. Unverified, like any timestamp in a distributed system |
| `exp` | datetime | no | When the label stops being valid |
| `sig` | bytes | no | Signature. In JSON, a `$bytes` object |

- The Lexicon type `com.atproto.label.defs#label` makes `ver` and `sig` optional, because API responses to clients may drop signatures. When full labels move between services, both are required.
- For one `(src, uri, val)` there is one current label: the one with the latest `cts`.

### Negation and expiry

A labeler retracts a label by publishing the same `src`, `uri`, and `val` with `neg: true` and a later `cts`. A negation only withdraws the earlier label; `spam` negated does not assert "not spam". A receiver may store and rebroadcast negations and may keep expired labels, but should not hydrate a negated or expired label into API responses. If you index labels yourself, apply both rules at read time.

### Signatures

- The key is the `#atproto_label` verification method in the labeler's DID document. It may hold the same key as `#atproto`, but if `#atproto_label` is missing, do not fall back to another key: treat the signature as invalid and ignore the label.
- To sign or verify: build the label from the schema fields only, without `sig`, with `ver`, and without `$type` or any other extra field; encode as DRISL CBOR; SHA-256 it; sign or verify the raw hash bytes.
- Verify when a label is received from another service. There is no need to verify again at hydration. End clients usually do not verify.
- On an invalid signature, re-resolve the labeler's DID document and retry if the key changed, because the labeler may have rotated it. After a rotation, old labels in a stream's backfill may carry signatures that no longer verify; the spec accepts this and leaves the policy to the consumer.
- A labeler that rotates its key should store each label's signature together with a note of which key made it, pause signing while the DID document is updated, and re-sign old labels as they are queried, without changing `cts`.
- Label signatures have no domain separation, so a signed label could double as a valid object in another context. A labeler must make sure nothing unexpected is in the object it signs.

## Label values

A value is a token from a fixed vocabulary, like a hashtag. Its meaning and policy are published elsewhere, not encoded in the string.

**Syntax.** Lowercase ASCII letters and `-`, with no leading or trailing dash, at most 128 bytes, and preferably a couple dozen characters. The spec frames this as "strongly recommended"; the labels guide states it as a rule (`^[a-z-]+$`). Follow it. Do not pack structure into values (key/value pairs, scores, base64), and do not use other punctuation, URLs, whitespace, or non-ASCII. A leading `!` marks a system-level value that names a behavior instead of describing content; only global values may use it.

### Global values

| Value | Behavior |
|---|---|
| `!hide` | Generic warning that cannot be clicked through; filtered from listings. Not user-configurable |
| `!warn` | Generic warning that can be clicked through. Not user-configurable |
| `!no-unauthenticated` | Content is inaccessible to logged-out users, in apps that respect the label |
| `!takedown`, `!suspend` | Protocol-level values that a hydrating service redacts for labelers the request marked `redact` (see below) |
| `porn` | Warning on images; click-through only for adults who enabled adult content |
| `sexual` | Like `porn`, for less intense content |
| `graphic-media` | Like `porn`, for violence and gore |
| `nudity` | Warning on images; not adult-only, defaults to ignore |
| `bot` | The account is automated |

The first three and the content values come from the labels guide; `!takedown` and `!suspend` appear only in the spec's section on the `redact` flag.

### Custom values

Each labeler has its own namespace of values, defined in its declaration record (below). A custom definition may override a global value for that labeler, except the reserved `!` values. Behaviors such as "not configurable" and "logged-out users only" are not available to custom values.

| Attribute | Values | Meaning |
|---|---|---|
| `blurs` | `content`, `media`, `none` | What to cover |
| `severity` | `alert`, `inform`, `none` | What kind of notice to attach |
| `defaultSetting` | `hide`, `warn`, `ignore` | The user's setting when they first subscribe to the labeler |
| `adultOnly` | boolean | Marks adult content; decides whether the label is configurable when adult content is disabled |

`blurs` and `severity` combine into nine behaviors:

| `blurs` | `severity` | The app should |
|---|---|---|
| `content` | `alert` | Hide the content; show a "danger" warning if viewed |
| `content` | `inform` | Hide the content; show a "neutral" notice if viewed |
| `content` | `none` | Hide the content |
| `media` | `alert` | Hide images in the content; show a "danger" warning if viewed |
| `media` | `inform` | Hide images in the content; show a "neutral" notice if viewed |
| `media` | `none` | Hide images in the content |
| `none` | `alert` | Show a "danger" warning on the content |
| `none` | `inform` | Show a "neutral" notice on the content |
| `none` | `none` | No visual effect |

Examples from the guide: harassment is `content` + `alert`; a spider warning is `media` + `alert`; misinformation is `none` + `alert`; "verified user" is `none` + `inform`; a curational down-rank is `none` + `none`.

**User configuration.** A user sets each label of each labeler to hide, warn, or ignore. Hide and warn act alike, except that hide also filters the content out of feeds and listings. When the user has not enabled adult content, force adult labels (`adultOnly`) to hide with no override.

## Self-labels

A record can carry an array of label values that the author applies to their own content. Only global values work as self-labels (the guide names the adult-content values and `!no-unauthenticated`). No label object exists: the repository supplies the source (the account), the subject (the record, or in some Lexicons the whole account), the version (the record's CID), and the signature (the commit). There is no negation or expiry; the author edits or deletes the record.

## Labeler identity and declaration

A labeler is an identity with a DID, and that DID is the `src` of its labels. Its DID document holds:

- a verification method `#atproto_label`, the label signing key, and
- a service entry with id `#atproto_labeler` and type `AtprotoLabeler`, whose URL is scheme, host, and optional port, with no path.

Apps may also require a declaration record in the labeler's repository. It is application-level, not base protocol. The Bluesky Lexicon for it is `app.bsky.labeler.service`, at record key `self`:

```json
{
  "$type": "app.bsky.labeler.service",
  "policies": {
    "labelValues": ["porn", "spider"],
    "labelValueDefinitions": [
      {
        "identifier": "spider", "severity": "alert", "blurs": "media", "defaultSetting": "warn",
        "locales": [{"lang": "en", "name": "Spider Warning", "description": "Spider!!!"}]
      }
    ]
  },
  "subjectTypes": ["record"],
  "subjectCollections": ["app.bsky.feed.post", "app.bsky.actor.profile"],
  "reasonTypes": ["com.atproto.moderation.defs#reasonOther"],
  "createdAt": "2024-03-03T05:31:08.938Z"
}
```

| Field | Meaning |
|---|---|
| `policies.labelValues` | The values to expect from this labeler, global and custom |
| `policies.labelValueDefinitions` | Definitions of the custom values. `locales` holds display strings; the first entry is the fallback when the user's language is missing |
| `subjectTypes` | Which report subjects it reviews: `record`, `account` |
| `subjectCollections` | NSIDs of record types it reviews. Absent means any |
| `reasonTypes` | Report reason codes it accepts, as Lexicon references. Absent means all, including reasons added later |

The known values of `com.atproto.moderation.defs#reasonType` have grown. A declaration record written before that may list a stale set, and the labeler can then receive reports with reasons it does not recognize. Update the list, or remove the field.

Use a new account for a labeler, separate from your main one. Apps display labeler accounts differently from normal accounts.

## Distribution

| Endpoint | Use |
|---|---|
| `com.atproto.label.subscribeLabels` | WebSocket event stream of new labels, with the same `seq` cursor mechanism as the repository firehose (framing in `sync.md`). Backfill may reach `cursor=0`, the full history. A negated label is removed from the stream; its negation stays |
| `com.atproto.label.queryLabels` | Query by subject (`uriPatterns`) or page through all labels with a cursor |

A labeler is not required to make labels publicly enumerable. It may require authorization, or not implement these endpoints if it distributes labels another way. Ozone implements `queryLabels` without authentication. To find the host, resolve the labeler's DID and read the `#atproto_labeler` service entry:

```bash
curl "https://<labeler-host>/xrpc/com.atproto.label.queryLabels?uriPatterns=*&limit=1"
```

Calling `queryLabels` on each render is fine for a small app (skip entries with `neg`). An app with real traffic should consume `subscribeLabels` into a local table and hydrate from that.

## Asking a service for labels

Services such as AppViews hydrate labels into responses, under a `labels` key on the labeled object. Two headers control whose labels, and a PDS passes both through when proxying:

```
# request
atproto-accept-labelers: did:web:mod.example.com;redact, did:plc:abc123, did:plc:xyz789

# response
atproto-content-labelers: did:web:mod.example.com;redact, did:plc:abc123, did:plc:xyz789
```

- The value is a comma-separated list of labeler DIDs, each with optional `;` parameters (RFC 9651 syntax). The only parameter is the boolean `redact`, and only its presence counts; `redact=?0` is not supported.
- `redact` asks the service to remove content that this labeler marked `!takedown` or `!suspend` from the response entirely, with or without a tombstone, instead of only labeling it.
- Omitting the header lets the service substitute its default labelers. Sending it with an empty value means "apply no labels". These are different requests.
- The response header lists the labelers the service could actually query, not those that had labels for this response. A labeler that does not exist, lacks the DID document entries, or was taken down is left out without an error. Compare the two headers to notice a dropped labeler.
- Invalid header syntax is an error, not ignored. A service may also reject by policy, for example when a mandatory labeler is missing or too many are listed.

If you build the service side, the same rules are your contract: parse strictly, merge a repeated DID (once with `redact` and once without counts as `redact`), and echo your interpretation in the response header.

The TypeScript `@atproto/lex` client has labeler configuration built in. Nothing equivalent is documented for Go; set the header on the request (see `indigo-go.md` for the client).

## Interpreting the target

| Label is on | Effect |
|---|---|
| An account (`uri` is a DID) | Account-wide |
| A profile record | Only the profile record, such as the avatar. Never hides content, and never hides the account in listings |
| Content (a post, list, feed, or other record) | That content only |

## Reporting

A user reports to a labeler with the procedure `com.atproto.moderation.createReport`. The app sends it to the user's PDS with `atproto-proxy` naming the labeler, and the PDS forwards it with a service auth token (see `xrpc.md`):

```
POST /xrpc/com.atproto.moderation.createReport
atproto-proxy: did:web:labeler.example.com#atproto_labeler
Content-Type: application/json

{
  "reasonType": "com.atproto.moderation.defs#reasonOther",
  "reason": "optional free text",
  "subject": {"$type": "com.atproto.repo.strongRef", "uri": "at://did:plc:abc123/com.example.post/3kabc", "cid": "bafyrei..."}
}
```

- A record subject is a strong ref, so it needs the record's CID. Store the CID when you index records, or you cannot build a report later. For an account, the guide's example passes `subject: { did: "..." }`.
- With OAuth, the session needs an `rpc` scope bound to the labeler, or the PDS rejects the proxied call: `rpc:com.atproto.moderation.createReport?aud=<labeler-did>#atproto_labeler`. The permission spec also allows `aud=*`. Users with existing sessions must log in again to pick up a new scope (see `permissions.md`).
- Users may report to any labeler they use. The labeler's declaration record says which subjects and reasons it reviews.

## Tooling

Point at these; do not rebuild them. Setup detail belongs to their own docs and to `hosting.md`.

- **Ozone** (https://github.com/bluesky-social/ozone) is the reference labeler and a web interface for human review: a web UI, a backend, and a Postgres database. Its setup flow updates the labeler account's DID document (a PLC operation confirmed by email) and publishes the `app.bsky.labeler.service` record. Moderators work a report queue, apply actions such as acknowledge or label, and browse an event log. Install with `HOSTING.md` in the repo; operate with `docs/userguide.md`. The production guide says to run separate Ozone instances for PDS moderation and for an AppView, because a PDS-level instance can be granted access to private account data such as email.
- **Osprey** (https://github.com/bluesky-social/osprey-atproto, maintained by Roost) is for rules-based automation: an event-stream decision engine with an analysis UI, built on Kafka, where human-written rules evaluate events and emit labels, webhooks, and other outputs. It can call external classifiers, including LLMs, over HTTP. The rules language is documented at https://github.com/roostorg/osprey/blob/main/docs/rules.md.
- **Infrastructure actions.** The relay's admin web interface has forms for account-level and PDS-level actions. The PDS has moderation endpoints that are not exposed through XRPC; `goat` can call them (see `pds_admin.go` in the goat repository).

## Labels in Spaces

Everything above is about public data. In a Space, a label is a `com.atproto.label.record` record written into the same space as its subject. It is not individually signed (the space repository authenticates it), and it has no `src`, `sig`, `ver`, or `neg`. There is no standard yet for negating space labels or for labeling accounts in a space. A public labeler cannot see into a space unless it is admitted to it, and a labeler should not publish public labels about space records, because that leaks metadata. The label spec has not been updated for this yet; see `spaces.md`.

## Sources

- https://atproto.com/specs/label
- https://atproto.com/specs/xrpc (service proxying, labeler headers)
- https://atproto.com/specs/permission (the `rpc` scope)
- https://atproto.com/guides/moderation
- https://atproto.com/guides/labels
- https://atproto.com/guides/creating-a-labeler
- https://atproto.com/guides/subscriptions
- https://atproto.com/guides/using-ozone
- https://atproto.com/guides/labels-tutorial
- https://atproto.com/guides/moderating-spaces
- https://atproto.com/guides/going-to-production (moderation section)
- https://atproto.com/blog/blueskys-moderation-architecture (background)
- https://github.com/bluesky-social/ozone (`HOSTING.md`, `docs/userguide.md`)
