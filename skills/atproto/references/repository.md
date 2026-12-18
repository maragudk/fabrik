# Repositories and the data model

How atproto data is encoded (DRISL-CBOR and JSON), how a repository is built (signed commit, Merkle Search Tree, records), how it is exported as a CAR file, how commits are signed, and what to check before trusting any of it. Read this when parsing or producing records outside an SDK, importing or verifying a repo, or deciding limits for a parser or indexer. Firehose events and diffs on the wire are in `sync.md`.

## Two encodings, one data model

- **DRISL-CBOR** is the canonical form: used whenever data is signed, hashed, linked by CID, or stored. DRISL is the spec's current name for the normalized CBOR subset -- the successor to DAG-CBOR, defined by DASL (itself a subset of IPLD). The CID codec code is unchanged (`0x71`), and some guides still say "dag-cbor". Any CBOR library can read it; writing or strictly verifying it needs a library or configuration that applies the normalization rules.
- **JSON** is for HTTP APIs. It follows atproto's own conventions, not DAG-JSON, and is not byte-deterministic: key order is not normalized. Never hash or sign the JSON form; convert to DRISL-CBOR first.

A piece of data is a *node*; its CBOR encoding is a *block*; a hash reference to a block (or a blob) is a *link*, encoded as a CID. A link carries no location, so where to fetch it comes from context, but fetched bytes can be checked against the hash. That is why copies from an untrusted mirror can be trusted once verified.

| Lexicon type | JSON | CBOR | Note |
|---|---|---|---|
| (null) | `null` | special value (major 7) | |
| `boolean` | boolean | special value (major 7) | |
| `integer` | number | integer (majors 0, 1) | signed 64-bit; keep within 53 bits |
| `string` | string | UTF-8 string (major 3) | |
| `bytes` | `{"$bytes": "..."}` | byte string (major 2) | |
| `cid-link` | `{"$link": "..."}` | CID (tag 42) | |
| `array` | array | array (major 4) | |
| `object` | object | map (major 5) | keys are always strings |
| `blob` | object with `"$type": "blob"` | map with `$type: blob` | |
| (float) | -- | -- | not allowed |

Rules that follow from the model:

- **No floats.** Decoding a float to a machine type and re-encoding it does not always give the same bytes, which breaks content addressing. Use integers, or encode the value as a string (or bytes) when an integer will not do.
- **Integers** are 64-bit in the model, but keep them within 53 bits (`±9007199254740991`) so JavaScript consumers do not lose precision.
- **`null`, missing, and false-y are three different things.** A field set to `null` is not the same as an absent field, and neither equals `false`, `0`, an empty list, or an empty object.
- **Field names starting with `$` are reserved** for the data model and protocol, in JSON and CBOR alike. Ignore unknown `$` fields (so the protocol can evolve) and never define your own.
- **`$type`** on an object names its Lexicon schema. Data can be decoded and re-encoded without the schema, but not fully validated.

### JSON forms

```json
{
  "aLink":  { "$link": "bafyreidfayvfuwqa7qlnopdjiqrxzs6blmoeu4rujcjtnci5beludirz2a" },
  "someBytes": { "$bytes": "nFERjvLLiw9qm45JrqH9QTzyC2Lu1Xb4ne6+sBrCzI0" }
}
```

- `$link`: an object with that single key and the string-encoded CID.
- `$bytes`: an object with that single key and base64 per RFC 4648 section 4 -- plain base64, not the URL-safe alphabet, with `=` padding optional, so accept both when decoding.

### Blob references

A blob reference is a fixed shape that can be found in any record without knowing its Lexicon:

```json
{ "$type": "blob", "ref": { "$link": "bafkrei..." }, "mimeType": "image/jpeg", "size": 12345 }
```

- `$type` is the literal `blob` (not an NSID). `ref` is a link with the `raw` codec, not DRISL. `mimeType` must be non-empty (`application/octet-stream` when unknown). `size` is bytes, non-negative.
- A deprecated legacy form, `{"cid": "<CID as string>", "mimeType": "..."}` with no `$type`, still exists in old records. Do not fail on it, never write it. The spec suggests holding it internally as a normal blob with a negative `size` so that re-serialization can restore the legacy shape and never emits a negative size in the new shape.

Upload, lifecycle, and serving are in `blobs.md`.

### CIDs

Only one "blessed" CID shape is allowed, so that implementations interoperate:

- CID version 1 (`0x01`).
- Codec DRISL (`0x71`, also known as `dag-cbor`) for data nodes; `raw` (`0x55`) for blobs.
- Hash `sha-256` (`0x12`), 256 bits.
- String form is base32 with the `b` prefix. Inside CBOR, a `cid-link` is the binary CID prefixed with `0x00` under tag 42.

SHA-256 is a fixed requirement for repository structure (commits, MST nodes). For blobs the set of blessed hashes is expected to grow over time.

