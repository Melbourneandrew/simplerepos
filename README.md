# SimpleRepos

A deliberately small Git hosting service: repositories, code, branches, commits, and READMEs.

## Reproducible development setup

Validated on **Node 24.22.2 and npm 11.19.1**. Use `nvm install && nvm use` where nvm is available, or install the declared runtime with your preferred manager. `package.json` permits compatible Node 24/npm 11 updates at or above those tested versions; `.npmrc` enforces the engine ranges. `packageManager` records the exact npm baseline, not an automatic installer. These versions govern development/build tooling; production executes in Workers/workerd under the declared compatibility date, not in a Node server.

Use `npm ci`, not `npm install`, for a checkout. The lockfile fixes resolved dependencies. Former floating tags now use patch-compatible ranges for JOSE, tsx, TypeScript and Wrangler based on the successful lockfile; Node typings deliberately track Node 24 instead of the previous Node 26 typings. Existing compatible ranges are retained. Upgrade dependencies intentionally, review manifest and lockfile together, and rerun the checks below.

This is one private ESM TypeScript application, not a monorepo. `src/app/` stays thin; feature-owned `src/modules/` contains Effect v4 services, typed errors, validation and external adapters. Live and test layers share contracts. Next redirects/not-found control flow stays outside Effect recovery. Drizzle owns schema/migrations. No tenant CI or new infrastructure is part of setup.

## Live application integration

The directory, account, verified-proof signup, private-default repository creation, repository browser, safe README rendering, branches, history and raw downloads use the primary-session/domain services. Preview fixtures and cookie-backed sample repositories have been removed. Missing dependencies produce explicit unavailable states, never sample identities.

Application pages are dynamically server-rendered. Interaction uses server actions, native forms, links and native details elements. The compact shared shell includes combined About/system-design content. Public `/llms.txt`, `/skill.md` and `/SKILL.md` serve identical static guidance. Open Graph/Twitter use Andrew's exact approved PNG; functional links remain on the initial first-party host.

[Persistence](docs/persistence.md), [browser identity](docs/auth.md), [repository reads](docs/repositories.md), [Git policy](docs/git-policy.md), [streaming exchange](docs/git-exchange.md) and [first-push initialization](docs/git-initialization.md) describe implemented contracts. Native Git integration uses local primary D1 and disposable Git storage. See the [release handoff](docs/release-handoff.md) for local Worker HTTP checks, the immutable release procedure and remaining hosted gates. Local verification is not hosted readiness.

## Stack and layout

- Next.js App Router, TypeScript, React Server Components.
- OpenNext adapter for Cloudflare Workers.
- Effect 4.1.5: schema validation, typed domain errors, service layers, tracing boundaries.
- Drizzle ORM: SQLite/D1 schema, generated migration, permission-filtered repository lookup.
- Biome: formatting, imports, recommended lint rules, no explicit `any`.

```text
src/
  app/                       Next.js routes and framework entry points
  modules/
    auth/                    Access verification, onboarding/session flow and HTTP boundary
    database/                Drizzle schema, D1 client, Effect repository store
    git/                     Git credentials, HTTP policy/exchange and durable initialization
    layout/                  Shared page shell
    repositories/
      components/            Repository browser and listing
      data/                  Explicit preview fixtures
      domain/                Effect schemas and domain rules
      server/                Effect service, queries, and server actions
    shared/                  shadcn components and shared utilities
```

## Checks

```sh
npm ci
npm run types
npm run lint
npm run check
npm test
npm run db:local
npm run test:db
npm run build:worker
```

`npm run check` runs `next typegen` first so a clean checkout does not depend on a previous Next build. Next manages the ignored `next-env.d.ts` and `.next` route types. Strict type checking and bundler resolution remain enabled; do not bypass build errors.

`npm run types` regenerates the committed `worker-configuration.d.ts` from `wrangler.jsonc` and the locked Wrangler/workerd version. Commit binding/type changes together, never edit the generated file manually, and review its diff for environment-specific declarations. `npm run types -- --check` checks for drift. The types script disables inference from the generated main module, so its output is identical before and after a Worker build; this app does not use Worker entrypoint RPC inference. Keep the `2026-11-21` compatibility date and `nodejs_compat` until deliberately reviewed. The existing OpenNext config and assets binding remain unchanged.

`npm run db:local` applies committed migrations to local `.wrangler` state only. `npm run test:db` applies them twice to a temporary local D1 database, proves data preservation and default/unique/check/foreign-key constraints, then removes only that temporary state. It never selects remote D1 and needs no Cloudflare API credentials. The suite also checks atomic admission, concurrent replay, expiry/revocation, primary authorization reads and repository recovery. See [persistence boundaries and migration recovery](docs/persistence.md). This is not proof that the live identity or Git HTTP layers are connected.

