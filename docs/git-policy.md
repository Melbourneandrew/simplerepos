# Git HTTP validation and authorization policy

`src/modules/git/policy.ts` is an independent server-domain boundary. It changes
no routes, transport, initialization, credential parser, persistence or shared
Git protocol code. Its baseline is origin/main `39b8322`.

## API

```ts
const policy = makeGitPolicy(credentials, metadata, canonicalOrigin);
// credentials: Pick<GitCredentials["Service"], "authenticate">
// metadata: Pick<RepositoryMetadataStore["Service"], "findAuthorized">
const authorization = yield* policy.authorize(request);
// Effect<GitAuthorization, GitPolicyError>, no environment requirements
```

Success contains exactly:

- `repository`: the **full primary authorized row**, unchanged; `id`, `ownerId`,
  `owner`, `name`, `description`, `visibility`, `artifactName`, `requestKey`,
  `defaultBranch`, `status`, `createdAt`. Keep it inside trusted server code;
  never serialize it in a Git response or expose storage mapping/request identity.
- `service`: `git-upload-pack` or `git-receive-pack`.
- `discovery`: boolean.
- `suffix`: `/info/refs?service=git-upload-pack`,
  `/info/refs?service=git-receive-pack`, `/git-upload-pack` or `/git-receive-pack`.
  It **includes** the discovery query and **starts with a slash**, matching the
  parent exchange contract. Concatenate with the validated upstream repository
  base; do not resolve it as an origin-root URL. Transport derives MIME from
  `service`; no MIME field or dependency on a transport module is introduced.
- `scope`: `read` for upload-pack; `write` for receive-pack, including discovery.

`GitPolicyError` carries only `{ status: number }` plus its `_tag`.
`policyErrorResponse(error)` produces a fresh native Response with fixed sanitized
plain-text body, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, a
constant `WWW-Authenticate: Basic realm="Simple Repos"` on 401 only, and
`Retry-After: 5` on 503. Unknown statuses fail closed as 503. It reflects no
request headers, metadata, errors, cookies, redirects or SSO information.

## Validation, then authentication, then metadata

- Configuration is a serialized HTTPS origin, optionally with one trailing `/`.
  No credentials, path, query, fragment or noncanonical spelling. An explicitly
  configured nondefault port is allowed; other request ports/origins are not.
  Invalid configuration produces 503 without any lookup. If Host is present,
  it must match the request URL's canonical host/port (DNS case-insensitive);
  conflicting, empty, duplicate or noncanonical authority values return 400.
- Git-Protocol, if present, is limited to 1,024 printable ASCII characters
  (space through `~`, no controls, tabs, DEL or non-ASCII). Invalid negotiation
  headers return 400 before credentials/metadata; valid values remain unchanged
  on the original Request for the parent to forward.
- Paths are canonical lower-case account/repository names under
  `/{owner}/{name}.git/`. Account names follow the existing 3–39-character ASCII
  username contract. Repository names follow the existing 1–100-character
  `[a-z0-9._-]` contract, excluding `.`, `..` and names ending in `.git`.
- Only GET `info/refs` with exactly one literal `service=git-upload-pack` or
  `service=git-receive-pack` query, or POST to the corresponding pack service
  without **any** query (including bare `?`), is accepted. Encoded path/query
  aliases, duplicate/extra query fields, fragments and preserved noncanonical
  URLs are rejected. Wrong method is 405; invalid URL/path/query is 400.
- Native Request/URL construction can already discard dot segments and normalize
  backslashes before this function sees `request.url`. The policy rejects these
  aliases when preserved in the supplied URL, but cannot reconstruct discarded
  wire bytes. If the ingress needs raw-target rejection, enforce it before that
  normalization; never pass decoded route parameters in place of the Request.
- Pack content type is exactly `application/x-{service}-request`
  (case-insensitive, no parameters). Discovery has no Content-Type.
  Unsupported representations are 415 before authentication/metadata.
- Missing/identity Content-Encoding is accepted. **Upload-pack POST also accepts
  `gzip` case-insensitively**: the body remains opaque, unlocked, unconsumed
  and unchanged, including the original header spelling. The parent must
  normalize the forwarded Content-Encoding with `.toLowerCase()` so uppercase
  or mixed-case GZIP does not lose its encoding header. Receive-pack accepts
  identity only. Multiple codings and other codings fail.
- Content-Length, if supplied, must be unsigned decimal. Discovery length must
  be zero. Known receive-pack length over 10 MiB returns 413 before lookups.
  Unknown lengths and exactly 10 MiB pass this gate. This does not count bytes.

| Authentication | Public read | Private/unknown/unready read | Any write |
| --- | --- | --- | --- |
| Absent | Allow | 401 | 401 without metadata |
| Supplied invalid/expired/revoked | 401 without metadata | 401 without metadata | 401 without metadata |
| Valid owner | Allow | Allow ready private; unavailable 404 | Allow ready owned; unavailable 404 |
| Valid non-owner | Allow | 404 | 404 |

A supplied credential never downgrades to anonymous. Credential failures and all
metadata typed failures become sanitized 503, **not** challenges/missing rows.
Only the Authorization header reaches `authenticate`; browser sessions, cookies
and Access assertions have no authority here. Every eligible execution invokes
`authenticate` and `findAuthorized` anew: no principal/row cache or retries.
Anonymous operations do not require a credential-D1 read; the credential module
returns `none` only for an absent header. `findAuthorized` is the existing primary
permission-filtered ready-row lookup. The policy also checks readiness,
visibility and owner-write permission defensively.

## Integration responsibilities left to the parent

This policy authorizes only; it does not contact Artifacts, validate a provider
remote, mint upstream credentials, forward headers, stream/count request bytes,
parse commands/advertisements, reconcile default branches, or create routes.
Call it before any storage operation. Use the returned full row only within the
trusted server. Transport still owns opaque gzip forwarding, actual transmitted
push-byte counting (including unknown/misreported lengths), cancellation,
backpressure, deadline, upstream redirect/header policy and no-store/nosniff
success responses. No receive-pack retry/rollback claims are introduced here.

## Verification

`tests/git-policy.test.ts` covers the complete authentication/visibility/readiness
matrix across all four operations, identical denial bodies/headers, validation
ordering, Host/Git-Protocol/origin/path/query/method/type/encoding/length
rejection, opaque gzip, real credential-parser composition, expiry/revocation
freshness, repeated
primary row lookups, D1 failures and sanitized responses. Run:

```sh
npx tsx --test tests/git-policy.test.ts
npm run lint
npm run check
npm test
```