A CID can appear in a record three ways: a `cid-link` field (`$link` in JSON), a plain string with Lexicon format `cid`, or a string with format `uri` using the `ipld://` scheme. Only the first is a link in the data-model sense.

## Repository structure

A repository is a key/value map from path to record, for one account, holding all of its public records. Blobs are referenced by CID but not stored in the repo. The map is stored in a Merkle Search Tree (MST), and each published version of the tree is a signed commit. The current format is version `3`. Repos are meant to hold up to single-digit millions of records.

```
Commit (signed)  ->  MST nodes  ->  Records
```

**Paths** are `<collection>/<record-key>`: a normalized NSID, a slash, a record key. No leading slash, exactly two segments, non-empty, characters from `A-Za-z0-9/.-_:~`, and neither segment may be `.` or `..`. Records of one collection sort together, so a collection is a key range scan. TID record keys were chosen so that a collection sorts chronologically and new records append, which is cheaper than random insertion -- but a client can write any valid key, so do not rely on key order for time. Syntax for NSIDs, record keys, and TIDs is in `identity.md`.

### Commit object

| Field | Type | Notes |
|---|---|---|
| `did` | string | Account DID, strictly normalized |
| `version` | integer | Fixed `3` |
| `data` | CID link | Root MST node |
| `rev` | string (TID) | Revision, a logical clock; must increase with every commit |
| `prev` | CID link, nullable | Previous commit. The field must be present in the CBOR, and is virtually always `null` |
| `sig` | bytes | Signature, raw bytes |

- `prev` is a leftover from version 2 and largely unused: do not expect a chain of commits behind it, and do not omit the field (it was once specified as optional, which caused interop failures, so "nullable but required" is now the rule).
- `rev` must increase even across a migration to another host or a long idle period. Hosts should use the current time as a TID and still check that it is greater than the last one. Consumers should ignore commits whose `rev` lies in the future beyond a small drift allowance.
- The commit's own CID is the hash of the *signed* commit, with the DRISL codec.
- Every mutation produces a new commit. Deleting a record leaves no tombstone in the repo.

### MST

The MST maps keys (the path as UTF-8 bytes) to record CIDs. Its shape depends only on the current contents, never on the order of past writes, so anyone holding the same `(key, CID)` pairs computes the same root CID.

Depth of a key: SHA-256 the key, count the leading zero bits, divide by two rounding down. Counting in 2-bit chunks gives a fanout of 4. The top node holds the keys with the highest depth; links between keys point to subtrees one level down that cover the key range in between. Test values from the spec: `2653ae71` is depth 0, `blue` is depth 1, `app.bsky.feed.post/454397e440ec` is depth 4, `app.bsky.feed.post/9adeb165882c` is depth 8.

Node schema:

| Field | Type | Meaning |
|---|---|---|
| `l` | CID link, nullable | Subtree with keys sorting before every key in this node |
| `e` | array | Entries, in key order |
| `e[].p` | integer | Bytes shared with the previous entry's key in this node (`0` for the first entry) |
| `e[].k` | bytes | The rest of the key |
| `e[].v` | CID link | The record |
| `e[].t` | CID link, nullable | Subtree with keys between this entry and the next |

- Prefix compression is mandatory and stays within a node; a different compression would change the node's bytes and so its CID.
- An empty repo is one node with an empty `e`. Otherwise, prune empty nodes from the top and bottom of the tree but keep empty intermediate nodes, so that a link never skips a level.
- When parsing, verify the depth and sort order of every key. This is the check that an MST is the canonical one for its contents.
- Links from commits to the MST and between MST nodes must use the blessed CID format, or the structure is invalid. Links from the MST to records get more tolerance: keep exactly the CID you were given, and use the blessed format for any you create.

## CAR export

A repo exports as a CAR v1 file (`.car`, `application/vnd.ipld.car`): a small header with a `roots` array, then a series of blocks. `com.atproto.sync.getRepo` on the account's PDS returns one without authentication (see `sync.md`).

- `roots[0]` is the commit. Further roots may be present and have no defined meaning yet.
- A full export contains the commit, every MST node, and every record. It does not contain blobs.
- Block order is not guaranteed. The spec describes a "streamable" order (commit first, then MST nodes in pre-order with their records interleaved) that would allow single-pass parsing, but marks it work in progress and, as of February 2026, not deployed in popular implementations. Parsers must accept any order.
- Expect duplicate blocks, unrelated extra blocks, and dangling links (to blobs, or to records in other repos). Ignore what the commit does not reach.

A repo is untrusted input: the account controls its contents and the PDS controls the encoding. Before trusting an export:

