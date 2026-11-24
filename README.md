# SimpleRepos

A deliberately small Git hosting service: repositories, code, branches, commits, and READMEs.

## Reproducible development setup

Validated on **Node 24.22.2 and npm 11.19.1**. Use `nvm install && nvm use` where nvm is available, or install the declared runtime with your preferred manager. `package.json` permits compatible Node 24/npm 11 updates at or above those tested versions; `.npmrc` enforces the engine ranges. `packageManager` records the exact npm baseline, not an automatic installer. These versions govern development/build tooling; production executes in Workers/workerd under the declared compatibility date, not in a Node server.

Use `npm ci`, not `npm install`, for a checkout. The lockfile fixes resolved dependencies. Former floating tags now use patch-compatible ranges for JOSE, tsx, TypeScript and Wrangler based on the successful lockfile; Node typings deliberately track Node 24 instead of the previous Node 26 typings. Existing compatible ranges are retained. Upgrade dependencies intentionally, review manifest and lockfile together, and rerun the checks below.

This is one private ESM TypeScript application, not a monorepo. `src/app/` stays thin; feature-owned `src/modules/` contains Effect v4 services, typed errors, validation and external adapters. Live and test layers share contracts. Next redirects/not-found control flow stays outside Effect recovery. Drizzle owns schema/migrations. No tenant CI or new infrastructure is part of setup.

## UI prototype

```sh
npm ci
npm run dev
```

Open [the repository preview](http://localhost:3000/andrew/simplerepos) or [the repository list](http://localhost:3000).

The prototype is intentionally **sample data only**. Browsing, search, branch navigation, commit metadata, raw file views, username setup, and repository creation forms work. Preview repositories are stored in an HTTP-only cookie for one day. Branches share sample contents. Private badges are design examples, not an access control boundary. These preview views are not connected to the live identity/repository services. Clone examples use `git.example.com` and do not work yet.

All routes are dynamically server-rendered. Application interaction uses server actions, native forms, links, and native details elements. The UI uses shadcn components, a GitHub-style system font stack, and a restrained dark layout inspired by macrogrants.com.

## Backend integration progress

Primary-D1 persistence, browser identity and the repository backend have isolated tests. [Persistence boundaries](docs/persistence.md), [browser identity](docs/auth.md) and [repository storage/reads](docs/repositories.md) describe their contracts and recovery. Repository provisioning, permission-filtered directories and immutable content/raw/history reads are implemented; the preview views are not yet wired to them. [Git HTTP policy](docs/git-policy.md), [streaming exchange](docs/git-exchange.md), and [durable first-push initialization](docs/git-initialization.md) are implemented and wired to Smart HTTP routes. Native Git clone/fetch/push is tested through the adapter with primary local D1 and disposable Git storage. Live UI wiring, Access/resources and hosted verification remain unfinished. Backend test success is not a ready Git host.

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

The Worker build is validated, but no production infrastructure is provisioned by this prototype.

1. Create a D1 database named `simplerepos`; replace the placeholder database ID in `wrangler.jsonc`.
2. Create an Artifacts namespace named `simplerepos` in your Cloudflare account. Artifacts requires the Workers Paid plan.
3. Apply Drizzle-generated migrations with `npx wrangler d1 migrations apply DB --remote`.
4. Configure Cloudflare Access for `/auth/callback`, with the approved invitation-free verified-email OTP Allow policy. Set `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` for JWT validation. Do not put the entire hostname behind Access: that would block public repositories and ordinary Git clients.
5. Finish the live UI integrations and hosted checks described in [the architecture](docs/architecture.md) before treating this as a live Git hosting service.
6. Build and deploy with `npm run deploy` after the live integration is ready.

### Local configuration versus production

The checked-in D1 UUID is an explicit placeholder and the empty Access vars do not configure live login. Local D1 commands are emulated; `npm run dev` is the sample-data Next preview. `npm run preview` builds and runs the Worker runtime, but neither local preview proves production Access or Artifacts eligibility. Do not enable remote bindings merely to make local checks pass.

Next loads root `.env*` files; Wrangler loads local `.dev.vars*` or supported environment files. Both families are ignored, with only explicit sanitized `.example` files eligible for tracking. Do not place credentials in `NEXT_PUBLIC_*`, which Next embeds in browser bundles. Keep local variables separate from each production environment; `.dev.vars` is not a production secret store. Configure production bindings/non-secret vars in the authorized destination, and store any required production secrets through Cloudflare's secret mechanism or the platform secret store. Never put secrets in source, remote URLs, logs or generated declarations.

Remote migrations (`npx wrangler d1 migrations apply DB --remote`) and `npm run deploy` are explicit operational actions only after target-account/resource verification and approval. They are not part of install or local checks. The first-party canonical origin is `https://simplerepos.melbourneandrew.com`; this setup PR does not provision or attach it. Keep the source private: no public-source deployment button is available until Andrew separately approves its distribution.

Open signup is intended: the callback-only Access application uses email One-time PIN with an **Allow / Include Login Methods: One-time PIN** policy, not Bypass, an invitation list or account membership. Verify actual plan, seats/usage, public-signup eligibility and Workers Paid/Artifacts entitlement before activation; escalate billing changes to Andrew. Test an uninvited first-time email identity. Application authentication, ownership and quotas remain required; this setup does not implement those live features.

### Reviewed design source

Preserve the [reviewed src-only design patch](https://factory.8090.ai/project/03b7c559-b811-4354-8130-94e0a3fc496b/knowledge-base/361908dc-0efd-406b-a2fa-53a0e25b4f86) against `04b879b` and the [chronological design requests](https://factory.8090.ai/project/03b7c559-b811-4354-8130-94e0a3fc496b/knowledge-base/3e50a44d-b263-430c-a90c-5f2456a878d0). The patch includes About/Account, compact shared navigation, owner/name rows and the full-height footer. It is not applied by this setup milestone; replace its preview behavior when integrating live services, not its approved layout.

Durable setup decisions are recorded in [Deployment and Readiness](https://factory.8090.ai/project/03b7c559-b811-4354-8130-94e0a3fc496b/blueprints/f6a98006-b6fe-422a-adb5-3f84f8c550d4) and [Browser Application and Server Rendering](https://factory.8090.ai/project/03b7c559-b811-4354-8130-94e0a3fc496b/blueprints/9bc8d2da-a3b5-4b7d-93ee-e36aafcee50a). This repository remains a prototype until the separate live work orders and hosted checks are complete.

## Agent references

See [AGENTS.md](AGENTS.md) for source-first Effect guidance and local conventions. The local Effect reference checkout is pinned to the installed package tag and excluded through `.git/info/exclude`; it is not vendored into the application or pushed to GitHub.

Skills consulted: [Next.js best practices](https://skills.sh/vercel-labs/openreview/next-best-practices), [Vercel React best practices](https://skills.sh/vercel-labs/agent-skills/vercel-react-best-practices), [Web Design Guidelines](https://skills.sh/vercel-labs/agent-skills/web-design-guidelines), and [Effect TS](https://skills.sh/joelhooks/effectts-skills/effect-ts). The Effect skill contains older API spellings; the version-matched official Effect `LLMS.md` takes precedence.
