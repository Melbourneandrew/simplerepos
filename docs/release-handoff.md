# First-party release handoff

## Scope and identity

Run in Andrew's existing OAuth-authenticated local checkout. Do not export or copy tokens into Factory. Factory's `wrangler whoami` reports unauthenticated; Andrew separately confirmed a local authorized OAuth session. Confirm the local account before **every** remote stage:

```sh
npx wrangler whoami
```

The only permitted account is `e257374af7c5cd7179f4b237dd28c5c7`. The configured Worker is `simplerepos`; canonical origin is `https://simplerepos.melbourneandrew.com`. Stop if the account differs. Do not use `--temporary`, `wrangler login`, another account, permission grants, billing changes, public distribution, or the domain printed in the social image. The approved image is only artwork; all functional URLs remain first-party.

## Exact reviewed revision and build

The Factory handoff supplies the final merged full 40-character release SHA. Do not deploy a floating branch tip. Substitute that SHA once:

```sh
export RELEASE_SHA='<FULL_40_CHARACTER_REVIEWED_MERGE_SHA>'
git fetch origin main
git checkout --detach "$RELEASE_SHA"
test "$(git rev-parse HEAD)" = "$RELEASE_SHA"
test -z "$(git status --porcelain)"
node --version  # validated: 24.22.2 family, <25
npm --version   # validated: 11.19.1 family, <12
npm ci
npm run types
npm run lint
npm run check
npm test
npm run test:db
npm run build:worker
test -z "$(git status --porcelain)"
npx wrangler deploy --dry-run --outdir /tmp/simplerepos-release-dry-run
```

No production credentials are required for build or tests. The wrapper at `src/worker.ts` must remain the Wrangler entry point: it enforces the canonical host and no-store application responses. Assets run through the Worker first. Never upload `.open-next/worker.js` directly in place of the configured wrapper.

## Provisioned configuration

- D1 `simplerepos`: `73d5bbf9-0941-4af0-b427-fdfec7734567`.
- Artifacts namespace: `simplerepos`, account as above.
- Callback-only Access app: `c53bc8a5-db75-4fbe-89f4-55736e4b9fca`.
- OTP Allow policy: `04ec96bf-a02b-4660-b23b-f00ff62f3494`.
- Audience: `df2d7f0bd8d9658fd7e82bcd602b567afeb0a79df4127f9e28f2b7964ba21c51`.
- Existing OTP provider: `ad477416-bb0c-47ef-9924-f41934823816`.
- Access team: `black-meadow-61da.cloudflareaccess.com`.

These are configuration identifiers, not secrets. The policy uses the OTP login method rather than email invitations/allowlists and protects only `/auth/callback`. It does not protect guidance, browser public pages, or Git.

Check the reviewed migration ledger before staging:

```sh
npx wrangler d1 migrations list DB --remote
```

If reviewed migrations remain unapplied, apply only the committed set to this exact database and retain output:

```sh
npx wrangler d1 migrations apply DB --remote
npx wrangler d1 migrations list DB --remote
```

No destructive reset, schema rewriting, unrelated database access, or automatic test-account creation is authorized by these commands. See the Factory readiness record for MCP-applied migration evidence; do not reapply migrations manually if the ledger already records them.

## Safe stage: upload without a public route

The checked-in configuration has `routes: []`, `workers_dev: false`, and `preview_urls: false`. Initial upload creates the script/assets with **no public entry hostname**. Verify the existing Worker has no unexpected routes or domains before running; stop rather than modifying unrelated associations.

```sh
npx wrangler whoami
npx wrangler deploy --config wrangler.jsonc \
  --var "SOURCE_COMMIT:$RELEASE_SHA" \
  --tag "${RELEASE_SHA:0:12}" \
  --message "Reviewed Simple Repos $RELEASE_SHA; staged without public route" \
  --strict
npx wrangler versions list --name simplerepos --json
npx wrangler deployments list --name simplerepos --json
```

Save the actual deployment ID and Worker version ID from these commands. A staged upload is **not hosted readiness**. The source variable and Cloudflare version metadata binding appear as `x-simplerepos-source` and `x-simplerepos-version` on canonical responses after activation. Do not treat source metadata alone as proof: retain build output, deployed version metadata, and HTTP checks together.

