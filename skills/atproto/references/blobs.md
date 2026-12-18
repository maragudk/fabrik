# Blobs

Blobs are media files (images, video, audio, or any other file) stored next to an account's repository on its PDS and referenced from records by CID. Read this when an app uploads media, renders media from other accounts, mirrors or exports blobs, or handles video. Lexicon-side constraints (`accept`, `maxSize`) are in `lexicon.md`; PDS storage operations are in `hosting.md`.

## The blob object

A blob reference inside a record is a map with a fixed shape, so blob references can be found in any record without knowing its Lexicon:

```json
{
  "$type": "blob",
  "ref": { "$link": "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku" },
  "mimeType": "image/jpeg",
  "size": 354028
}
```

| Field | Rule |
|---|---|
| `$type` | Fixed value `blob` (not an NSID) |
| `ref` | CID link. CIDv1, `raw` codec (0x55), SHA-256. Record CIDs use the `dag-cbor` codec instead, so a record CID is never a valid blob ref |
| `mimeType` | Required, not empty. `application/octet-stream` when unknown |
| `size` | Bytes, non-negative |

The size and CID are deterministic and must match the bytes. The MIME type is softer: the same bytes can be valid for several types.

**Legacy form.** Some old records hold `{ "cid": "<CID as a plain string>", "mimeType": "..." }` with no `$type` and no `size`. It can only be recognized when you know the Lexicon. Read it without erroring, never write it, and partial support is acceptable. The data model spec suggests storing it in your normal blob representation with a negative `size` as the marker, and checking that marker when re-serializing so a negative size never goes out in the current form.

Blobs are content addressed, but always referenced and managed in the context of one account (DID), which is why every blob endpoint and CDN URL below carries a DID next to the CID. The empty blob is valid unless a Lexicon forbids it.

## Uploading

Upload first, then write a record that references the result. `com.atproto.repo.uploadBlob` is a procedure on the account's own PDS; the body is the raw bytes.

```
POST /xrpc/com.atproto.repo.uploadBlob
Content-Type: image/jpeg
Content-Length: 354028

<bytes>
```

The response is `{ "blob": { ...blob object... } }`. Put that object into the record as returned.

- Set `Content-Type` and `Content-Length`. If the body length differs from `Content-Length`, the server should reject the upload. Chunked transfer encoding may be permitted, depending on the server.
- The server may sniff the content. It can then return a `mimeType` different from the header you sent, or reject the upload. This is why you embed the returned object instead of building one yourself.
- The PDS does not know which Lexicon the blob is for, so at upload time it applies only its own generic limits. The Lexicon's `accept` and `maxSize` are enforced later, when the record is created. An upload can succeed and the record write still fail.
- OAuth clients need the `blob` scope. `blob:*/*` allows any type; `blob:image/*` narrows it. This scope cannot go into a permission set, so request it directly (see `permissions.md`).

In Go, indigo's `comatproto.RepoUploadBlob` does the upload and `lexutil.LexBlob` is the blob type; see `indigo-go.md`.

## Lifecycle

| Stage | What the PDS does |
|---|---|
| After upload | Holds the blob in temporary storage. It cannot be downloaded and does not appear in `listBlobs` |
| Never referenced | Garbage collects it. The spec recommends several hours of grace, with one hour as a firm lower bound |
| Record created or updated with the ref | Checks that every referenced blob is either already referenced or in temporary storage, then makes the blob publicly accessible |
| Ref to a blob the PDS does not have | Should reject the record write |
| Re-upload of an existing, referenced blob | No change |
| Last referencing record in the repo deleted | Deletes the blob along with the record |
| Account deactivated, taken down, or suspended | Blobs should stop being publicly accessible |
| Account deleted | Deletes all blobs within a reasonable time |

Consequences worth designing around:

- Do not let much time pass between upload and record creation. One hour is the only floor the spec gives, and it is a recommendation to operators.
- Several records in one repository can share a blob. It lives until the last one goes.
- A PDS may make a single blob inaccessible on its own, apart from any account action.
- A record can legitimately point at a blob its PDS does not have: after a bulk repo import, during migration, after data loss, or after a policy removal. Treat a missing blob as a normal state when rendering and indexing.
- Deleting a record deletes its media at the source, and an account status change hides it there. A mirror or CDN you run learns of either only from the record and account events it consumes (see `sync.md` and `accounts.md`), so wire those events to your media store.

## Fetching originals

`com.atproto.sync.getBlob` returns the original bytes from the account's PDS, with `Content-Type` and `Content-Length`. `com.atproto.sync.listBlobs` lists the blob CIDs of one account. Both are scoped to an account DID; see their Lexicons for parameters. A 2023 docs blog post on repo export says neither needs authentication, and that operators may rate-limit them.

During account migration, `com.atproto.sync.listBlobs` on the old PDS or `com.atproto.repo.listMissingBlobs` on the new one gives the work list. Upload blobs only after the repository import, so they attach to records instead of being garbage collected (see `accounts.md`).

