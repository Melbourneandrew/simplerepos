# Public agent guidance

## Contract and ownership

`/llms.txt`, `/skill.md`, and `/SKILL.md` are direct public routes with identical
UTF-8 Markdown bodies. The uppercase alias does not redirect. GET returns 200,
`Content-Type: text/markdown; charset=utf-8`,
`Cache-Control: public, max-age=3600`, and `X-Content-Type-Options: nosniff`.
HEAD returns 200 with no body and the same application headers. No cookies,
request headers, browser session, credentials, D1, Artifacts, or tenant lookup
are consulted. Framework/edge-managed headers may be added by deployment; the
hosted test must confirm their behavior. These public routes must remain outside
Cloudflare Access (only the browser auth callback is Access-protected).

The one-hour cache is intentionally not immutable: guidance may change between
releases. Route handlers opt into static GET generation with `force-static`;
HEAD uses the same response helper. The uppercase route lives under the
URL-transparent `(guidance-alias)` route group to avoid TypeScript case-only
filename collisions with `skill.md/route.ts`. Next route handlers do not participate in
the root page layout, whose dynamic rendering policy remains unchanged.

Only `src/modules/guidance`, the three route entry points, its tests, and this
document are owned here. Live UI/account wiring, shared navigation, production
activation and hosted acceptance belong to the parent integration. Account and
About links anticipate that integration; those pages do not exist at this
branch's baseline. The guidance explicitly preserves the readiness caveat until
hosted checks pass. Publishing this guidance does **not** publish the private
application source or authorize access to any repository.

## One authored source, no runtime filesystem

Edit **only** `src/modules/guidance/simplerepos/SKILL.md`. This is the canonical
Markdown file, with a parent folder matching the Skill name `simplerepos`.
The module-local generator validates lossless UTF-8 without BOM and serializes
the complete source as a generated TypeScript string. It preserves every byte,
including newlines; there is no per-route wrapper, frontmatter stripping, or
content negotiation.

Prepare and verify a guidance change before building:

```sh
npx tsx src/modules/guidance/generate.ts
npx tsx src/modules/guidance/generate.ts --check
npx tsx --test tests/guidance.test.ts
npm run lint
npm run check
npm test
npm run build:worker
```

Commit the Markdown and `document.generated.ts` together. The standard test
suite checks generated-file drift and compares every route's exact bytes and
SHA-256 against the authored file. No package scripts, bundler loader, shared
configuration, or dependencies are changed. Generation is an explicit build
preparation step, not an automatic install/build hook; run tests before release.
A bare build without the drift check can serve stale generated content if an
editor forgets regeneration. This is deliberate to avoid uncoordinated shared
build changes. The deployed module imports only the generated constant and
uses native `Response`; the generator's Node filesystem code never enters the
route runtime. Static GET output is produced by Next during the Worker build.

## Primary-spec review and deliberate trade-off

Fetched and reviewed on **2026-11-25**:

- [llms.txt primary proposal](https://llmstxt.org/): the page identifies itself
  as **v2**, modified August 10, 2026. It prescribes optional BOM, then an H1
  (the only required section), optional blockquote/other non-heading detail,
  then H2 file-link lists. It is not the older v1 proposal.
- [Agent Skills primary specification](https://agentskills.io/specification):
  a skill directory requires `SKILL.md` with YAML frontmatter containing `name`
  and `description`, followed by Markdown. Name is 1–64 lowercase alphanumeric/
  hyphen characters, no leading/trailing/consecutive hyphens, and must match the
  parent folder. Description is nonempty, at most 1024 characters, and says what
  the skill does and when to use it.
- Installed Next.js docs: `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md`
  and `01-app/03-api-reference/03-file-conventions/route.md`: native responses,
  explicit HEAD support, uncached defaults, `force-static` GET opt-in, and no
  layout participation. No framework conventions were inferred from an older
  Next release.

**Conflict:** Skill YAML must precede the Markdown body, whereas llms.txt v2
expects the H1 first after an optional BOM. Strict parsers may therefore reject
this `/llms.txt` as nonconforming. We do not claim strict llms.txt compliance.
The explicit user requirement for byte-identical files wins: all paths serve
the Skill frontmatter followed by the same H1, blockquote, detailed instructions,
and H2 link lists (including Optional). Separate bodies, stripping YAML from
llms.txt, or redirecting the uppercase alias would violate that requirement.

Install into the agent's supported skill root as **`simplerepos/SKILL.md`**;
the guidance includes a token-free HTTPS download command and instructs users
to review it and follow their agent's discovery rules. No source-code license
or public-source distribution is implied.

## Content and safety

Guidance uses only `https://simplerepos.melbourneandrew.com` for first-party
links. The future social-image-only hostname is intentionally absent. Examples
use OWNER/REPOSITORY placeholders, never actual tenant identifiers. It covers
browser OTP versus Git HTTP Basic username/application-token authentication,
30-day owner-wide tokens, anonymous public reads, rejecting supplied invalid
credentials, token-free clone URLs, ordinary clone/fetch/push, account/new/About
links, quotas, 10 MiB push requests, the 60-second whole-exchange deadline, and
uncertain-push ref inspection rather than blind replay. These contracts were
checked against the auth, credentials, Git policy, exchange and initialization
implementation/docs, not against a working production deployment.

Tests prove handler-level status, header and byte equality, empty HEAD parity,
source drift, UTF-8, frontmatter/name/description, canonical links and runtime
import isolation. Build and local HTTP smoke checks add framework evidence;
neither proves Cloudflare Access exclusions, deployed cache/encoding behavior,
UI readiness, or real hosted Git. Parent-owned hosted acceptance must compare
GET bodies/hashes and HEAD headers for all three URLs anonymously and with
irrelevant cookies/invalid Authorization headers, check no Set-Cookie/redirect,
and check live service links after deployment. Remove the readiness caveat only
in coordination with those gates, not merely because static guidance builds.

## Local verification evidence (2026-11-25)

- `npm ci` completed with the locked dependency graph; manifests unchanged.
- `npm run lint` and `npm run check` passed.
- `npx tsx --test tests/guidance.test.ts`: 10/10 passed.
- `npm test`: 118/118 passed (the separate database suite was not needed for
  this database-free change and was not run).
- `npm run build:worker` passed; Next classified all three guidance URLs as
  static (`○`). OpenNext emitted duplicate-key `expected` warnings from bundled
  Effect code; no guidance build errors occurred.
- A built Next server on loopback port 3217 returned exact source bytes for
  all three GET URLs, tested anonymously and with irrelevant Cookie plus invalid
  Basic Authorization. All six GET/HEAD pairs returned 200, empty HEAD bodies,
  equal Content-Type/Cache-Control/nosniff/Content-Length/ETag headers, and no
  Set-Cookie or Location. Cache-Control remained `public, max-age=3600`.
- Canonical document: 5,576 bytes, SHA-256
  `7903f832d2d30bdef28a85fcda6329c1b45710d8b0f5176d9d523d8cbf3d390a`.

These are local build/framework checks, not a deployed Worker or live-account
acceptance result. The checksum is evidence for this revision, not a hardcoded
protocol value; source edits should change it consistently across all paths.
