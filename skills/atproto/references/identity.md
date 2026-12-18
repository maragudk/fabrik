# Identity: DIDs, handles, AT URIs, NSIDs, TIDs, record keys

The identifier types of atproto, with their syntax and resolution rules. Read this when parsing, validating, storing, or resolving any of them, or when verifying who an account is. Account status, migration, and rotation keys are in `accounts.md`.

The model in one paragraph: the DID is the permanent, canonical account identifier; the handle is a mutable DNS name for humans. A handle resolves to a DID, the DID resolves to a DID document, and the DID document must claim the handle back. Store and compare DIDs; display handles.

For Go, indigo's `atproto/syntax` package parses these types and `atproto/identity` resolves handles and DIDs; see `indigo-go.md`.

## DIDs

atproto supports two "blessed" DID methods, and intends to keep the set small:

| Method | Notes |
|---|---|
| `did:plc:<id>` | Default for new accounts. Self-authenticating: a chain of signed operations back to a genesis operation, which any observer can verify. Supports key rotation, recovery, and migration. |
| `did:web:<hostname>` | Based on HTTPS and DNS. Tied to the domain: no mechanism to migrate or recover if control of the domain is lost. Use it only when confident of keeping the domain. |

`did:plc` operations are stored in a directory, currently a centralized service at `plc.directory`, which validates operations and serves both the operation log and the computed DID document. It cannot change an identity without a signed operation. The current document is at `https://plc.directory/<did>`, and the audit log at `https://plc.directory/<did>/log/audit`.

A `did:web` document is served by the domain itself at `https://<hostname>/.well-known/did.json`. Restrictions in atproto: hostname only, no paths. The handle TLD restrictions (below) apply. `localhost`, and port numbers (colon hex-encoded), are allowed only in development and testing.

### Syntax

Lexicon string format: `did`.

- ASCII letters, digits, and `._:%-`. Case-sensitive: reject wrong casing rather than normalizing (normalizing user-typed input is fine).
- Starts with lowercase `did:`, then a method of one or more lowercase letters, then `:`, then the identifier.
- Cannot end in `:` or `%`. `%` is for percent-encoding; implementations need not validate the encoding.
- No query (`?`) or fragment (`#`) in atproto.
- Hard limit of 2048 characters; keep DIDs under 64 as good practice.

Reference regex (does not check length): `/^did:[a-z]+:[a-zA-Z0-9._:%-]*[a-zA-Z0-9._-]$/`

Syntax validation accepts any method (`did:key:...`, `did:method:val`), so that data containing future methods still parses. Distinguish three cases: invalid syntax, valid syntax with unsupported method, and supported method whose resolution failed.

### The DID document

```json
{
  "id": "did:plc:ewvi7nxzyoun6zhxrhs64oiz",
  "alsoKnownAs": ["at://user.example.com"],
  "verificationMethod": [{
    "id": "did:plc:ewvi7nxzyoun6zhxrhs64oiz#atproto",
    "type": "Multikey",
    "controller": "did:plc:ewvi7nxzyoun6zhxrhs64oiz",
    "publicKeyMultibase": "zQ3shXjHeiBuRCKmM36cuYnm7YEMzhGnCmCyW92sRJ9pribSF"
  }],
  "service": [{
    "id": "#atproto_pds",
    "type": "AtprotoPersonalDataServer",
    "serviceEndpoint": "https://pds.example.com"
  }]
}
```

Parsing is the same for every DID method. First check that `id` equals the DID you resolved. Then extract:

| What | Where | If missing |
|---|---|---|
| Handle | First syntactically valid `at://<handle>` entry in `alsoKnownAs` (nothing after the hostname). Ignore later ones. | Account still works; show no handle or mark it invalid. |
| Signing key | First `verificationMethod` with `id` ending `#atproto`, `type` `Multikey`, `controller` equal to the DID; key in `publicKeyMultibase`. | Account is likely broken. |
| Spaces KEM key | `verificationMethod` with `id` ending `#atproto_kem`, same format. P-256 only. | Account cannot publish space data; everything else works. See `spaces.md`. |
| PDS | First `service` with `id` ending `#atproto_pds`, `type` `AtprotoPersonalDataServer`; `serviceEndpoint` is a URL with scheme, hostname, and optional port only. | Account is likely broken. |

- Accept `id` values in both relative (`#atproto_pds`) and fully qualified (`did:plc:...#atproto_pds`) form.
- The claimed handle is only a claim until verified in the other direction (see Handles).
- A valid PDS URL does not mean the PDS is up or hosting the account right now; during migration or downtime, do not treat the account as broken.
- The `#atproto` and `#atproto_kem` keys should differ, but do not reject a document where they are the same.
- Other features add their own entries: a labeler has an `#atproto_label` key and an `#atproto_labeler` service (see `moderation.md`), and app services use their own service entries.

### Keys

Two elliptic curves are supported, and implementations are expected to support both:

