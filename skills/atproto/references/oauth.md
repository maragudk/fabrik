# OAuth

The atproto OAuth profile, for someone who uses an SDK but has to configure it correctly and debug it: when to use OAuth at all, what the profile mandates, client types and the client metadata document, the flow from handle to tokens, DPoP, refresh, session storage, and app architectures. Read it before adding login to an app or when an OAuth flow fails. Scope strings and permission sets are in `permissions.md`.

## OAuth or a password session

Apps with an end-user login flow use OAuth. Bots, scripts, and command-line tools acting as one account may use a password session with an app password instead.

A password session is the legacy scheme: `com.atproto.server.createSession` takes an identifier and password and returns an `accessJwt` (valid a few minutes) and a `refreshJwt`, which `com.atproto.server.refreshSession` accepts in place of the access JWT to issue a new one. Treat both as opaque. Login is rate-limited more tightly than other calls, so log in once and keep the session rather than logging in per request. In Go this is `atclient.LoginWithPassword` in indigo; see `indigo-go.md`. The wire details of legacy sessions are in `xrpc.md`.

App passwords are created and revoked separately from the main password and log in the same way. They usually look like `xxxx-xxxx-xxxx-xxxx`; a client can check the shape to stop a user typing their main password. What an app password cannot do:

- Destructive account actions or changes to authentication settings, including managing app passwords.
- Account management: change handle, change email, delete or deactivate the account, migrate it (`goat account migrate` needs full auth).
- Direct messages (`chat.bsky.*`), unless the app password was created with the "DM access" toggle.
- Spaces. App passwords cannot access them at all; use OAuth with `space` permissions.

An app password also cannot be narrowed: it carries the broad level that OAuth calls `transition:generic` (plus `transition:chat.bsky` when DM access is on). Granular permissions exist only in OAuth.

## What the profile mandates

The base is OAuth 2.1. None of the following is optional, for any client type:

- Authorization code grant only. No implicit grant, no `client_secret`.
- PKCE with `S256` (`plain` is not allowed), and a fresh challenge per request.
- PAR (pushed authorization requests): the request parameters go to the server by POST, and the browser redirect carries only `client_id` and `request_uri`. The spec notes this requirement may be relaxed later.
- DPoP with server-issued nonces, on token requests and on every PDS request. `ES256` is the algorithm every party must support.
- The `atproto` scope in every request. Without it the server grants no atproto access and may treat the request as some other OAuth profile.
- A random, unguessable, never-reused `state`.
- Client registration by metadata document: the `client_id` is the URL of a public JSON file. There is no registration step with any server.
- Verifying that the token response's `sub` (the account DID) belongs to the authorization server that issued it. Any server can claim any DID, so skipping this lets a malicious server log in as anyone.

The profile is not compatible with OpenID Connect, which assumes a pre-established relationship between app and provider.

## Client types

| | Public | Confidential |
|---|---|---|
| Authenticates to the authorization server | No | Yes, with a JWT client assertion signed by a key the client keeps secret |
| Typical shape | Browser SPA, mobile or desktop app, CLI; a web service may also choose to be public | Web service holding the key (BFF), or a frontend paired with a backend |
| `token_endpoint_auth_method` | `none` | `private_key_jwt` |
| Overall session lifetime (spec guideline) | 2 weeks | May be unlimited |
| Refresh token lifetime (spec guideline) | 2 weeks | 180 days |
| Silent sign-in when the same scopes were approved before | No | Server may allow it |

Access tokens should live under 30 minutes for every client: at most 15 if the server cannot revoke individual tokens, with 5 recommended. All lifetimes are the server's decision and may depend on its view of the client; the numbers above are the spec's guidelines. The OAuth Patterns guide says confidential sessions last "up to 2 years", which matches the rollout a June 2025 blog post announced, so do not design around "unlimited".

Confidential clients, in addition:

- Publish at least one public key in the metadata, as `jwks` or `jwks_uri` (an `https://` URL), not both.
- Sign a client assertion (`client_assertion_type` `urn:ietf:params:oauth:client-assertion-type:jwt-bearer`) with `iat`, a unique `jti`, and `aud` set to the authorization server's `issuer`. The SDKs do this.
- Stay on the same key for a session's whole life. The server binds each session to the key that started it and revokes the session when that key disappears from the metadata. So rotate by adding a new key, using it for new sessions, and removing the old key only once no live session depends on it. Removing a key is also how a client kills sessions after a leak.

Separately from public versus confidential, `application_type` is `web` (the default) or `native`, and decides which redirect URIs are legal:

