# Git credential service integration

This is the credential-only partial delivery of WO-4. It does not implement HTTP
routes, repository authorization, challenges, upstream proxying, first-push default
initialization, account UI, or deployment readiness.

## API

Import from `src/modules/git/credentials.ts`:

- `makeGitCredentials(persistence, clock = Date.now)`: accepts the four existing
  credential persistence methods (exported `GitCredentialPersistence` type). The
  optional clock is a millisecond timestamp function, useful for tests.
- `GitCredentials`: Effect 4.1.5 `Context.Service`.
- `GitCredentials.layer(clock?)`: an Effect layer requiring `Persistence`. Compose
  with `Layer.provide(Persistence.layer(primaryD1Binding))`. Never supply a replica
  session for authentication or credential mutations.

Methods are lazy Effects:

| Method | Result | Failure channel |
| --- | --- | --- |
| `issue(ownerId: string \| undefined, requestKey: unknown)` | `GitCredentialIssue` discriminated by `created` | `GitCredentialError \| GitCredentialUnavailable` |
| `list(ownerId: string \| undefined)` | Safe credential metadata array, max 50 | `GitCredentialError \| GitCredentialUnavailable` |
| `revoke(ownerId: string \| undefined, credentialId: unknown)` | `void`, after durable acknowledgement | `GitCredentialError \| GitCredentialUnavailable` |
| `authenticate(authorization: string \| null)` | `GitAuthentication` | `GitCredentialUnavailable` only |

`ownerId` is an **internally trusted primary browser-session user ID**, not a username
or a field submitted by the browser. Caller-side session resolution and CSRF/origin
checks remain required at mutation entry points. Missing/empty owners fail with
`GitCredentialError.reason = "unauthorized"` before persistence access.

Request keys and revocation IDs accept 1–128 ASCII letters, digits, `_`, or `-`.
Generate a request key once per issuance intent (UUIDs work) and reuse it for a retry.
Invalid values fail with reason `request`. Keep request identifiers distinct from
application secrets. No label input is required; the name is always `Git HTTPS`.

Fresh issue results are `{ created: true, credential, secret }`. The secret is
`sr_` plus 64 lowercase hex digits from 32 cryptographically random bytes. Only its
SHA-256 digest is stored. The service returns it only after persistence acknowledges
a newly committed row. Replay results are `{ created: false, credential }` with **no
secret property**, even after revocation/expiry; discarded random material cannot be
used to authenticate. If acknowledgement/response is lost, use the same request key,
then list/revoke/reissue rather than attempting to retrieve the original secret.

Safe metadata preserves persistence's `id`, `name`, `createdAt` (database timestamp
string), `expiresAt` (milliseconds), and `revokedAt` (milliseconds or null). Derive
status from `revokedAt !== null`, otherwise `expiresAt <= now`, otherwise active.
Persistence sorts active credentials first and limits historical results to 50.
Its atomic rules remain authoritative: 10 active, 20 new issuances per UTC clock hour,
30-day lifetime, owner-bound replay, and owner-bound idempotent revocation. The service
does not retry writes or independently count quotas.

Management errors use reasons `unauthorized`, `request`, `not_found`,
`credential_active`, or `credential_rate`. D1 and crypto failures are sanitized
`GitCredentialUnavailable` instances, with no provider error, secret, or SQL details.
Do not claim a successful mutation on failure. Revocation of missing or other-owner
IDs is intentionally an acknowledged no-op, not existence disclosure.

## Transport handoff

`GitAuthentication` is exactly:

```ts
{ kind: "none" }
| { kind: "invalid" }
| { kind: "valid", userId: string, username: string }
```

- `none` means **only** an absent (`null`) Authorization header.
- `invalid` means any supplied malformed/unsupported header or an unknown,
  wrong-username, expired, revoked, or legacy-account credential. Never downgrade
  this result to an anonymous public read.
- `valid` includes only user ID and canonical username, not email or Access identity.
- `GitCredentialUnavailable` for a well-formed lookup is a retryable service failure,
  **not** an invalid credential/401/challenge/redirect.

Parsing accepts case-insensitive Basic scheme and ASCII canonical-format usernames
(3–39 characters, alphanumeric ends, interior alphanumeric/hyphen), folded to
lowercase without trimming. It bounds headers at 512 characters, requires canonical
padded standard base64, and validates the entire token. Controls, trailing newlines,
Unicode/whitespace usernames, extra colons, and combined multiple Authorization
values are invalid. Do not select one value from duplicate raw Authorization headers;
pass their combined value or reject duplicates at the entry point. No cookies or SSO
assertions participate in this service.

Parent transport work must still enforce the accepted repository denial matrix and
owner authorization for every operation, map invalid to uniform Basic challenges,
and sanitize unavailable as service errors. No HTTP status/body/realm policy is set
by this service.

## Verification

- `npx tsx --test tests/git-credentials.test.ts`: strict parsing and service behavior.
- `npx tsx --test tests/database/git-credentials.test.ts`: real local D1 migrations,
  concurrent replay/quota admission, digests, expiry/revocation, safe lists, owner
  isolation, legacy rejection, logout independence, and outage behavior.
- Project regression gates: `npm run lint`, `npm run check`, `npm test`,
  `npm run test:db`.

No new dependencies, persistence/schema/auth changes, protocol/transport changes,
configuration changes, or UI changes are included.
