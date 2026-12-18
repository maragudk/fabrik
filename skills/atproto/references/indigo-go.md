# Go: the indigo SDK and Go tooling

How to do common atproto work in Go with `github.com/bluesky-social/indigo`, plus the Go clients for Jetstream and Tap and the `goat` CLI. Read this when writing or reviewing Go that touches atproto. Every snippet compiled and passed `go vet` against indigo `v0.0.0-20261218033857-1d18feb38224` (commit of 2026-12-17) and jetstream `v0.4.7`; snippets leave out package clauses and imports. The protocol rules behind the code live in the sibling files named in each section.

indigo's README says all its packages are "under active development" and "may break or be removed". When a snippet stops compiling, read the package doc comment and `examples_test.go` in the module cache before guessing.

## Contents

- [Package map](#package-map)
- [Syntax: parsing identifiers](#syntax-parsing-identifiers)
- [Identity: resolving handles and DIDs](#identity-resolving-handles-and-dids)
- [atclient: calling XRPC endpoints](#atclient-calling-xrpc-endpoints)
- [Reading and writing records](#reading-and-writing-records)
- [Records of your own Lexicon](#records-of-your-own-lexicon)
- [Blobs](#blobs)
- [OAuth](#oauth)
- [Consuming the network](#consuming-the-network)
- [lexgen](#lexgen)
- [Validating records at runtime](#validating-records-at-runtime)
- [Reading a repo export](#reading-a-repo-export)
- [Keys, signatures, and service auth](#keys-signatures-and-service-auth)
- [Labels and Spaces](#labels-and-spaces)
- [goat](#goat)
- [Conventions for Markus's projects](#conventions-for-markuss-projects)
- [When in doubt](#when-in-doubt)
- [Sources](#sources)

## Package map

Install with `go get github.com/bluesky-social/indigo`. The README's package table lists only `api/*` and `atproto/*` packages; prefer those. Older top-level packages (`xrpc`, `repo`, `mst`, `carstore`) remain for indigo's own services.

| Package | What it gives you |
|---|---|
| `atproto/syntax` | String types and parsers: `DID`, `Handle`, `AtIdentifier`, `NSID`, `ATURI`, `RecordKey`, `TID`, `Datetime`, `CID`, `Language`, plus space URIs |
| `atproto/identity` | `Directory`: handle and DID resolution with bidirectional verification, caching, SSRF-safe HTTP |
| `atproto/atclient` | `APIClient` for queries and procedures, password login, `APIError`, service proxying |
| `atproto/auth/oauth` | OAuth client: `ClientApp`, sessions, `ClientAuthStore`, PAR, PKCE, DPoP |
| `atproto/auth` | Inter-service JWTs (sign, validate, HTTP middleware), admin basic auth, permission scope parsing |
| `atproto/atcrypto` | P-256 and K-256 keys: generate, parse, sign, verify, `did:key`, multibase, JWK |
| `atproto/atdata` | Schema-less records as `map[string]any`, from JSON or CBOR, with data model checks |
| `atproto/lexicon` | Lexicon schema catalogs and runtime record validation |
| `atproto/repo`, `atproto/repo/mst` | Repo CAR loading, commits, MST, firehose commit verification |
| `atproto/labeling` | The label object: sign, verify, convert to and from the Lexicon type |
| `atproto/spaces/lthash` | The LtHash multiset hash used by Spaces |
| `api/atproto`, `api/bsky`, `api/chat`, `api/ozone` | lexgen output for `com.atproto.*`, `app.bsky.*`, `chat.bsky.*`, `tools.ozone.*`: types plus one function per endpoint |
| `api/agnostic` | Variants of the `com.atproto.repo.*` and `com.atproto.space.*` record endpoints that take and return untyped JSON |
| `events`, `events/schedulers/*` | Firehose WebSocket framing, callbacks, and worker schedulers |
| `lex/util` | `LexiconTypeDecoder`, `LexBlob`, the type registry, the `LexClient` interface |
| `util/ssrf` | HTTP transports that refuse private addresses |

## Syntax: parsing identifiers

Parse every identifier from outside with `syntax.Parse*`, not a regex or a cast. The types are string aliases, so results go straight into structs and columns. Rules are in `identity.md`.

| Function | Notes |
|---|---|
| `ParseDID`, `ParseHandle`, `ParseAtIdentifier` | `AtIdentifier` is a handle or a DID; `Handle.Normalize()` lowercases |
| `ParseNSID`, `ParseRecordKey`, `ParseTID` | `TID.Time()` gives the embedded timestamp |
| `ParseATURI`, `ParseRepoPath` | A repo path is the `collection/rkey` form used in firehose ops |
| `ParseDatetime`, `ParseDatetimeLenient`, `DatetimeNow` | Use `DatetimeNow().String()` for `createdAt` |
| `ParseSpaceURI`, `ParseAnyATURI` | `at:space/...` URIs, and the Lexicon `at-uri` format that accepts either kind |

Keep one `syntax.NewTIDClock(0)` per process and call `clock.Next()` to mint record keys; it never repeats a TID.

## Identity: resolving handles and DIDs

`identity.DefaultDirectory()` returns `NewDirectory(WithTryAuthoritativeDNS(true))`: a `BaseDirectory` wrapped in a `CacheDirectory` (250,000 entries, 24-hour TTL for hits) that coalesces concurrent lookups and uses SSRF-protected HTTP. Build one at startup and share it. The `Lookup*` methods always verify the handle in both directions. Protocol detail is in `identity.md`.

Parse the input with `syntax.ParseAtIdentifier`, then `ident, err := dir.Lookup(ctx, atid)` (or `LookupHandle`, `LookupDID`). The `*identity.Identity` gives `ident.DID`, `ident.Handle`, `ident.PDSEndpoint()` (empty if the DID document names no PDS), and `ident.PublicKey()` (the `#atproto` signing key, as an `atcrypto.PublicKey`).

Traps: looking up a handle that fails verification returns an error (`ErrHandleNotFound`, `ErrHandleMismatch`, and others), while looking up a DID succeeds with `Handle == syntax.HandleInvalid`, so show the DID rather than a stale handle. Call `dir.Purge(ctx, did.AtIdentifier())` on `#identity` events, or the cache keeps an old handle or key for up to a day. Set a User-Agent with `identity.NewDirectory(identity.WithUserAgent("myapp/1.0"), ...)`.

## atclient: calling XRPC endpoints

`atclient.APIClient` speaks queries (GET) and procedures (POST) to one host. It does not do WebSocket subscriptions. Every generated function in `api/*` takes it as its `lexutil.LexClient`, with positional arguments in the Lexicon's parameter order (alphabetical, so check the signature). Endpoint semantics are in `xrpc.md`.

For public data, no login is needed: `client := atclient.NewAPIClient("https://public.api.bsky.app")`, then `profile, err := appbsky.ActorGetProfile(ctx, client, "atproto.com")`. To act as a user:

```go
// login with an app password. The directory resolves the account's PDS.
func login(ctx context.Context, dir identity.Directory, username, appPassword string) (*atclient.APIClient, error) {
	atid, err := syntax.ParseAtIdentifier(username)
	if err != nil {
		return nil, fmt.Errorf("error parsing username: %w", err)
	}

	// The last two arguments are an optional 2FA token and an optional callback for refreshed tokens.
	client, err := atclient.LoginWithPassword(ctx, dir, atid, appPassword, "", nil)
	if err != nil {
		return nil, fmt.Errorf("error logging in: %w", err)
	}
	return client, nil // client.AccountDID is set, client.Host is the PDS
}
```

For an endpoint with no generated function, call it by NSID: `client.Get(ctx, "app.bsky.actor.getProfile", map[string]any{"actor": actor}, &res)` decodes into any struct of yours, and `client.Post(ctx, nsid, body, &out)` sends any JSON-marshalable body. Non-2xx responses come back as `*atclient.APIError` (`StatusCode`, `Name` for the XRPC error name, `Message`); match it with `errors.As`. To call an app view through the user's PDS, use `client.WithService("did:web:api.bsky.app#bsky_appview")`, which sets the `Atproto-Proxy` header on a copy of the client.

Traps: optional Lexicon fields are pointers, so the docs' `*profile.DisplayName` panics on an account without one. `client.AccountDID` is nil on an unauthenticated client. The docs' login snippet passes the handle as a string literal, which compiles only because it is an untyped constant; the parameter is a `syntax.AtIdentifier`, so parse runtime input first. Password sessions are for scripts and bots; apps use OAuth.

## Reading and writing records

The `api/atproto` functions wrap `com.atproto.repo.*`. Record values travel in a `lexutil.LexiconTypeDecoder`, which writes `$type` from the Go type on the way out and picks the Go type from `$type` on the way in. Endpoint behavior (swap fields, validation, read-after-write) is in `xrpc.md`.

```go
// createPost in the logged-in account's repo. The PDS picks a TID record key.
func createPost(ctx context.Context, client *atclient.APIClient, text string) (*comatproto.RepoCreateRecord_Output, error) {
	post := &appbsky.FeedPost{
		Text:      text,
		CreatedAt: syntax.DatetimeNow().String(),
	}

	res, err := comatproto.RepoCreateRecord(ctx, client, &comatproto.RepoCreateRecord_Input{
		Repo:       client.AccountDID.String(),
		Collection: "app.bsky.feed.post",
		Record:     &lexutil.LexiconTypeDecoder{Val: post}, // sets $type from the generated type
	})
	if err != nil {
		return nil, fmt.Errorf("error creating record: %w", err)
	}
	return res, nil // res.Uri and res.Cid identify the new record
}
```

`RepoListRecords(ctx, client, collection, cursor, limit, repo, reverse)` pages through a collection, up to 100 records a page; follow `res.Cursor` until it is nil, and type-assert each `record.Value.Val` (for example to `*appbsky.FeedPost`). `RepoGetRecord(ctx, client, cid, collection, repo, rkey)` reads one record (empty `cid` for the latest). `RepoDeleteRecord` takes `Repo`, `Collection`, and `Rkey`. `RepoPutRecord` replaces the whole record, so update by reading, changing, and writing back with a swap:

```go
	_, err = comatproto.RepoPutRecord(ctx, client, &comatproto.RepoPutRecord_Input{
		Repo:       repo,
		Collection: "app.bsky.actor.profile",
		Rkey:       "self",
		Record:     &lexutil.LexiconTypeDecoder{Val: profile},
		SwapRecord: current.Cid, // fail instead of overwriting a concurrent change
	})
```

Traps:

- Decoding depends on a registry filled by `init` functions in the generated packages. The docs tell you to blank-import `api/bsky` (and `lex/util`) if you don't use them directly, "due to the way Go imports work"; the reason is that `api/bsky` registers the `app.bsky.*` types. A record whose `$type` no package registered fails to decode with `lexutil.ErrUnrecognizedType`, which makes `RepoGetRecord` and `RepoListRecords` fail for any collection you don't have types for. Use `api/agnostic` for those.
- The docs' profile-update snippet puts a fresh `ActorProfile` with only two fields set, which deletes the avatar, banner, and everything else. Read-modify-write as above.

## Records of your own Lexicon

With lexgen-generated types (see [lexgen](#lexgen)), write exactly as for posts, with `&lexutil.LexiconTypeDecoder{Val: &example.Status{...}}`. Without generated types, use `api/agnostic`: `agnostic.RepoCreateRecord` takes `Record: map[string]any{"$type": "com.example.status", ...}`, and `agnostic.RepoGetRecord` and `RepoListRecords` return the value as `*json.RawMessage` to unmarshal into a struct of your own. For a handful of record types, the raw route plus [runtime validation](#validating-records-at-runtime) skips the lexgen and cbor-gen steps entirely.

## Blobs

Upload to the user's PDS, then put the returned blob object, unchanged, into a record; the PDS garbage-collects uploads that no record references after a grace period. Lifecycle and limits are in `blobs.md`.

```go
// uploadBlob to the logged-in account's PDS, declaring its media type.
func uploadBlob(ctx context.Context, client *atclient.APIClient, data []byte) (*lexutil.LexBlob, error) {
	var res comatproto.RepoUploadBlob_Output
	err := client.LexDo(ctx, lexutil.Procedure, http.DetectContentType(data), "com.atproto.repo.uploadBlob", nil, bytes.NewReader(data), &res)
	if err != nil {
		return nil, fmt.Errorf("error uploading blob: %w", err)
	}
	return res.Blob, nil
}
```

The returned `*lexutil.LexBlob` goes straight into, for example, `appbsky.EmbedImages_Image{Alt: alt, Image: blob}`. The generated `comatproto.RepoUploadBlob` sends `Content-Type: */*`, while the blob spec says clients should set the real type; hence `LexDo` above. The docs' Go example builds a new `LexBlob` with `MimeType: http.DetectContentType(...)`; use the response's blob instead, because the server may sniff the bytes and return a different MIME type.

## OAuth

`atproto/auth/oauth` is the OAuth client. Create one `ClientApp` at startup; it is safe for concurrent use. It treats scopes as plain strings and has no permission-set helpers. Protocol detail is in `oauth.md`, scope strings in `permissions.md`.

**Localhost CLI** (the docs tutorial, condensed). `NewLocalhostConfig` builds a `http://localhost?...` client ID that needs no hosted metadata; it is for development only.

```go
// loginLocalhost runs the loopback flow from the docs tutorial. callbackURL is http://127.0.0.1:<port>/callback,
// served by a local listener that sends the callback's query parameters on callbacks.
func loginLocalhost(ctx context.Context, handle, callbackURL string, openBrowser func(string) error, callbacks <-chan url.Values) (*atclient.APIClient, error) {
	config := oauth.NewLocalhostConfig(callbackURL, []string{"atproto", "repo:app.bsky.feed.post?action=create"})
	app := oauth.NewClientApp(&config, oauth.NewMemStore())

	// Resolves the handle, finds the PDS and its auth server, sends the PAR request.
	authURL, err := app.StartAuthFlow(ctx, handle)
	if err != nil {
		return nil, fmt.Errorf("error starting auth flow: %w", err)
	}
	if err := openBrowser(authURL); err != nil {
		return nil, fmt.Errorf("error opening browser: %w", err)
	}

	// Exchanges the code for tokens and checks the account matches the one the flow started with.
	sessData, err := app.ProcessCallback(ctx, <-callbacks)
	if err != nil {
		return nil, fmt.Errorf("error processing callback: %w", err)
	}

	sess, err := app.ResumeSession(ctx, sessData.AccountDID, sessData.SessionID)
	if err != nil {
		return nil, fmt.Errorf("error resuming session: %w", err)
	}
	return sess.APIClient(), nil // DPoP and token refresh are handled for you
}
```

**Confidential web app (BFF)**, per the cookbook's `go-oauth-web-app`. What changes:

- `oauth.NewPublicConfig(clientID, callbackURL, scopes)` where the client ID is the HTTPS URL of your metadata document, then `config.SetClientSecret(priv, keyID)` to make it confidential. The key must be P-256 (`goat key generate -t P-256`); K-256 is rejected.
- Serve `app.Config.ClientMetadata()` as JSON at the client ID URL. For a confidential client, set `meta.JWKSURI` yourself (the package does not) and serve `app.Config.PublicJWKS()` there. `meta.Validate(app.Config.ClientID)` catches mismatches.
- Replace `NewMemStore` with a persistent `oauth.ClientAuthStore` (six methods: get, save, and delete for sessions and for auth requests), or every restart logs everyone out. The cookbook's `sqlitestore.go` is a SQLite version that also expires idle sessions.
- Login handler: `app.StartAuthFlow(ctx, identifier)` and redirect. Callback handler: `app.ProcessCallback(ctx, r.URL.Query())`, then put only `AccountDID` and `SessionID` in your own signed session cookie. `sessData.Scopes` may be fewer than you asked for.
- Per request, read the DID and session ID from the cookie and call `app.ResumeSession(r.Context(), did, sessionID)`, then `sess.APIClient()`.
- Log out with `app.Logout(ctx, did, sessionID)`, which revokes the tokens and deletes the stored session.

## Consuming the network

Pick the source by need (`sync.md` explains the trade-offs): Tap for "these repos or collections, backfilled and verified", Jetstream for filtered JSON with archive replay, the raw firehose only when you need the signed bytes.

**Jetstream.** The Jetstream repo is itself the official Go client for Jetstream v2: `github.com/bluesky-social/jetstream`. One `Client` follows the live tail, replays the archive and then cuts over to live, or takes a snapshot. Here `opts` holds `jetstream.WithCollection("com.example.status")` plus either `jetstream.WithAfterSeq(0)` (replay the whole archive, then live) or, on restart, `jetstream.WithLiveCursor(savedCursor)`:

```go
	client, err := jetstream.Subscribe("jetstream.us-east.bsky.network", opts...)
	if err != nil {
		return fmt.Errorf("error subscribing: %w", err)
	}
	defer client.Close()

	for batch, err := range client.Events(ctx) {
		if err != nil {
			if errors.Is(err, jetstream.ErrFatal) || ctx.Err() != nil {
				return fmt.Errorf("error reading events: %w", err)
			}
			continue // transient; the client keeps going
		}
		// Delivery is at least once: apply idempotently, and store the cursor in the same transaction.
		if err := db.ApplyBatch(ctx, batch.Events(), batch.LastCursor()); err != nil {
			return fmt.Errorf("error applying batch: %w", err)
		}
	}
```

Each `jetstream.Event` has a `Kind` (`KindCommit`, `KindIdentity`, `KindAccount`, `KindSync`) and the matching pointer field; `Commit.Record` is a `map[string]any`. Collection filters still let identity and account events through (the first event in a live test was an identity event), so switch on `Kind`. Deletes, account deletions, and syncs remove records. `WithAPIKey` is needed only for archive downloads on servers that require it; the live socket is public.

**Tap.** Tap ships no Go client package; the only client library is TypeScript (`@atproto/tap`). The interface is small enough to use directly: dial `ws://localhost:2480/channel` with `gorilla/websocket`, `con.ReadJSON` each event into a struct matching the Tap README's event shapes, and, in the default ack mode, `con.WriteJSON(map[string]any{"type": "ack", "id": evt.ID})` after you have stored it; an unacked event is redelivered. With `TAP_WEBHOOK_URL` set, Tap POSTs the same JSON to you instead, with HTTP Basic auth (`admin` and `TAP_ADMIN_PASSWORD`) when a password is set; any 2xx response acks. Delivery is at least once, in order per repo.

**Raw firehose.** The docs call the Go SDK "the most feature-complete" for the firehose. The current pattern, from indigo's `cmd/tap` and `atproto/repo/cmd/repo-tool`: dial `com.atproto.sync.subscribeRepos` with `gorilla/websocket`, set callbacks on `events.RepoStreamCallbacks`, and hand `callbacks.EventHandler` to a scheduler.

```go
	callbacks := &events.RepoStreamCallbacks{
		RepoCommit: func(evt *comatproto.SyncSubscribeRepos_Commit) error {
			return handleCommit(ctx, dir, sink, evt)
		},
		RepoIdentity: func(evt *comatproto.SyncSubscribeRepos_Identity) error {
			did, err := syntax.ParseDID(evt.Did)
			if err != nil {
				return err
			}
			return dir.Purge(ctx, did.AtIdentifier()) // handle or keys may have changed
		},
	}

	// Up to 8 workers; events for the same repo stay in order.
	scheduler := parallel.NewScheduler(8, 100, "firehose", callbacks.EventHandler)
	return events.HandleRepoStream(ctx, con, scheduler, nil) // returns when the connection drops: reconnect from the saved cursor
```

In `handleCommit`, verify before trusting: `repo.VerifyCommitSignature(ctx, dir, evt)` checks the signature against the DID's key, and `repo.VerifyCommitMessage(ctx, evt)` checks the commit's MST blocks against the ops and returns a `*repo.Repo`. For each create or update, `syntax.ParseRepoPath(op.Path)`, then `r.GetRecordBytes(ctx, collection, rkey)` and `atdata.UnmarshalCBOR(b)`. Also set `RepoSync` (the repo was reset: refetch it, see [Reading a repo export](#reading-a-repo-export)) and `RepoAccount` (`Active` and `Status`: hide or restore content).

Traps: both verify functions are labeled "temporary/experimental" in the source. Comparing `evt.PrevData` with the last state you stored is your job (Tap marks the repo desynchronized and refetches it). The parallel scheduler logs handler errors and moves on, and finishes events for different repos out of order, so a saved cursor can run ahead of unfinished work; use `events/schedulers/sequential` when that matters. `HandleRepoStream` returns on disconnect; loop with backoff as Tap's `runConsumer` does.

## lexgen

lexgen generates Go types and endpoint functions from Lexicon JSON. It takes a package mapping as JSON with `--build` or `--build-file`; there is no flag-only form. This worked (at the indigo version above) for `lexicons/com/example/*.json` in a module named `gocheck`:

```sh
go run github.com/bluesky-social/indigo/cmd/lexgen@latest \
  --build '[{"package":"example","prefix":"com.example","outdir":"example","import":"gocheck/example"}]' \
  lexicons/
```

It writes one file per Lexicon: record structs with `$type` tags, query and procedure functions that take a `lexutil.LexClient`, and an `init` that registers each record type. That registration needs CBOR marshalers lexgen does not write, so the output does not compile until you run `github.com/whyrusleeping/cbor-gen` from a small `go run` program, as indigo's `gen/main.go` does: `gen := cbg.Gen{MaxStringLength: 1_000_000}`, then `gen.WriteMapEncodersToFile("example/cbor_gen.go", "example", example.Status{})`. The first time, that program can't build either, because it imports the broken package: delete the `init` block and its import, run cbor-gen, then rerun lexgen. indigo's HACKING.md admits this "manual munging". The 2026 roadmap promises better Go codegen, and the newer `lex/lexgen` package says its API and output are "likely to change". Lexicon authoring and publishing tools are in `lexicon.md`.

## Validating records at runtime

Records from the network are untrusted. Validate them against your Lexicons before indexing:

```go
// validateStatus checks record JSON against com.example.status before you trust or index it.
func validateStatus(cat lexicon.Catalog, recordJSON []byte) (map[string]any, error) {
	record, err := atdata.UnmarshalJSON(recordJSON) // also enforces data model rules
	if err != nil {
		return nil, fmt.Errorf("error parsing record: %w", err)
	}
	if err := lexicon.ValidateRecord(cat, record, "com.example.status", 0); err != nil {
		return nil, fmt.Errorf("error validating record: %w", err)
	}
	return record, nil
}
```

Build the catalog with `lexicon.NewBaseCatalog()` and `cat.LoadDirectory("lexicons")` (or `LoadEmbedFS` to ship schemas in the binary). For CBOR from the firehose, use `atdata.UnmarshalCBOR`. `lexicon.LenientMode` relaxes the rules for legacy blobs and old datetimes from 2023-era data. `lexicon.NewResolvingCatalog()` fetches unknown schemas from the network as their authorities published them, over SSRF-protected HTTP; it caches them in `cat.Base` for the life of the process and does not take a context.

## Reading a repo export

`com.atproto.sync.getRepo` returns the whole repo as a CAR file (format in `repository.md`). Load it with `commit, r, err := repo.LoadRepoFromCAR(ctx, bytes.NewReader(car))`, check `commit.VerifySignature(key)` with the key from `ident.PublicKey()`, then walk the MST:

```go
	return r.MST.Walk(func(path []byte, c cid.Cid) error {
		collection, rkey, err := syntax.ParseRepoPath(string(path))
		if err != nil {
			return fmt.Errorf("error parsing record path: %w", err)
		}
		blk, err := r.RecordStore.Get(ctx, c)
		if err != nil {
			return fmt.Errorf("error getting record block: %w", err)
		}
		record, err := atdata.UnmarshalCBOR(blk.RawData())
		if err != nil {
			return fmt.Errorf("error decoding record: %w", err)
		}
		return visit(collection, rkey, record)
	})
```

Fetch the CAR with `comatproto.SyncGetRepo(ctx, client, did, "")` against `ident.PDSEndpoint()`. That URL comes from a DID document anyone can write, so give the client `&http.Client{Transport: ssrf.PublicOnlyTransport()}` as Tap's resyncer does. `atproto/repo` is for reading and verifying; its doc says it does not yet work for implementing a PDS.

## Keys, signatures, and service auth

`atcrypto` hides the curve: `GeneratePrivateKeyP256` or `GeneratePrivateKeyK256`, `ParsePrivateMultibase`, `ParsePublicDIDKey`, then `priv.HashAndSign(msg)` and `pub.HashAndVerify(msg, sig)`. Both sides hash with SHA-256 and enforce low-S signatures. `priv.Multibase()` and `pub.DIDKey()` serialize. Key rules are in `identity.md`.

`atproto/auth` handles inter-service JWTs (protocol in `xrpc.md`). Sign with `auth.SignServiceAuth(iss, aud, ttl, &lxm, priv)`; it picks ES256 or ES256K from the key. Validate with `validator := &auth.ServiceAuthValidator{Audience: "did:web:api.example.com#example_appview", Dir: dir}` and wrap a handler in `validator.Middleware(handler, true)` (`false` makes the token optional). The handler finds the caller's DID with `r.Context().Value("did").(syntax.DID)`, under that plain string key.

Traps:

- `Audience` is one string, matched exactly. The XRPC spec says new tokens should carry `did#service` in `aud`, and notes that the reference PDS sent only the bare DID until Spring 2026 and is "in the process of being updated". A validator set to one form rejects the other, so during the transition you may need a second validator for the bare DID.
- The middleware takes `lxm` from the `/xrpc/<NSID>` path and checks it. On a bad signature it purges the issuer from the directory and retries once, which covers key rotation. It does not yet check `jti` for replays (a TODO in the source).
- Feed generators use the same validator: the docs' feeds guide says the app view calls `app.bsky.feed.getFeedSkeleton` with a JWT signed by the viewer's key. Respond with `appbsky.FeedGetFeedSkeleton_Output`, and initialize `Feed` to an empty slice, because the field is required and a nil slice encodes as `null`.

Outside middleware, `validator.Validate(ctx, token, &lxm)` returns the issuer DID. `auth.ParsePermissionString` and `auth.ParseOAuthScope` parse scope strings (`permissions.md`).

## Labels and Spaces

`atproto/labeling` has the label object: `Label` with `VerifySyntax`, `Sign`, `VerifySignature`, and conversion to and from `comatproto.LabelDefs_Label`. There is no labeler service or label subscription client; to request labels on reads, `client.SetLabelers(redact, other)` sets the `Atproto-Accept-Labelers` header. See `moderation.md`.

For Spaces, indigo has generated `com.atproto.space.*` endpoints in `api/atproto` (`SpaceCreateRecord`, `SpaceGetRecord`, `SpaceListRecords`, and more, each taking a `Space` argument), untyped variants in `api/agnostic`, `syntax.ParseSpaceURI` and `ParseSpaceRef`, and `atproto/spaces/lthash`, the LtHash multiset hash used in space sync. There is no higher-level Spaces client. See `spaces.md`.

## goat

`goat` is the atproto CLI, "sort of like `curl`", now in its own repo (`brew install goat` or `go install github.com/bluesky-social/goat@latest`; links to `indigo/cmd/goat` are stale). It is the quickest way to see what real data looks like while writing Go. Most commands need no login. `goat account login` stores the app password in cleartext in your home directory.

```sh
goat resolve atproto.com                                  # DID document
goat get at://dril.bsky.social/app.bsky.feed.post/3kkreaz3amd27
goat xrpc query https://public.api.bsky.app app.bsky.actor.getProfile actor==atproto.com
goat firehose --ops -c app.bsky.feed.post | jq .record.text
goat syntax tid inspect 3kzifvcppte22
goat key generate -t P-256                                # OAuth client secret
```

`goat lex` lints, diffs, and publishes Lexicons (`lexicon.md`); `goat repo export` and `goat blob export` snapshot an account. Run `goat <command> --help` for the rest.

## Conventions for Markus's projects

Per the `go` skill:

- Application layout: `cmd/app`, `model`, `sqlite`, `http`, `html`, and so on.
- Dependency injection through private interfaces on the receiving side: an indexer takes a `recordSink` interface, not the SQLite type, and handlers take an `identity.Directory`.
- Tests with `maragu.dev/is` and real dependencies. For ingestion, don't mock the network: record real Tap or Jetstream JSON events (or firehose frames) to `testdata/` and replay them.
- Server-rendered HTML with gomponents and Datastar.

A typical app view in this style:

| Package | Role |
|---|---|
| `cmd/app` | Entry point. Wires ingestion, the indexer, the HTTP server. |
| `model` | Domain types (`Status`, `Author`), using `syntax.DID` and `syntax.ATURI` for identifiers. |
| `sqlite` | Schema, migrations, queries. Stores records and the ingestion cursor in the same transaction. |
| `ingest` | Consumes Tap (WebSocket with acks, or webhook) or Jetstream, validates with `atproto/lexicon`, writes through `sqlite`. A raw firehose subscriber only if you need the signed bytes. |
| `xrpc` | Your own `com.example.*` query endpoints, with service auth where needed. |
| `http` | Web UI routes, OAuth login and callback, client metadata. |
| `html` | gomponents views. |

## When in doubt

Read indigo's own code; it is more current than any snippet here. Worth reading today:

- `cmd/tap`: the best reference consumer. `firehose.go` (verification, reconnect loop, cursor), `resyncer.go` (repo CAR backfill with SSRF protection).
- `atproto/repo/cmd/repo-tool`: a minimal firehose consumer that verifies commits.
- `automod/consumer` (behind `cmd/hepa`), `cmd/collectiondir`, and `cmd/beemo`: other firehose consumers doing per-record work.
- `cmd/relay`: the relay; `cmd/rainbow`: firehose fan-out.
- `atproto/*/examples_test.go` and package doc comments, especially `atproto/auth/oauth/doc.go`.
- Outside indigo: the cookbook's `go-oauth-web-app` and `go-oauth-cli-app`, and Jetstream's `examples/` (`live-tail`, `full-replay`, `statusphere`).

## Sources

- https://atproto.com/guides/sdk-auth, https://atproto.com/guides/reads-and-writes
- https://atproto.com/guides/reading-data, https://atproto.com/guides/writing-data
- https://atproto.com/guides/images-and-video
- https://atproto.com/guides/go-oauth-cli-tutorial
- https://atproto.com/guides/about-oauth
- https://atproto.com/guides/streaming-data
- https://atproto.com/guides/feeds
- https://atproto.com/specs/blob
- indigo README, HACKING.md, `cmd/tap/README.md`, and package docs: https://github.com/bluesky-social/indigo (https://pkg.go.dev/github.com/bluesky-social/indigo)
- Jetstream Go client: https://github.com/bluesky-social/jetstream (https://pkg.go.dev/github.com/bluesky-social/jetstream)
- Cookbook OAuth web app: https://github.com/bluesky-social/cookbook/tree/main/go-oauth-web-app
- goat README: https://github.com/bluesky-social/goat