- Web: an `https://` URL. A port is allowed unless it is the default port.
- Native: a custom scheme that is the `client_id` hostname reversed, followed by one colon and one slash, such as `com.example.app:/callback` for `app.example.com`. An `https://` URL on the same origin as the `client_id` is also allowed (for example Apple Universal Links).

The `redirect_uri` in a request must match one declared in the metadata.

## Client metadata document

The authorization server fetches the document at the `client_id` URL during PAR and again later in the session's life. Serve it with status 200 exactly (a redirect or another 2xx fails) and `Content-Type: application/json`. Servers may cache it, and the spec sets no TTL, so a change is not visible everywhere at once. The spec also has no grace period yet for a failed fetch, so treat the document's hosting as part of keeping sessions alive.

Rules for the `client_id` URL:

- `https://`, a well-formed URL, and no port number.
- The path is free, but name the file `oauth-client-metadata.json`. With that name the consent page shows the app's domain; with `client-metadata.json` it shows the raw URL string.
- Different variants of an app (web, Android) may use different `client_id` values.

| Field | Required | Value |
|---|---|---|
| `client_id` | Yes | Exactly the URL the document is served from |
| `grant_types` | Yes | Includes `authorization_code`; add `refresh_token` or the client cannot refresh |
| `response_types` | Yes | Includes `code` |
| `redirect_uris` | Yes | At least one |
| `scope` | Yes | Space-separated; includes `atproto`. Every scope the client might ever request: this is the ceiling, and a single flow may request a subset (see `permissions.md`) |
| `dpop_bound_access_tokens` | Yes | `true` |
| `application_type` | No | `web` (default) or `native` |
| `token_endpoint_auth_method` | Confidential | `private_key_jwt`; public clients use `none` |
| `token_endpoint_auth_signing_alg` | No | `ES256` is recommended and most supported; never `none` |
| `jwks` or `jwks_uri` | Confidential | The public keys |
| `client_name`, `client_uri`, `logo_uri`, `tos_uri`, `policy_uri` | No | `client_uri` must share the `client_id` hostname; the three `*_uri` fields after it must be `https:` |

A confidential web client:

```json
{
  "client_id": "https://app.example.com/oauth-client-metadata.json",
  "client_name": "Example App",
  "client_uri": "https://app.example.com",
  "redirect_uris": ["https://app.example.com/oauth/callback"],
  "grant_types": ["authorization_code", "refresh_token"],
  "response_types": ["code"],
  "scope": "atproto repo:com.example.post",
  "token_endpoint_auth_method": "private_key_jwt",
  "token_endpoint_auth_signing_alg": "ES256",
  "jwks_uri": "https://app.example.com/.well-known/jwks.json",
  "dpop_bound_access_tokens": true
}
```

A public client sets `token_endpoint_auth_method` to `none` and has no keys.

Servers are told not to show `client_name`, `client_uri`, or `logo_uri` for clients they do not trust, because anyone can publish metadata claiming any brand. Expect the consent page to show the `client_id` URL, and do not count on the name or logo appearing.

### Localhost development

Authorization servers cannot fetch metadata from a laptop, so the spec allows a `client_id` with origin `http://localhost` and generates the metadata on the server side. Support is optional for servers, though encouraged, including in production.

- The `client_id` is `http://localhost` exactly: no port, an empty path, not `127.0.0.1`.
- Two query parameters on it configure the client: `redirect_uri` (repeatable; defaults are `http://127.0.0.1/` and `http://[::1]/`) and `scope` (one parameter, space-separated values, default `atproto`). Example: `http://localhost?redirect_uri=http%3A%2F%2F127.0.0.1%3A3000%2Fcallback&scope=atproto`.
- The redirect goes to `127.0.0.1` or `[::1]`, not `localhost`. The path must match; the port is ignored. Open the app in the browser at `127.0.0.1` as well, or cookies set on one host will be missing on the other.
- The generated client is public and `native`, so it gets public-client session lifetimes and cannot be used to test confidential-client behavior. (The Next.js tutorial calls its loopback setup a confidential client; by the spec it is not.)
- It is for development. A CLI meant for others should host real metadata: users can then manage the app's permissions and sessions from their account settings, which the cookbook CLI example gives as its reason for doing so.

The SDKs build this `client_id`: `NewLocalhostConfig` in indigo, `buildAtprotoLoopbackClientMetadata` in `@atproto/oauth-client-node`.

## The flow

The SDKs run all of this. The steps matter when a flow fails partway.

