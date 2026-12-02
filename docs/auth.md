# Browser identity backend

The auth backend is implemented separately from view integration. It does not use preview cookies or sample identities. Production activation still requires the real callback-only Access application, OTP policy and audience, dedicated D1, canonical hostname and hosted verification.

## Configuration and trust

`CANONICAL_ORIGIN` is a lowercase HTTPS origin without port/path/query. `ACCESS_TEAM_DOMAIN` identifies the verified installation's Cloudflare Access organization. `ACCESS_AUD` must be the callback application's actual audience. Missing or invalid configuration fails unavailable; it never enables demo authentication. Wrangler owns generated bindings; `src/cloudflare-env.d.ts` connects them to OpenNext's global environment extension point.

The Worker validates signed RS256 Access assertions against trusted issuer JWKS, audience and expiry, requiring nonempty human subject/email and application-token type. Email verification derives from the configured OTP policy, not a generic `email_verified` claim or forwarded email header. JWKS network failures remain unavailable rather than false authentication denials. Cached public signing keys do not cache authorization: browser access uses primary-D1 session/expiry/revocation reads.

## Exchanges

- Same-origin `POST /auth/start` creates a five-minute opaque login intent and redirects to the callback with matching state. The intent digest is stored in D1; it can be consumed once. Each start removes at most 64 expired rows from each of the intent, proof and session tables in a bounded cleanup batch before a single conditional insertion enforces an installation budget of 1,000 outstanding intents. Saturation returns a retryable busy result without another row. This bounds transient storage without restricting account eligibility; it is not a monetary-spend cap or a substitute for edge abuse controls.
- `GET /auth/callback` requires the cookie/state pair, unexpired intent and signed human assertion. A returning identity receives a new seven-day owner session. An unregistered identity receives a five-minute restricted onboarding proof, not owner access.
- Same-origin URL-encoded `POST /auth/complete` validates the canonical username and atomically admits/claims the account, consumes the proof and inserts its session. Correctable name errors retain the proof. Concurrent submissions converge on one account and one session per proof. A consumed proof cannot mint another session. If the original cookie response was lost, a new verified login restores the account without charging account admission again.
- Same-origin `POST /auth/logout` acknowledges success only after durable session invalidation and clears the browser credentials. Git credentials are independent.

All browser credentials use `__Host-` Secure/HttpOnly/SameSite=Lax cookies with root path and no Domain. Secrets are generated before persistence and returned only after acknowledged writes; D1 stores digests. Responses are private/no-store and nosniff. The outer Worker response boundary uses `same-origin` referrer policy for HTML documents so native browser form POSTs retain the canonical Origin; cross-origin requests still omit Referer. Non-HTML responses, including auth redirects containing callback state, retain `no-referrer`. Exact-Origin checks remain mandatory; missing, null, and foreign Origins are rejected. Do not log assertions, cookie values or callback state URLs. The completion form is bounded to 4 KiB of actual UTF-8 body bytes; identity is never read from its fields.

The tests use signed disposable local JWKS fixtures and isolated local D1 with remote bindings disabled. They are not evidence of a live Cloudflare Access policy or public-signup seat eligibility. The UI and installation-wide alternate-host checks are subsequent integration work; these auth endpoints already reject a noncanonical origin.

## Native browser regression

After `npm ci` and `npm run build:worker`, use a fresh disposable local D1 directory:

```sh
npx playwright install chromium
STATE=$(mktemp -d /tmp/simplerepos-local-native-XXXXXX)
npx wrangler d1 migrations apply DB --local --persist-to "$STATE"
npx wrangler dev --local --ip 127.0.0.1 --port 8789 --local-protocol https --persist-to "$STATE"
# In a second terminal, use the exact STATE path above:
npx tsx tests/http/check-native-forms.ts "$STATE" 8789
# Stop Wrangler, then remove only that disposable STATE directory.
```

Chromium maps the canonical hostname to loopback (including its port), disables proxies,
and blocks external requests. The test disables JavaScript and clicks actual rendered forms:
login, signup completion using a local seeded verification proof, credential issuance/revocation,
repository-name validation and sign-out. Positive requests never inject an Origin header.
A negative control serves the real login document with the old policy and proves `Origin: null`
receives 403. Explicit missing/null/foreign-Origin probes target loopback only. Auth callback
navigation is intercepted locally; this is **not** Access OTP or hosted Git acceptance evidence.

## Google alongside email OTP

The [staged chooser runbook](google-access-chooser.md) owns the exact configuration prerequisites,
hosted verification matrix and rollback. Google presentation defaults off. Once explicitly verified,
the one native action advertises email or Google and uses Access's provider chooser; it never passes
a provider-selection hint as identity evidence. Identity lookup remains verified issuer plus subject.
Distinct-subject linking remains unavailable; email matching does not transfer an account.

## Canonical domain and legacy boundary

Browser authentication uses `https://simplrepos.com` only. The outer Worker rejects
legacy auth/callback and mutation requests instead of replaying them. The previous
host is a Git-only execution alias plus safe browser GET redirects, not a second
browser origin. Host-only cookies are not migrated; restart sign-in on the canonical
host. Preserve Access app/issuer/audience and verified issuer+subject identity. See
[the release handoff](release-handoff.md) for additive callback staging and rollback.
