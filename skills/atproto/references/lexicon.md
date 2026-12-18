# Lexicon

Lexicon is atproto's schema language: JSON files, each named by an NSID, that define record types, XRPC endpoints, event stream messages, OAuth permission sets, and space types. Read this when writing or reviewing a Lexicon, validating data against one, or installing, generating code from, linting, or publishing Lexicons. Naming and design conventions are in `lexicon-style.md`.

## File layout

```json
{
  "lexicon": 1,
  "id": "com.example.status",
  "defs": {
    "main": {
      "type": "record",
      "description": "The account's current status.",
      "key": "literal:self",
      "record": {
        "type": "object",
        "required": ["text", "createdAt"],
        "properties": {
          "text": { "type": "string", "maxLength": 640, "maxGraphemes": 64 },
          "createdAt": { "type": "string", "format": "datetime" }
        }
      }
    }
  }
}
```

- `lexicon` (required) is the language version, fixed at `1`. `id` (required) is the NSID. `description` is optional. `defs` (required) maps names to definitions and must not be empty.
- A file holds at most one primary-type definition, and it should be named `main`. `main` may also be a non-primary type (for example `com.atproto.repo.strongRef` is an object).
- `params`, `permission`, `ref`, `union`, and `unknown` cannot be named definitions; they only appear inline. `token` is the reverse: it can only be a named definition.
- Reference a definition as `com.example.defs#someView`, or `#someView` from the same file. A bare NSID means `main`.
- Definitions shared by several Lexicons in a group go in a `*.defs` Lexicon (`com.atproto.server.defs`), which normally has no `main`.
- On disk, the tools mirror the NSID as a path: `lexicons/com/example/status.json`.

NSID syntax in brief: reversed domain authority (lowercase, at least two segments) plus a camelCase name segment of ASCII letters and digits, not starting with a digit, no hyphens, case-sensitive; at least three segments and at most 317 characters. Full rules are in `identity.md`.

## Primary types

Every definition has `type` and an optional `description`.

| `type` | Describes | Type-specific fields |
|---|---|---|
| `record` | A record stored in a repository | `key` (required), `record` (required, an `object` schema) |
| `query` | XRPC HTTP GET | `parameters`, `output`, `errors` (all optional) |
| `procedure` | XRPC HTTP POST | as `query`, plus `input` |
| `subscription` | Event stream over WebSocket | `message` (required), `parameters`, `errors` |
| `permission-set` | A bundle of auth permissions, requested as one OAuth scope | `permissions` (required), `title`, `title:lang`, `detail`, `detail:lang` |
| `space` | A space type (non-public data) | `key` (required), `collections` (required), `title`, `title:lang` |

- `key` is the record key type: `tid` (the common case), `nsid`, `literal:<value>` (one record per collection, usually `literal:self`), or `any` (encode meaning in the key, such as a domain name, for de-duplication and known-URI lookup). Keys are user-controlled, so never trust a TID key as a creation time. Key syntax is in `identity.md`.
- `parameters` is a `params` schema (the query string). `input` and `output` each have a required `encoding` (a MIME type; `application/json` for JSON) and an optional `schema`, which must be an `object`, a `ref`, or a `union` of refs.
- `errors` is an array of `{ "name", "description" }`; `name` is a short code with no whitespace.
- A subscription's `message.schema` is required and must be a `union` of refs, never an `object`.

### Permission sets

```json
{
  "lexicon": 1,
  "id": "com.example.authBasicFeatures",
  "defs": {
    "main": {
      "type": "permission-set",
      "title": "Basic App Functionality",
      "title:lang": { "ja": "基本的なアプリ機能" },
      "detail": "Creation of posts and interactions",
      "permissions": [
        { "type": "permission", "resource": "repo", "collection": ["com.example.post"] },
        { "type": "permission", "resource": "repo", "collection": ["com.example.like"], "action": ["delete"] },
        { "type": "permission", "resource": "rpc", "inheritAud": true, "lxm": ["com.example.getFeed"] },
        { "type": "permission", "resource": "rpc", "aud": "*", "lxm": ["com.example.getFeedSkeleton"] }
      ]
    }
  }
}
```

`title` (a few words) and `detail` (a paragraph at most) are shown to the user on the consent screen; the `:lang` variants map language codes to translations. Each `permission` has a required `resource` and resource-specific fields:

| `resource` | Fields |
|---|---|
| `repo` | `collection` (required, non-empty array of NSIDs, no `*`); `action` (optional subset of `create`, `update`, `delete`) |
| `rpc` | `lxm` (required, non-empty array of endpoint NSIDs, no `*`); `aud` (must be `*` here, since a set cannot name a fixed service DID); `inheritAud` (boolean; when true, omit `aud` and the audience comes from the `include:` scope) |