1. Take a handle or DID from the user, or a server hostname (PDS or entryway) when the user does not know their handle or the handle is broken.
2. Resolve the identity to a DID document and read the PDS URL from it. A handle must be verified in both directions (see `identity.md`). Keep identity caches under 10 minutes for auth flows. The DID, not the handle, is the account key from here on.
3. Fetch `/.well-known/oauth-protected-resource` from the PDS. Its `authorization_servers` array has exactly one origin URL: the PDS itself, or a separate entryway that serves many PDSes.
4. Fetch `/.well-known/oauth-authorization-server` from that origin and check it against the profile; `issuer` must equal the origin it was fetched from. Both metadata responses must be status 200 exactly.
5. Generate a DPoP key for this session, a PKCE verifier, and a `state`. POST the PAR request, form-encoded, to `pushed_authorization_request_endpoint`: `client_id`, `response_type=code`, `code_challenge`, `code_challenge_method`, `state`, `redirect_uri`, `scope`, plus `login_hint` (send exactly what the user typed) and, for confidential clients, the client assertion. The response carries a `request_uri`.
6. Persist the pending request (state, verifier, DPoP key, issuer, expected DID) in real storage keyed by `state`. Do not pack session data into `state` itself.
7. Redirect the browser to `authorization_endpoint` with `client_id` and `request_uri`.
8. The user signs in and approves, possibly declining some of the requested permissions. If a `login_hint` was sent and the user signs in as another account, the flow fails at step 10.
9. The server redirects to `redirect_uri` with `code`, `state`, and `iss`. Look up the pending request by `state` and check `iss` against the stored issuer.
10. POST to `token_endpoint` with the `code`, the `code_verifier`, a DPoP proof, and the client assertion if confidential. The response has the tokens, `sub`, and `scope`. Then:
    - If the flow started from a handle or DID, require `sub` to equal the DID from step 2.
    - If it started from a server, resolve the `sub` DID to its PDS, fetch that PDS's protected-resource metadata, and require it to name the issuer bound to the session.
    - Reject the response when `scope` is missing or lacks `atproto`. Store the granted scopes; they may be fewer than requested.
11. Call the PDS with the access token and a DPoP proof on every request.

A login-only app ("sign in with atproto") requests just `atproto` and still runs the whole flow, token request and `sub` check included, since the check is the authentication. It can then discard the tokens.

## DPoP details that cause bugs

- One key pair per session, generated by the client and reused for every request in that session. Tokens are bound to that key and to the `client_id`, so they cannot be moved between devices or clients.
- Every request carries a new proof JWT with a random `jti` in the `DPoP` header. PDS requests also send `Authorization: DPoP <access token>`, not `Bearer`.
- Nonces come from the server in the `DPoP-Nonce` response header, and servers rotate them at least every 5 minutes. The authorization server and the PDS may issue different nonces, so store one per server per session.
- A stale or missing nonce comes back as a 401 with `error="use_dpop_nonce"`. Retry once with the nonce from that response's `DPoP-Nonce` header. A client that has no nonce for a server yet will hit this on its first request, so the retry is part of normal operation.
- Proofs sent to the PDS include an `ath` claim: the SHA-256 hash of the access token. Proofs sent to the authorization server (PAR, token, refresh) do not.
- From a 2025 blog post on fixed SDK bugs: the `htu` claim must not contain the query string or fragment, proofs sent to the PDS should not carry an `iss` claim, and PAR requests are form-encoded, not JSON.

## Tokens, refresh, and session storage

Access and refresh tokens are opaque; do not parse them. To refresh, POST to the token endpoint with a DPoP proof (authorization-server nonce) and, for confidential clients, an assertion signed with the same key as at login. The new access token is bound to the same DPoP key. A 401 from the PDS that is not a nonce error means refresh and retry.

Refresh tokens are single-use: each refresh returns a new one and kills the old. Two concurrent refreshes of one session therefore break it, so serialize refresh per session. indigo's `ClientSession` locks internally, but two `ClientSession` instances for the same session (two requests each calling `ResumeSession`, or two processes) can still clobber each other's stored tokens.

A session record holds the account DID, the PDS URL, the issuer and token endpoint, the granted scopes, both tokens, the DPoP private key, and the two nonces. All of it is secret and all of it changes over time, so the store must take updates on every refresh and nonce change. For a web backend, the docs suggest:

- Tokens stay on the server, keyed by a session ID in an HTTP-only cookie.
- A database table rather than memory, which also allows several sessions per account (laptop and phone). indigo distinguishes them by a session ID and reuses the flow's `state` for it.
- Expired sessions and abandoned auth requests need garbage collection; indigo leaves that to the store implementation.

Users can revoke a session from their server's account pages. On Bluesky-hosted accounts, where an entryway is the authorization server, a revoked session's access token can keep working for up to 15 minutes (per the same blog post).

## App architectures

