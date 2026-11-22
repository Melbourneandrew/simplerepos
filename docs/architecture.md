# System design — work in progress

## Product boundary

Personal namespaces, public/private repositories, Git over HTTPS, a code browser, rendered READMEs, branches, and commit history. No CI/CD, issues, projects, feeds, or pull requests. The source of this service itself is hosted on GitHub while the product is developed.

## Runtime

Next.js renders every route dynamically through OpenNext on Cloudflare Workers. Feature modules expose Effect services; `app/` binds framework requests to those services. Framework redirects occur outside Effect programs so Next.js control-flow exceptions are not swallowed. Drizzle handles D1 queries and migrations.

## Storage

Artifacts stores Git objects and refs. D1 stores accounts, immutable Access subject mappings, unique normalized usernames, repository metadata, visibility, provisioning status, hashed application sessions, and hashed Git personal tokens. Repo-scoped Artifacts tokens are never returned to clients. SQL queries enforce visibility before retrieving Git content.

The existing Drizzle repository store supports permission-filtered lookups, but it is not connected to preview pages. Sample data is isolated in `modules/repositories/data/fixtures.ts`; preview mutations use HTTP-only cookies and must not be repurposed for authentication.

## Proposed request flow

1. `GET /login` navigates to an Access-protected `/auth/callback`. Verify issuer, audience, expiry, signature, and human identity claims using Cloudflare's JWKS. Use the stable subject, not email, as the identity key.
2. Issue an opaque application session, store only its hash in D1, and set an HttpOnly, Secure, SameSite=Lax cookie. This session lets the app enforce private repository permissions without putting public paths behind Access.
3. New accounts choose a normalized unique username. Reserved route names are excluded. No password database.
4. Repository creation inserts a `creating` row to reserve the owner/name, provisions Artifacts under an opaque immutable ID, then marks it `ready`. Retry/reconcile incomplete rows; never expose unready repositories. Avoid creating duplicate Artifacts repositories after an ambiguous timeout.
5. Repository pages authorize via D1, read refs and commit/tree/blob data using a disposable Artifacts capability, and render on the server. README Markdown must disable raw HTML or sanitize it; file contents are rendered as escaped text. Use bounded reads and immutable SHA references to prevent branch changes halfway through traversal.
6. `/{owner}/{repo}.git/info/refs` and smart-HTTP POST endpoints go through an explicit method/service allowlist. Public upload-pack may be anonymous. Private upload-pack and all receive-pack require a valid application Git token and owner permission. Unknown and unauthorized repositories return indistinguishable not-found responses; missing Git credentials receive an appropriate Basic challenge.
7. Mint a short-lived read/write Artifacts token after authorization, use the exact remote returned by Artifacts, replace client Authorization and cookies, and stream the request and response. Do not forward upstream redirects or cache private responses. Preserve Git protocol and content negotiation headers. Never buffer pack files in memory.
8. List branches using smart-HTTP ref advertisement if the binding does not expose refs. `modules/git/protocol.ts` parses length-prefixed packets by byte length, including UTF-8 branch names.

## Before live use

- Implement callback, session expiry/rotation/logout, account onboarding, and revocable scoped application Git tokens.
- Connect Effect live layers to Drizzle and Artifacts; keep browser fixtures out of live behavior.
- Add same-origin/CSRF controls to mutations; rely on verified identity for every permission check.
- Enforce quotas and bounded source/README reads, paginate history, and handle binary files, symlinks, submodules, empty repositories, unusual refs, and missing paths.
- Run real integration checks: push, clone, fetch, private denial, cross-account denial, token expiry/revocation, and visibility changes.
- Confirm end-user Access eligibility and Cloudflare pricing against the intended public signup model.

## Primary references

- https://developers.cloudflare.com/artifacts/api/workers-binding/
- https://developers.cloudflare.com/artifacts/api/git-protocol/
- https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
- https://opennext.js.org/cloudflare/get-started
- https://orm.drizzle.team/docs/get-started/d1-new
- https://github.com/Effect-TS/effect/blob/effect%404.1.5/LLMS.md