| Short name | Also called | Multicodec prefix bytes |
|---|---|---|
| `p256` | NIST P-256, secp256r1, prime256v1 | `[0x80, 0x24]` (`p256-pub`, code 0x1200) |
| `k256` | secp256k1 | `[0xE7, 0x01]` (`secp256k1-pub`, code 0xE7) |

Multikey encoding of a public key: take the compressed 33-byte point, prepend the prefix bytes, encode with base58btc, and prefix `z`. The prefix makes the curve unambiguous. A P-256 multikey starts `zDnae...`, a K-256 one `zQ3sh...`. Prepending `did:key:` gives a `did:key` identifier, the form used inside DID PLC (rotation keys, for example).

- Signatures over CBOR data (repo commits, labels) are 64-byte compact encoding and must be "low-S" on both curves; reject high-S signatures. This rule does not apply to JWT signatures (service auth, OAuth). Verify with the library's routine, never by comparing signature bytes.
- A legacy `verificationMethod` format may still appear in `did:web` documents: `id` is the bare `#atproto`, `type` is `EcdsaSecp256r1VerificationKey2019` or `EcdsaSecp256k1VerificationKey2019`, and `publicKeyMultibase` is the uncompressed point, base58btc with `z`, without a multicodec prefix. Deprecated; implementations may accept it but should not write it.
- There is no standard encoding for private keys (hex, multikey, and JWK are all in use).

## Handles

Lexicon string format: `handle`. A handle is a DNS hostname with a few extra restrictions:

- ASCII only, at most 253 characters. In practice keep to 244, because DNS resolution prepends `_atproto.`.
- At least two segments separated by `.`; no leading or trailing dot.
- Each segment is 1 to 63 characters of letters, digits, and hyphens, and cannot start or end with a hyphen.
- The last segment (TLD) cannot start with a digit, which also rules out IP addresses.
- Case-insensitive. Normalize to lowercase, and store, send, and display only the lowercase form.

Reference regex: `/^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/`

Disallowed TLDs pass syntax validation but must fail registration and resolution: `.alt`, `.arpa`, `.example`, `.internal`, `.invalid`, `.local`, `.localhost`, `.onion`. `.test` is allowed in development only.

Other points: the `@` prefix is a display convention, not part of a handle in records or APIs. IDN handles are stored in their encoded (punycode) ASCII form. Do not truncate handles to a local part (`@alice` for `alice.example.com`).

### Resolution

Two methods, and services should support both:

1. DNS TXT record on `_atproto.<handle>` with value `did=<did>`. Ignore TXT values without the `did=` prefix. If several valid records name different DIDs, fail. DNSSEC is not required.
   ```
   _atproto.user.example.com.  TXT  "did=did:plc:ewvi7nxzyoun6zhxrhs64oiz"
   ```
2. `GET https://<handle>/.well-known/atproto-did` returns a 2xx with the DID as the plain-text body. Strip surrounding whitespace; do not strictly check `Content-Type`; follow a reasonable number of redirects. HTTPS on port 443 is required outside local development.

Running both in parallel and taking the first success is fine. If they disagree, prefer DNS, or treat the result as ambiguous and retry later. Cache results and re-resolve periodically; DNS TTLs are probably too short to use as the cache lifetime. Clients usually do not resolve themselves, and call `com.atproto.identity.resolveHandle` on their PDS.

### Bidirectional verification

Do not trust a handle until the DID it resolves to has a DID document that claims the same handle. Without the check, anyone could point a domain they control at someone else's DID. The full sequence is handle -> DID (DNS or HTTPS) -> DID document -> the first valid handle in `alsoKnownAs` equals the handle. Starting from a DID, run it the other way: take the claimed handle from the document and resolve it back.

### Invalid handles

When the handle of a known DID no longer verifies, mark it invalid. APIs use the placeholder `handle.invalid` for "this DID has no bidirectionally valid handle"; it cannot be used in requests or searches. The account itself stays valid, because the DID is the identifier. Keep showing its content, without the handle or with a warning. A PDS may block repo writes for an account in this state.

## AT URIs

```text
AT-URI = "at://" AUTHORITY [ "/" COLLECTION [ "/" RKEY ] ]

at://did:plc:vwzwgnygau7ed7b7wt5ux7y2/app.bsky.feed.post/3k5nobkf2w72g
at://retr0.id/app.bsky.feed.post/3k5nobkf2w72g
```

Lexicon string format: `at-uri`. The authority is a DID or a handle, the collection an NSID, the rkey a record key. The general syntax also allows more path segments, a query, and a fragment, but Lexicons use only the restricted form above.

