<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project conventions

- Keep routes and framework entry points in `src/app`; feature behavior lives in `src/modules`.
- Render application pages dynamically on the server. Prefer server components, native HTML interactions, and server actions. No client data fetching or client state for navigation.
- Use shadcn primitives with a restrained dark layout. Preserve the system font stack and the narrow, rule-based design.
- Use Effect for domain validation, typed failures, service layers, and external-service orchestration. Use Drizzle for D1 schema and queries. Keep framework redirects outside Effect error recovery.
- Read the installed Effect version and the official version-matched source before Effect changes. A local source reference can be created with `git clone --depth 1 --filter=blob:none --branch effect@4.1.5 https://github.com/Effect-TS/effect.git .agent-sources/effect`. Add `.agent-sources/` to `.git/info/exclude`; do not commit the source mirror. Read its `LLMS.md` and relevant `ai-docs` examples. Official version-matched guidance overrides stale third-party skills.
- Current Effect APIs use `Context.Service` and `Schema.TaggedError`; do not copy outdated `ServiceMap` / `TaggedErrorClass` examples from skills.
- Preview data is not authentication. Do not imply that preview private badges, accounts, or remote URLs are real.
- Check changes with `npm run lint`, `npm run check`, and relevant tests. Run `npm run build:worker` for framework or deployment changes.

## Reproducible setup

- Use the Node/npm versions declared in `.nvmrc`, `package.json` and README. Install with `npm ci`; never replace lockfile review with a floating dependency tag.
- Keep one private ESM app, existing npm scripts, strict TypeScript and Biome conventions. Do not add tenant CI, monorepo infrastructure or install-time deployments.
- `wrangler.jsonc` owns Worker bindings and compatibility; regenerate `worker-configuration.d.ts` with `npm run types` and commit legitimate binding changes. Never hand-edit generated types or commit secret-specific declarations.
- Drizzle schema owns migrations. Commit generated SQL and `drizzle/meta` together; do not rewrite applied migrations. `npm run test:db` tests committed migrations against temporary local D1 and removes only its own state.
- `npm run check` first generates Next route types. Next owns the ignored `next-env.d.ts`; do not hand-edit it.
- Run the clean-install sequence in README, including local D1 checks and `build:worker`, for setup changes. Never use `--remote` for local tests. Missing production bindings/secrets are deployment gates, not a reason to add fake authentication.