| Architecture | Client type | How it works |
|---|---|---|
| SPA or mobile app, no backend | Public | The device holds the session and talks to the PDS directly. Static hosting only. Fine when short sessions are acceptable. |
| Backend for frontend (BFF) | Confidential | The backend holds the OAuth session and ties it to the browser with a cookie. The frontend reaches the PDS only through the backend. |
| Token-mediating backend (TMB) | Confidential | Like BFF, but the backend hands access tokens to the frontend, which calls the PDS directly. |
| Client assertion backend | Confidential | A proposal (number 0010 in `bluesky-social/proposals`), not established practice: a small backend only signs client assertions. |

The docs recommend BFF for confidential clients. A server-rendered Go app is already a BFF: the `go-oauth-web-app` cookbook example is templated HTML with no JavaScript, a cookie session to the browser, and an OAuth session to the PDS.

## SDK libraries

TypeScript, by environment:

| Package | Use |
|---|---|
| `@atproto/oauth-client-node` | Server-side and Electron |
| `@atproto/oauth-client-browser` | Frontend-only apps (SPAs) |
| `@atproto/oauth-client-expo` | React Native |
| `@atproto/oauth-client` | The core the three above build on |

The docs also list two community packages: `@fujocoded/authproto` (Astro) and `@atcute/oauth-browser-client`.

Go: `github.com/bluesky-social/indigo/atproto/auth/oauth`, for server-side and native apps. Code is in `indigo-go.md`; the shape is:

- One `ClientApp` per service, shared across all users, built from a `ClientConfig` and a `ClientAuthStore`.
- `NewPublicConfig` for a hosted public client, `SetClientSecret` on it to make it confidential, `NewLocalhostConfig` for development.
- `StartAuthFlow` takes a handle, DID, or `https://` server URL and returns the redirect URL (steps 1 to 7). `ProcessCallback` takes the callback query and returns the session data, having done the `sub` check (steps 9 and 10). `ResumeSession` then yields a `ClientSession`, whose `APIClient()` handles DPoP, nonces, and refresh. `Logout` revokes and deletes.
- `ClientAuthStore` is yours to implement for anything real. `MemStore` loses every session on restart. The cookbook apps include a SQLite store.

Traps in the Go package:

- It treats scopes as plain strings and knows nothing about permissions or permission sets.
- `StartAuthFlow` always requests the full scope list from the config. Requesting a subset per flow means using the lower-level `SendAuthRequest`, which takes the scopes as an argument.
- `ClientMetadata()` generates the document to serve, but a confidential client must set its `jwks_uri` on the result and serve the keys (`PublicJWKS`) itself.
- The granted scopes are in the session data's `Scopes`. Read them rather than assuming the request was granted in full.

## Example apps

From the `bluesky-social/cookbook` repository:

| Example | Language and SDK | Architecture | Confidential | Localhost `client_id` |
|---|---|---|---|---|
| `go-oauth-web-app` | Go, indigo | Web BFF | Optional | Optional |
| `go-oauth-cli-app` | Go, indigo | Native CLI | No | No, hosted metadata |
| `nextjs-oauth` | TypeScript, `@atproto/oauth-client-node` | Web BFF | Optional | Optional |
| `vanillajs-oauth-web-app` | JavaScript, `@atproto/oauth-client-browser` | Web SPA | No | Optional |
| `react-native-oauth` | TypeScript, `@atproto/oauth-client-expo` | Mobile app | No | No, hosted metadata |
| `python-oauth-web-app` | Python, no SDK | Web BFF | Optional | Optional |

The Python example implements the protocol by hand (`atproto_oauth.py`), which makes it the one to read when debugging DPoP or writing a client from scratch. `go-oauth-web-app` turns confidential when `CLIENT_SECRET_KEY` is set (generate one with `goat key generate -t P-256`) and uses a localhost client when `CLIENT_HOSTNAME` is empty. `go-oauth-cli-app` is a hosted native public client that receives its callback on `http://127.0.0.1` at a random port.

## Sources

- https://atproto.com/specs/oauth
- https://atproto.com/specs/xrpc (authentication, app passwords)
- https://atproto.com/guides/auth
- https://atproto.com/guides/sdk-auth
- https://atproto.com/guides/about-oauth
- https://atproto.com/guides/oauth-patterns
- https://atproto.com/guides/go-oauth-cli-tutorial
- https://atproto.com/guides/oauth-cli-tutorial
- https://atproto.com/guides/oauth-tutorial
- https://atproto.com/guides/private-app-tutorial and https://atproto.com/guides/account-management (app password limits)
- https://atproto.com/blog/oauth-improvements (background, June 2025)
- https://github.com/bluesky-social/cookbook (`go-oauth-web-app` and `go-oauth-cli-app` READMEs)
- https://pkg.go.dev/github.com/bluesky-social/indigo/atproto/auth/oauth