The Lexicon spec lists only `repo` and `rpc`, and says `blob`, `account`, and `identity` are not supported in sets and are ignored. The permission spec also defines a `space` resource that may appear in sets. A service doing access control ignores any permission with an unknown resource or field entirely, because an unknown field might have narrowed the grant. A set may only name resources in its own NSID group or below. What the permissions grant, and how sets are requested and cached, is in `permissions.md`.

### Space types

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

`key` gives the space key syntax, with the same types as a record `key`. `collections` lists the record types expected in spaces of this type (NSIDs, no `*`); other record types can be written but may need extra permissions. Semantics are in `spaces.md`.

## Field types

| `type` | Fields | Notes |
|---|---|---|
| `boolean` | `default`, `const` | |
| `integer` | `minimum`, `maximum`, `enum`, `default`, `const` | Signed. Keep within 53 bits so JavaScript does not lose precision. |
| `string` | `format`, `minLength`, `maxLength`, `minGraphemes`, `maxGraphemes`, `knownValues`, `enum`, `default`, `const` | Lengths count UTF-8 bytes; graphemes count visual characters. `knownValues` is an open suggestion list, `enum` is closed. `const` and `default` are mutually exclusive. |
| `bytes` | `minLength`, `maxLength` | JSON form is `{"$bytes": "<base64>"}`. |
| `cid-link` | none | |
| `blob` | `accept`, `maxSize` | `accept` takes MIME types, `image/*`, or `*/*`; no partial globs, no bare `*`. |
| `array` | `items` (required), `minLength`, `maxLength` | Lengths count elements. With a union as `items`, elements differ in type. |
| `object` | `properties` (required), `required`, `nullable` | Omitted, `null`, and falsy are three different things. `null` is valid only for fields listed in `nullable`. |
| `params` | `properties`, `required` | Only for `parameters`. Properties are `boolean`, `integer`, `string`, or arrays of those. No `nullable`. |
| `token` | none | A named symbol with no data form. Use its full reference (`com.example.defs#tokenOne`) as a string in `knownValues` or `enum`. Not a valid target for `ref` or `union`. |
| `ref` | `ref` (required) | Points at a named definition, not at a `token`, `ref`, or `union`. |
| `union` | `refs` (required), `closed` | Variants must be `object` or `record` definitions. Open by default. |
| `unknown` | none | Any object, though not one shaped like a blob or CID link. `$type` is optional. Contents must still be valid data model (no floats). The spec recommends against `unknown` fields in records for now. |

Unions: data matches exactly one variant and carries its `$type`. An open union may gain variants later, so readers must tolerate a `$type` they do not know. A closed union can never change. An open union with empty `refs` is legal and acts like `unknown` with a mandatory `$type`; an empty closed union is invalid.

## String formats

`at-identifier` (handle or DID), `at-uri`, `cid`, `datetime`, `did`, `handle`, `nsid`, `tid`, `record-key`, `uri` (any RFC 3986 URI, at most 8 KB), and `language` (a well-formed BCP 47 tag such as `ja` or `pt-BR`).

Identifier formats are validated by syntax only. A `did` field with an unsupported DID method passes Lexicon validation; rejecting it is an application error, not a schema error.

`datetime` is the intersection of RFC 3339, ISO 8601, and WHATWG HTML:

- Capital `T` separator. Timezone required: `Z` strongly preferred (capital only), `+01:00` style accepted, `-00:00` rejected.
- Whole seconds required, any number of fractional digits allowed. Best practice is at least milliseconds, zero-padded to the generated precision: `1985-04-12T23:20:50.120Z`.
- Invalid: `1985-04-12`, `1985-04-12T23:20Z`, `1985-04-12 23:20:50.123Z`, `1985-04-12T23:20:50.123` (no zone), `1985-04-12T23:20:50.123+0000`, and anything before year zero.
- Parsing a datetime into a native time type and re-serializing can change the string (precision, trailing zeros), which changes the record's CID. Keep it as a string when the record must round-trip.

## When data carries `$type`

- A record object always does, even though the collection usually implies it, because records travel outside repositories.
- A union variant always does, except at the top level of a subscription message, where the event stream frame header names the type.
- A blob always does (`$type: blob`).
- An object reached through a plain `ref` should not, since the type is unambiguous.
- A `main` definition is written as the bare NSID: `com.example.record`, never `com.example.record#main`.

## Validation

When a PDS creates or updates a record, the caller picks one of three modes with the optional `validate` flag on the write endpoints (see `xrpc.md`):