1. Check the commit signature against the signing key in the account's current DID document (below).
2. Walk from `data` and confirm the structure is complete: every MST node and record reachable from the commit is present, and each block hashes to the CID that links to it.
3. Verify MST key depth and ordering, and the CID formats of structural links.
4. Bound the work: cap the number of entries per MST node at a statistically unlikely maximum (and perhaps tree depth), because an account can mine record keys to build a degenerate tree. Apply the parser limits below.
5. Do not copy CAR blocks straight into shared block storage. Unreferenced blocks waste space, and a record one account deleted can reappear through an unrelated account's CAR.

**Diffs.** The blocks that changed since an earlier revision can also be packed as a CAR ("CAR slice"), rooted at the new commit. This is what a firehose `#commit` event carries. A consumer validates the event's operation list by applying it in reverse to the partial tree and comparing the resulting root with the previous commit's `data` ("operation inversion"), so the slice includes whatever extra MST nodes that requires. See `sync.md`.

## Signing

Two curves, and implementations are expected to support both:

| Name | Also called | Notes |
|---|---|---|
| `p256` | NIST P-256, `secp256r1`, `prime256v1` | In WebCrypto; common in TPMs, secure enclaves, and HSMs |
| `k256` | `secp256k1` | Not in WebCrypto; the reference implementation's default for new keys |

To sign a commit: build the commit without `sig`, encode it as DRISL-CBOR, SHA-256 the bytes, sign the raw hash (not hex) with the account's atproto signing key, and store the 64-byte compact signature in `sig`. The same pattern (DRISL, SHA-256, sign) is used for other signed objects such as labels.

- **Low-S is required** on both curves for signatures over CBOR data. ECDSA signatures are malleable -- a valid signature can be transformed into a second valid one without the key -- so verifiers must reject high-S signatures on commits and labels. This rule does not apply to JWT signatures (service auth, OAuth).
- Verify with the crypto library's verify routine; never compare signature bytes.
- Neither the commit nor the signature names the key or curve. Fetch the key from the DID document. Old commits may not verify after a key rotation, but the latest commit must always verify against the current document, so a host creates a new commit whenever the signing key rotates (`data` may stay the same).

Public key encoding (multikey, `did:key`) is in `identity.md`. Spaces authenticate data with a MAC whose key is derived (HPKE) from a separate `p256`-only key in the DID document, not from the signing key; see `spaces.md`.

## Validation and limits

How to react to bad data when consuming repos or the firehose:

- A record that fails validation: ignore that record, keep processing the rest of the repo.
- A broken commit or MST: mark the repo invalid, but keep what you already indexed. Mark it valid again when the next valid commit arrives.

Client apps and bots can generally assume data from the Bluesky API is valid, and the PDS double-checks the records they write (only against Lexicons it knows, by default; see `lexicon.md`). Firehose consumers, such as feed generators, app views, and moderation services, need to validate for themselves.

Recommended limits. These are guidelines from the data validation guide, not part of the spec; data that pushes past them risks interop problems.

| Limit | Value |
|---|---|
| Record size, CBOR | 1 MiB (1,048,576 bytes) maximum; aim for a few dozen KB and use a blob beyond that |
| Record size, JSON | 2 MiB (2,097,152 bytes) |
| General CBOR parsing (firehose frames) | on the order of 4 to 5 MB |
| String or `bytes` length | bounded by the record size; some early implementations capped strings at 8,192 bytes |
| CID, binary | 100 bytes |
| Container nesting | 32 levels |
| Container elements | 131,072 |
| Object key length | 8,192 bytes |
| Integers | `-9007199254740991` to `9007199254740991` |

The `subscribeRepos` Lexicon caps a `#commit` event's blocks at 2,000,000 bytes (as of August 2025), so one commit can create or update only a single record of the maximum size.

Checks that need no schema:

- `string`: valid UTF-8; no Unicode normalization is expected. Empty is allowed.
- `bytes`: may be empty.
- `cid-link`: CIDv1, codec `dag-cbor` (`0x71`) or `raw` (`0x55`); SHA-256 is encouraged but not strictly required here.
- `array`: elements may be of mixed types (unions allow it).
- `object`: keys are non-empty strings; `$` keys are reserved.
- `blob`: `ref` is a `cid-link` with the `raw` codec, `size` is not negative, `mimeType` is not empty. Read the legacy form, never write it.
- A structure that misuses a reserved form (for example `$bytes` holding a boolean) is invalid under the data model whatever the Lexicon says.

Use a CBOR library that guards against huge allocations and deep nesting, or set the limits yourself.

## In Go

indigo has these as `atproto/atdata` (data model, with the limits above as constants), `atproto/repo` and `atproto/repo/mst` (commits, MST, loading a repo from a CAR), and `atproto/atcrypto` (keys and signatures). See `indigo-go.md`.

## Sources

- https://atproto.com/specs/data-model
- https://atproto.com/specs/repository
- https://atproto.com/specs/cryptography
- https://atproto.com/specs/sync (revisions, `getRepo`)
- https://atproto.com/guides/data-repos
- https://atproto.com/guides/data-validation