- Handle-authority URIs are not durable: the handle can change or be reused by another account. Store and reference the DID form; show the handle form if wanted, linking to the DID form.
- An AT URI is not content-addressed, so the record behind it can change or vanish. For a strong reference, pair the URI with the record's CID.
- The authority is an identity, not a network location. Resolve it to find the PDS.
- AT URIs are not RFC 3986 or WHATWG compliant, because DIDs put unencoded colons in the authority. Go's `net/url` does not parse them; use indigo's `atproto/syntax` (see `indigo-go.md`).
- Maximum length 8 kilobytes. No trailing slash (`at://foo.com/` is invalid), and no userinfo (`at://@handle` is invalid).
- Normalize for string equality: lowercase scheme and handle, lowercase NSID authority, no unnecessary percent-encoding (uppercase hex where needed), no duplicate slashes or dot segments. The record key is case-sensitive and left as is.
- Record-to-record references usually require a DID authority and the full collection and rkey path; the Lexicon says so.

Spaces add a second form under the same scheme, starting `at:space/` (no double slash): `at:space/{authority}/{spaceType}/{skey}/{author}/{collection}/{rkey}`. The AT URI spec does not cover it yet; see `spaces.md`.

## NSIDs

Lexicon string format: `nsid`. An NSID names a Lexicon schema: a domain authority in reversed order, then a name segment, as in `com.atproto.sync.getRecord` (authority `sync.atproto.com`, name `getRecord`).

- At least three segments, ASCII only, at most 317 characters in total.
- Authority: handle rules with the segment order reversed (at most 253 characters, first segment cannot start with a digit). Case-insensitive; normalize to lowercase.
- Name: 1 to 63 letters and digits, no hyphens, cannot start with a digit. Case-sensitive; do not lowercase it.
- Prefer authorities made of letters only (no digits or hyphens), which keeps generated code simple.
- Using `com.atproto.sync.*` requires control of `sync.atproto.com`, not only `atproto.com`.
- Group syntax: a trailing `*` at a segment boundary (`com.atproto.*`) matches every NSID under that authority, nested ones included. A bare `*` matches all.

Reference regex: `/^[a-zA-Z]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+(\.[a-zA-Z]([a-zA-Z0-9]{0,62})?)$/`

Naming conventions are in `lexicon-style.md`; how an NSID resolves to a published schema is in `lexicon.md`.

## TIDs

Lexicon string format: `tid`. A TID is a 64-bit integer rendered as 13 characters, used for record keys and for repository commit `rev` values. Example: `3jzfcijpj2z2a`.

- Layout, big-endian: top bit 0, then 53 bits of microseconds since the UNIX epoch (53 so that JavaScript numbers can hold it), then a 10-bit random clock identifier.
- Encoded as base32-sortable with alphabet `234567abcdefghijklmnopqrstuvwxyz`, no padding, always 13 characters. String order equals numeric order.
- The first character is one of `234567abcdefghij`, because the top bit is 0. Hyphens (a legacy form) are rejected.
- A generator must produce a strictly increasing stream that never repeats, even within one microsecond or when the clock steps back. With a millisecond clock, multiply by 1000.

Reference regex: `/^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/`

TIDs are not globally unique, and their timestamps are not trustworthy: the account chooses its record keys and can reuse or invent any value.

## Record keys

Lexicon string format: `record-key`. A record key (rkey) names a record within one collection of one repository. `(did, collection, rkey)` is unique; `(did, rkey)` is not, and the same rkey in two collections of a repo usually marks related records (a "sidecar"). Each record Lexicon declares its key type:

| Type | Use |
|---|---|
| `tid` | The common case. A TID, usually from the clock at creation. |
| `nsid` | The key must be a valid NSID. |
| `literal:<value>` | One record per collection at a fixed key. Usually `literal:self`. |
| `any` | Any valid record key. Use it to put meaning in the key (a domain name, a number), which gives de-duplication and lookup by known URI. |

Syntax for every type:

- Letters, digits, and `.-_:~`. Case-sensitive.
- 1 to 512 characters. `.` and `..` are not allowed.
- Recommended: lowercase, and under 80 characters.

Valid: `3jui7kd54zh2y`, `self`, `example.com`, `pre:fix`, `~1.2-3_`. Invalid: `alpha/beta`, `#extra`, `@handle`, `any+space`, `dHJ1ZQ==`.

Treat record keys as opaque, user-controlled strings. Do not decode TID keys into integers for use as database keys; that breaks on any other key type. Today's DIDs happen to be valid record keys, but that is not guaranteed for future DID methods. Space keys (skeys) share these types and syntax; see `spaces.md`.

## Sources

- https://atproto.com/specs/did
- https://atproto.com/specs/handle
- https://atproto.com/specs/at-uri-scheme
- https://atproto.com/specs/nsid
- https://atproto.com/specs/tid
- https://atproto.com/specs/record-key
- https://atproto.com/specs/cryptography
- https://atproto.com/guides/identity
- https://atproto.com/guides/the-at-stack (DID PLC section)
- https://atproto.com/guides/glossary
- https://atproto.com/guides/spaces-data (the `at:space/` URI shape)