| `validate` | Behavior |
|---|---|
| `true` | The record must validate. If the PDS does not know the Lexicon and cannot resolve it, the write fails. |
| `false` | No Lexicon validation. Data model rules (for example well-formed blobs at any depth) still apply. |
| unset | Optimistic, the default: validate if the PDS knows the Lexicon, accept otherwise ("fail-open"). |

The response says whether validation happened. Because of the last two modes, anything reading from the network sees records its Lexicon would reject.

For consumers:

- Treat data that fails validation as wholly invalid. Drop that record; do not repair it or process part of it. Keep processing the account's other records.
- Ignore unexpected fields in otherwise valid data (a warning at most). The authority may have added them since your copy of the Lexicon.
- Decoding into a generated struct and re-encoding drops fields the struct does not know ("clobbering"). When you rewrite someone's record, keep the extra fields or pass the original object through.
- Third parties can add their own fields to records, but a later official field of the same name and a different type would invalidate that data.

## Evolution rules

Once published, all old data must stay valid under the new schema, and new data must stay valid under the old one. So:

- New fields must be optional.
- Required fields cannot be removed, and no field can be renamed or change type. Best practice is to keep unused fields too and mark them deprecated in the description.
- Length and size limits (`maxLength` and the like) cannot be added, removed, or changed. Set them before publishing.
- Closed unions and `enum` sets cannot change. Open unions may gain variants but not lose them.
- Anything else needs a new NSID.

A Lexicon counts as published once a third party has adopted it, with or without your blessing. Mark unstable work in the NSID itself (see `lexicon-style.md`). `goat lex breaking` checks local edits against the published version.

## Authority, publication, and resolution

Authority over a Lexicon comes from the NSID's domain authority, and so from DNS control of that domain. Publishing is not strictly required, but it gives consumers one canonical copy. Permission sets do need it: authorization servers resolve them over the network, and the auth request fails if they cannot and have no cached copy (see `permissions.md`).

A published Lexicon is an ordinary record in an atproto repository:

- Collection `com.atproto.lexicon.schema`, record key equal to the NSID.
- Fields: `$type`, `lexicon` (`1`), `id` (must match the record key), `defs`, and an optional `description`.

A DNS TXT record links the NSID's authority to the repository. Drop the name segment, reverse the rest, and prefix `_lexicon`:

```
edu.university.dept.lab.blogging.getBlogPost
_lexicon.blogging.lab.dept.university.edu  TXT  "did=did:plc:ewvi7nxzyoun6zhxrhs64oiz"
at://did:plc:ewvi7nxzyoun6zhxrhs64oiz/com.atproto.lexicon.schema/edu.university.dept.lab.blogging.getBlogPost
```

A resolver looks up that one TXT name, resolves the DID to its PDS, and fetches the record.

- Resolution is not hierarchical. Resolvers never walk up or down the DNS tree, so every NSID group needs its own TXT record: `app.toy.record` needs `_lexicon.toy.app`, and `app.toy.like.*` needs `_lexicon.like.toy.app`.
- All NSIDs that differ only in the name segment live in the same repository. One repository can serve many groups and domains.
- Schema record changes appear on the firehose; DNS changes do not, so resolvers should not cache the DNS answer for long.

## Tooling

These tools change often. The commands below worked in December 2026; check each tool's `--help` or README before relying on a flag.

### `goat lex` -- author, lint, diff, publish

`goat` is the Go CLI for atproto (`brew install goat`, or `go install github.com/bluesky-social/goat@latest`). Its `lex` subcommands work on `./lexicons/` in the current directory.

```shell
goat lex new record dev.project.thing    # writes lexicons/dev/project/thing.json from a template
goat lex pull com.atproto.repo.strongRef com.atproto.moderation.
goat lex lint         # syntax, best practices, style
goat lex status       # local files against the live network
goat lex diff         # what changed in updated schemas
goat lex breaking     # evolution rules against the published version
goat lex check-dns    # prints the TXT records still missing
goat lex publish
```

- A `pull` pattern ending in `.` or `.*` fetches a whole group, without recursing into sub-groups.
- `publish` creates schema records under the logged-in account. Log in with `goat account login` or set `GOAT_USERNAME` and `GOAT_PASSWORD`. The README warns that `goat` stores the app password and tokens in cleartext in the home directory (`goat account logout` wipes them).
- By default `publish` skips Lexicons whose DNS does not point at the current account and does not overwrite an existing schema record. Its `--update` and `--skip-dns-check` flags override that; the second can clobber someone's records.
- The `new` templates are full of placeholder fields, so trim them. List them with `goat lex new --list-templates`; goat 0.2.11 has none for `space` or `subscription`.
- In goat 0.2.11 the `permission-set` template writes `title:langs` and `detail:langs`. The spec's keys are `title:lang` and `detail:lang`, and `lint` does not catch the difference. Fix them by hand.
- Also useful: `goat lex resolve <nsid>` (add `--did` for just the publishing DID) and `goat lex validate <at-uri-or-file>`.

