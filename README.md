# SimpleRepos

A deliberately small Git hosting service: repositories, code, branches, commits, and READMEs.

## UI prototype

```sh
npm ci
npm run dev
```

Open [the repository preview](http://localhost:3000/andrew/simplerepos) or [the repository list](http://localhost:3000).

The prototype is intentionally **sample data only**. Browsing, search, branch navigation, commit metadata, raw file views, username setup, and repository creation forms work. Preview repositories are stored in an HTTP-only cookie for one day. Branches share sample contents. Private badges are design examples, not an access control boundary. Cloudflare login and Git transport are not connected. Clone examples use `git.example.com` and do not work yet.

All routes are dynamically server-rendered. Application interaction uses server actions, native forms, links, and native details elements. The UI uses shadcn components, a GitHub-style system font stack, and a restrained dark layout inspired by macrogrants.com.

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
    auth/server/             Cloudflare Access JWT verification primitives
    database/                Drizzle schema, D1 client, Effect repository store
    git/                     Smart HTTP route allowlist and ref packet parsing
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
npm run lint
npm run check
npm test
npm run build:worker
```

`npm run build:worker` builds the actual OpenNext Cloudflare Worker. Every application route should be marked `ƒ` (server-rendered on demand). `npm run format` formats and fixes safe lint findings. `npm run db:generate` regenerates SQL from the Drizzle schema; `npm run db:local` applies it to local D1.

## Cloudflare deployment setup

The Worker build is validated, but no production infrastructure is provisioned by this prototype.

1. Create a D1 database named `simplerepos`; replace the placeholder database ID in `wrangler.jsonc`.
2. Create an Artifacts namespace named `simplerepos` in your Cloudflare account. Artifacts requires the Workers Paid plan.
3. Apply Drizzle-generated migrations with `npx wrangler d1 migrations apply DB --remote`.
4. Configure Cloudflare Access for the future `/auth/callback` route, with an allowed identity-provider policy. Set `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` for JWT validation. Do not put the entire hostname behind Access: that would block public repositories and ordinary Git clients.
5. Implement the live adapters and session/token routes described in [the architecture](docs/architecture.md) before treating this as a live Git hosting service.
6. Build and deploy with `npm run deploy` after the live integration is ready.

Never store credentials in source, repository URLs, or logs. `.dev.vars` and `.env` are ignored.

## Agent references

See [AGENTS.md](AGENTS.md) for source-first Effect guidance and local conventions. The local Effect reference checkout is pinned to the installed package tag and excluded through `.git/info/exclude`; it is not vendored into the application or pushed to GitHub.

Skills consulted: [Next.js best practices](https://skills.sh/vercel-labs/openreview/next-best-practices), [Vercel React best practices](https://skills.sh/vercel-labs/agent-skills/vercel-react-best-practices), [Web Design Guidelines](https://skills.sh/vercel-labs/agent-skills/web-design-guidelines), and [Effect TS](https://skills.sh/joelhooks/effectts-skills/effect-ts). The Effect skill contains older API spellings; the version-matched official Effect `LLMS.md` takes precedence.