## Serving: never point a browser at a PDS

The spec calls serving `getBlob` output directly to browsers "effectively not supported". A PDS hosts arbitrary user files, so script or SVG content served from its origin is an XSS risk. A Content Security Policy on `getBlob` is "effectively mandatory" for a PDS; the spec's example headers:

```
Content-Security-Policy: default-src 'none'; sandbox
X-Content-Type-Options: nosniff
```

A PDS does not need to support or facilitate direct media serving at all. So an app fetches blobs server-side and serves them from its own CDN, proxy, or web service, which is expected to apply its own security precautions. The common pattern mirrors the original plus resized or transcoded variants at separate URLs, which also keeps traffic off the PDS.

Bluesky's CDN is an illustration of an app-level CDN, not a protocol feature. Its URLs carry the account DID and the blob CID in the path:

```
https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:ewvi7nxzyoun6zhxrhs64oiz/bafkreiebtvblnu4jwu66y57kakido7uhiigenznxdlh6r6wiswblv5m4py
```

**If you also run a PDS**, give it a domain name separate from your app's, not a subdomain. Blobs would otherwise be served from the same domain as OAuth and session pages, which risks credential theft. The production guide's example: with an app at `greensky.app`, do not host the PDS at `pds.greensky.app`; use something like `greensky-pds.net`. Decide early, because changing a PDS hostname means migrating every account. The PDS install script stores blobs on local disk by default; for production the guide strongly recommends S3-compatible object storage. More in `hosting.md`.

## Metadata and parsing

- **EXIF and similar metadata.** The XRPC spec says it is currently the client's responsibility to strip sensitive metadata (GPS coordinates in JPEG EXIF, for example) before uploading. The client is whatever calls `uploadBlob`, so that is your app. The same docs say a PDS "might" help by blocking such uploads (blob spec) or by stripping the metadata before persisting (blob security guide), and that a default of blocking or auto-stripping, with an opt-out parameter on upload, is a possible future change. Strip it yourself, and do not assume a PDS will or will not interfere.
- **Parsing media is dangerous.** Media parsers, and even type sniffing, are a common source of memory-safety bugs. The docs strongly recommend against parsing media without strong sandboxing. A PDS should not resize or transcode at all; that work belongs in the application layer, which means in your service, sandboxed.
- **Abuse.** Rich media raises the stakes for illegal content. A service that hosts or mirrors blobs needs a way to take them down when reported (see `moderation.md`), and rate limits, size limits, and quotas against resource exhaustion.

## Limits and quotas

A PDS may apply its own limits apart from any Lexicon: account-wide storage quotas, maximum blob size, allowed MIME types, and content policies, any of them enforced at upload. The docs give no numbers. They recommend that operators prefer limits on total account usage over per-blob size limits, and that PDS limits be a superset of the constraints in the Lexicons the PDS supports, because tighter limits break apps. An oversized request gets `413 Payload Too Large`. Individual apps and CDNs may impose further limits, on video in particular.

## Video

Video is larger and slower to process than images, so it usually goes through a side-car service that takes the upload and transcodes it before the final files are written to the PDS as blobs. Bluesky runs `https://video.bsky.app` for this.

- **Aspect ratio.** An app's Lexicon may want width and height with the video, and they are awkward to compute. In a browser, load the file into a `<video>` element and read its dimensions; in a native app, use the media picker APIs; on a server, use `ffprobe`.
- **The transcoding gap.** If the app simply uploads the video blob and creates the post, the video service learns of the video only when the post shows up on the firehose, and only then starts transcoding (with something like `ffmpeg`). People see the post before the video is ready, as a missing video for several seconds.
- **Closing the gap.** Give the app an endpoint that submits the video to a processing service before the post is created. The app can then show processing state and report a failed job.

The video guide links client-side samples for both approaches. For live streaming, the docs point to Streamplace (https://stream.place/docs/), which provides an implementation and a Lexicon.

## Blobs in Spaces

Spaces add blobs tied to records in space repositories, with access controls like other space data. The blob spec has not been updated to cover them yet; see `spaces.md`.

## Sources

- https://atproto.com/specs/blob
- https://atproto.com/specs/data-model (the `blob` type and the legacy form)
- https://atproto.com/specs/xrpc (blob upload and download, EXIF responsibility, status codes)
- https://atproto.com/specs/permission (the `blob` scope)
- https://atproto.com/guides/images-and-video
- https://atproto.com/guides/blob-lifecycle
- https://atproto.com/guides/blob-security
- https://atproto.com/guides/video-handling
- https://atproto.com/guides/data-validation (blob validation rules)
- https://atproto.com/guides/going-to-production (domain names, object storage)
- https://atproto.com/guides/account-migration (blob transfer)
- https://atproto.com/blog/repo-export (background: downloading blobs)