README: https://github.com/bluesky-social/goat

### `lex` -- install Lexicons and generate TypeScript

`@atproto/lex` is the TypeScript SDK, and its `lex` CLI is the only code generator the docs describe. `lex install` resolves Lexicons from the network into `lexicons/` and records their CIDs in a `lexicons.json` manifest (commit both). `lex build` writes TypeScript to `./src/lexicons`.

```shell
npx @atproto/lex install app.bsky.feed.post app.bsky.feed.like
npx @atproto/lex build
```

- Do not run a bare `lex` in a shell. macOS ships `/usr/bin/lex`, the Unix lexer generator, and it wins whenever `/usr/bin` comes before the npm bin directory on `PATH`, or when the package is a dev dependency (which the README recommends) and so not on `PATH` at all. The docs write bare `lex` after `npm install -g @atproto/lex`; the README says to use `npx @atproto/lex`, `pnpm exec lex`, or `ts-lex` (the package installs the same binary under both names) if `lex` conflicts. Bare `lex` is fine inside `package.json` scripts, which put the local bin first.
- `lex install` resolves through `_lexicon` DNS, so it finds only published Lexicons. For your own unpublished ones, the README describes a `resolvers` entry of type `directory` in `lexicons.json`.
- `lex build` does not overwrite existing output files unless given `--override` (or `--clear`), per its option list in the README.

README: https://github.com/bluesky-social/atproto/tree/main/packages/lex/lex

### `lexgen` -- generate Go

The docs do not cover Go code generation. indigo's `cmd/lexgen` does it, and indigo already ships generated packages for `com.atproto`, `app.bsky`, `chat.bsky`, and `tools.ozone` under `api/`, so you need `lexgen` only for other Lexicons. It takes a build config, a JSON array with one entry per NSID prefix, and the Lexicon files or directories to generate from:

```json
[
  { "package": "project", "prefix": "dev.project", "outdir": "internal/project", "import": "example.com/app/internal/project" },
  { "package": "atproto", "prefix": "com.atproto", "outdir": "unused", "import": "github.com/bluesky-social/indigo/api/atproto" }
]
```

```shell
go run github.com/bluesky-social/indigo/cmd/lexgen@main \
  --build-file lexgen.json --external-lexicons lexicons/com lexicons/dev
```

- Positional paths are generated; `--external-lexicons` paths are only read so references resolve. Every prefix your schemas reference needs a config entry (it supplies the Go import path), or `lexgen` panics.
- The output is plain structs with `json` and `cborgen` tags, registered by `$type`. CBOR marshaling methods come from a separate cbor-gen step, which indigo runs as `go run ./gen`.
- indigo's `HACKING.md` still shows `--prefix` and `--outdir` flags for type generation, but `cmd/lexgen/main.go` has no `--prefix` and refuses to run without `--build` or `--build-file` (`--package` and `--outdir` only matter with `--gen-server`); follow the `lexgen` target in indigo's `Makefile`. A newer generator package, `lex/lexgen`, is marked work in progress, so expect this to change.

Using the generated types, and validating data at runtime with indigo's `atproto/lexicon` package, is covered in `indigo-go.md`.

### `internal.*` NSIDs for private endpoints

For XRPC calls between your own services, name the methods under the `internal.` prefix, for example `internal.bsky.actor.getProfiles`. `.internal` is a reserved TLD that can never be registered, so such an NSID can never resolve or be published, which states plainly that it is not part of your public protocol surface. You keep all the XRPC machinery: code generation, validation, service auth, and `/xrpc/<nsid>` routing. The guide says the `@atproto/lex` code generator treats `*.internal.*` as its standard exclude pattern, which keeps these endpoints out of a published client SDK.

## Sources

- https://atproto.com/specs/lexicon
- https://atproto.com/specs/nsid
- https://atproto.com/specs/record-key
- https://atproto.com/specs/permission (permission sets)
- https://atproto.com/guides/lexicon
- https://atproto.com/guides/installing-lexicons
- https://atproto.com/guides/publishing-lexicons
- https://atproto.com/guides/data-validation
- https://github.com/bluesky-social/goat (README, and `goat lex --help`)
- https://github.com/bluesky-social/atproto/tree/main/packages/lex/lex (README)
- https://github.com/bluesky-social/indigo (`cmd/lexgen/main.go`, `Makefile`)