## Activation gate and initial first-party domain

Source: user-reported independent verification of the authenticated Billing > Subscriptions dashboard for account `e257374af7c5cd7179f4b237dd28c5c7`: **Workers Paid** and **Zero Trust Teams Free Base** are active, both renewing December 14. No further Workers Paid confirmation is required. The MCP subscription HTTP 403 is a tooling limitation, not evidence against these active subscriptions.

Before adding the first-party hostname, resolve effective Access capacity and acceptance of finite account-wide capacity using existing account access. Existing occupants and actual hosted uninvited OTP signup are separate checks; no upgrades are authorized. MCP successfully created the namespace and callback app. Entitlements reported `teams.users_allowed=50` alongside `access.users_allowed=0` despite two Access users. These values alone do not establish public-signup capacity. Confirm effective plan/remaining seats without purchasing capacity or changing permissions. If confirmation requires new access/billing, stop activation and report the exact missing approval. Actual first-time uninvited OTP signup is then a hosted readiness test, not proven by configuring the Allow policy.

Only after the gate is satisfied, generate an untracked trigger config in the checkout root. This associates **only the already-authorized initial hostname**, not a dedicated-domain cutover. Trigger deployment leaves the staged code version unchanged:

```sh
node --input-type=module -e '
import fs from "node:fs";
const c=JSON.parse(fs.readFileSync("wrangler.jsonc","utf8"));
c.routes=[{pattern:"simplerepos.melbourneandrew.com",custom_domain:true}];
fs.writeFileSync(".release-activation.json",JSON.stringify(c,null,2)+"\n");
'
npx wrangler triggers deploy --config .release-activation.json --dry-run --show-diff
# Inspect: only the initial Simple Repos Custom Domain; no workers.dev/preview enablement.
npx wrangler triggers deploy --config .release-activation.json --show-diff
rm .release-activation.json
npx wrangler versions list --name simplerepos --json
npx wrangler deployments list --name simplerepos --json
```

If the diff includes unrelated changes, stop. Certificate/DNS propagation may take time. No edit to `simplrepos.com` is part of activation.

## Hosted evidence to return to Factory

After activation, pass the staged version ID (not deployment ID) to the committed read-only check:

```sh
npx tsx tests/http/check-public-release.ts "$RELEASE_SHA" '<WORKER_VERSION_ID>'
```

It checks exact guidance bytes across three paths, GET/HEAD, no cookies/redirects, exact approved PNG, canonical metadata, public home/About, and source/version headers. Return redacted command output plus version/deployment IDs to Factory. Do not return OAuth tokens, OTPs, session cookies, Git credentials, or private repository contents.

Remaining hosted checks require disposable owner/non-owner accounts created through real OTP, a public and a private repository (including same names under different owners), distinct fixture commits, and actual Git clone/fetch/push. Verify anonymous public reads, owner private reads/write, uniform anonymous/non-owner private denial, non-owner writes denied, browser/raw/history visibility, revocation/expiry, uncertain-push behavior and provider isolation/allocation limits. Record results individually. Seeded local sessions are not evidence of real OTP signup. Teardown only resources created by that run through authorized project-scoped mechanisms. Do not declare ready while any required check remains unrun or failed.

## Local HTTP evidence

With the build present, these commands use a **local-only** disposable persistence directory:

```sh
npx wrangler d1 migrations apply DB --local --persist-to /tmp/simplerepos-local-ui-state
npx wrangler dev --local --local-protocol https --ip 127.0.0.1 --port 8787 --persist-to /tmp/simplerepos-local-ui-state
# In another terminal:
npx tsx tests/http/check-local-ui.ts /tmp/simplerepos-local-ui-state
```

The HTTP harness seeds and cleans only its temporary owner/non-owner D1 fixtures, exercises native server-action issuance/replay/revocation, directory isolation, anonymous private raw denial, guidance equality and social metadata. It never connects to remote D1. Real Git adapter integration is also in `npm run test:db`. Local Artifacts loopback remotes are intentionally rejected by production trust validation; local success is not a hosted provider safety claim.