`npm run db:generate` derives SQL and migration metadata from `src/modules/database/schema.ts`; commit SQL and `drizzle/meta/` together. Do not rewrite a migration already applied to an environment. A no-change generation should produce no diff. On migration failure, inspect the error and migration history before retrying; never reset shared or production data to make a test pass.

`npm run build:worker` builds the actual OpenNext Cloudflare Worker. Every application route should be marked `ƒ` (server-rendered on demand). `npm run format` formats and fixes safe lint findings. `npm run db:generate` regenerates SQL from the Drizzle schema; `npm run db:local` applies it to local D1.

## Cloudflare deployment setup

Follow the reviewed [release handoff](docs/release-handoff.md), not a generic deploy command. The checked-in account, D1 database, Artifacts namespace and callback-only Access app are the approved first-party resources. Migrations 0000–0003 have been applied with a Wrangler-compatible ledger; check it rather than replaying SQL manually.

The checked-in configuration stages without routes, workers.dev or preview URLs. The custom Worker entry enforces the canonical origin before Next or assets. Initial upload and hostname activation are separate operations. Andrew uses his existing locally authenticated Wrangler session; no OAuth token transfer is needed. Active Workers Paid and Zero Trust Teams Free Base were independently confirmed by the user from the matching account's Billing > Subscriptions dashboard. Effective Access capacity, finite-capacity acceptance and real uninvited OTP signup remain separate readiness checks; no upgrades are authorized.

### Local configuration versus production

Use the local Worker instructions in the handoff for actual runtime/binding checks. Local D1 is emulated; neither `npm run dev` nor Worker preview proves hosted Access or Artifacts behavior. Do not enable remote bindings merely to make local checks pass.

Next loads root `.env*` files; Wrangler loads local `.dev.vars*` or supported environment files. Both families are ignored, with only explicit sanitized `.example` files eligible for tracking. Do not place credentials in `NEXT_PUBLIC_*`, which Next embeds in browser bundles. Keep local variables separate from each production environment; `.dev.vars` is not a production secret store. Configure production bindings/non-secret vars in the authorized destination, and store any required production secrets through Cloudflare's secret mechanism or the platform secret store. Never put secrets in source, remote URLs, logs or generated declarations.

Remote migrations and deployment are explicit operational actions after target-account verification. They are never part of install or local checks. The production canonical origin is `https://simplrepos.com`. The exact previous hostname remains a Git compatibility endpoint and redirects safe browser GET links. Keep the source private; domain approval does not authorize source publication. The coordinator stages both custom domains and the same Access callback app using [the release handoff](docs/release-handoff.md).

Open signup uses callback-only Access email OTP with an Allow/Include Login Methods policy, not invitations, account membership or Bypass. Public pages, guidance and Git remain outside Access. Hosted owner/non-owner, OTP and provider checks must pass before readiness is declared.

### Reviewed design source

Preserve the [reviewed src-only design patch](https://factory.8090.ai/project/03b7c559-b811-4354-8130-94e0a3fc496b/knowledge-base/361908dc-0efd-406b-a2fa-53a0e25b4f86) against `04b879b` and the [chronological design requests](https://factory.8090.ai/project/03b7c559-b811-4354-8130-94e0a3fc496b/knowledge-base/3e50a44d-b263-430c-a90c-5f2456a878d0). The patch includes About/Account, compact shared navigation, owner/name rows and the full-height footer. The integrated application preserves the approved compact layout while replacing preview behavior with live services.

Durable setup decisions are recorded in [Deployment and Readiness](https://factory.8090.ai/project/03b7c559-b811-4354-8130-94e0a3fc496b/blueprints/f6a98006-b6fe-422a-adb5-3f84f8c550d4) and [Browser Application and Server Rendering](https://factory.8090.ai/project/03b7c559-b811-4354-8130-94e0a3fc496b/blueprints/9bc8d2da-a3b5-4b7d-93ee-e36aafcee50a). Implementation and local verification are separate from staging, hostname activation and hosted readiness.

## Agent references

See [AGENTS.md](AGENTS.md) for source-first Effect guidance and local conventions. The local Effect reference checkout is pinned to the installed package tag and excluded through `.git/info/exclude`; it is not vendored into the application or pushed to GitHub.

Skills consulted: [Next.js best practices](https://skills.sh/vercel-labs/openreview/next-best-practices), [Vercel React best practices](https://skills.sh/vercel-labs/agent-skills/vercel-react-best-practices), [Web Design Guidelines](https://skills.sh/vercel-labs/agent-skills/web-design-guidelines), and [Effect TS](https://skills.sh/joelhooks/effectts-skills/effect-ts). The Effect skill contains older API spellings; the version-matched official Effect `LLMS.md` takes precedence.
