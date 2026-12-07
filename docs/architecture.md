# System design

## Product boundary

Personal namespaces, public/private repositories, Git over HTTPS, a code browser, rendered READMEs, branches, and commit history. No CI/CD, issues, projects, feeds, or pull requests. The source of this service itself is hosted on GitHub while the product is developed.

## Runtime

Next.js renders every route dynamically through OpenNext on Cloudflare Workers. Feature modules expose Effect services; `app/` binds framework requests to those services. Framework redirects occur outside Effect programs so Next.js control-flow exceptions are not swallowed. Drizzle handles D1 queries and migrations.

## Storage

Artifacts stores Git objects and refs. D1 stores accounts, immutable Access subject mappings, unique normalized usernames, repository metadata, visibility, provisioning status, hashed application sessions, and hashed Git personal tokens. Repo-scoped Artifacts tokens are never returned to clients. SQL queries enforce visibility before retrieving Git content.

Browser pages and mutations use primary D1 authorization and live read/creation/credential services. Preview fixtures have been removed. A Worker wrapper enforces canonical HTTPS origin and private/no-store application responses before OpenNext; public guidance has explicit public caching.

## Implemented request flow

1. `GET /login` navigates to an Access-protected `/auth/callback`. Verify issuer, audience, expiry, signature, and human identity claims using Cloudflare's JWKS. Use the stable subject, not email, as the identity key.
2. Issue an opaque application session, store only its hash in D1, and set an HttpOnly, Secure, SameSite=Lax cookie. This session lets the app enforce private repository permissions without putting public paths behind Access.
3. New accounts choose a normalized unique username. Reserved route names are excluded. No password database.
4. Repository creation inserts a `creating` row to reserve the owner/name, provisions Artifacts under an opaque immutable ID, then marks it `ready`. Retry/reconcile incomplete rows; never expose unready repositories. Avoid creating duplicate Artifacts repositories after an ambiguous timeout.
5. Repository pages authorize via D1 and verify a disposable Artifacts capability before any object-cache lookup. Branches resolve freshly through a complete, validated exact ref advertisement; pinned views skip resolution. Bounded public-only immutable commit/tree/blob reuse never caches authorization, private content or pages. See [public object cache](public-object-cache.md). Pages render on the server. README Markdown must disable raw HTML or sanitize it; file contents are rendered as escaped text. Use bounded reads and immutable SHA references to prevent branch changes halfway through traversal.
6. `/{owner}/{repo}.git/info/refs` and smart-HTTP POST endpoints go through an explicit method/service allowlist. Public upload-pack may be anonymous. Private upload-pack and all receive-pack require a valid application Git token and owner permission. Unknown and unauthorized repositories return indistinguishable not-found responses; missing Git credentials receive an appropriate Basic challenge.
7. Mint a short-lived read/write Artifacts token after authorization, use the exact remote returned by Artifacts, replace client Authorization and cookies, and stream the request and response. Do not forward upstream redirects or cache private responses. Preserve Git protocol and content negotiation headers. Never buffer pack files in memory.
8. Show full branch lists on explicit demand using smart-HTTP ref advertisement. Default/named-branch selection also uses one exact advertisement because native short-name log resolution cannot distinguish branches from tags/hashes. Pinned browsing never mints a discovery token. `modules/git/protocol.ts` parses length-prefixed packets by byte length, including UTF-8 branch names.

## Release boundary

Account/session lifecycle, same-origin mutation controls, quotas, immutable bounded reads and streaming Git exchange are implemented. Git tokens are owner-wide application credentials, not per-repository user tokens; only internal provider tokens are repository-scoped. Sessions expire on a fixed seven-day deadline, without sliding renewal.

See [release handoff](release-handoff.md) for the no-route first deployment, configured resources, source/version evidence and separate activation gate. Real hosted uninvited OTP, owner/non-owner privacy, Git operations, credential expiry/revocation and provider allocation/isolation remain required. Local seeded sessions are not evidence of hosted OTP. Account subscriptions have user-verified dashboard evidence; finite seat capacity and existing account-wide occupants are separate considerations. No billing changes or public-source distribution are part of this release.

## Primary references

- https://developers.cloudflare.com/artifacts/api/workers-binding/
- https://developers.cloudflare.com/artifacts/api/git-protocol/
- https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
- https://opennext.js.org/cloudflare/get-started
- https://orm.drizzle.team/docs/get-started/d1-new
- https://github.com/Effect-TS/effect/blob/effect%404.1.5/LLMS.md
