# Canonical-domain release handoff

## Scope and identity

The canonical production origin is **https://simplrepos.com** (exact spelling).
Andrew reports this zone active in the existing Cloudflare account. The coordinator
must verify that account and zone before staging; this document is not deployment evidence.
The exact previous origin, `https://simplerepos.melbourneandrew.com`, remains attached
to the same Worker for existing Git remotes and safe browser GET redirects.

Use the coordinator's existing authenticated checkout. Do not export OAuth tokens
or copy credentials into Factory. Before every remote stage run `npx wrangler whoami`.
Stop unless the account is `e257374af7c5cd7179f4b237dd28c5c7` and Worker is `simplerepos`.
No new login, permission grants, billing changes, shared-resource edits, source
publication, database migration, Artifacts change or identity-model change is part of this release.
The approved `public/remote-origin.png` is unchanged.

## Security and compatibility contract

- `src/worker.ts` remains the entry point; assets run through it first. Never upload
  `.open-next/worker.js` directly. Unrecognized URL origins or mismatched Host headers
  fail before framework, session, metadata or provider work.
- Canonical browser sessions, callback, native actions and exact-Origin CSRF checks
  use only `https://simplrepos.com`. Do not allow the previous origin for browser mutations.
- The exact previous HTTPS host admits only the normal smart-HTTP Git endpoints for
  internal authority normalization. The unchanged Git policy/exchange then validates
  every request and authenticates it using the same credentials and primary metadata.
  No HTTP redirect is sent to Git. Basic authorization and streamed pack bytes remain
  intact; browser cookies and Access assertions cannot authenticate Git. Invalid,
  expired or revoked credentials never become anonymous public reads. Private reads
  and every write still require the owner. Existing Git credential-manager entries
  on the previous hostname continue to work; changing a remote to the canonical host
  may require entering the same application credential into that host's manager entry.
- Safe legacy browser **GET** links get a fixed-origin 308 with private/no-store and
  no-referrer. Only recognized browse paths and their query fields survive: directory
  `q/cursor/scope`, repository `rev/ref/path/cursor`. Repeated file-path segments and
  encoded paths retain their meaning. Other query fields, including login state, are
  dropped. Redirects do not read sessions or repository visibility or set cookies.
- Legacy auth/callback routes, browser mutations, non-GET browsing and unsupported
  paths fail closed (421 at the Worker). Access may challenge its protected legacy
  callback before the Worker; that is not permission to relay callback state.
- Host-only cookies are not migrated. Users must sign in again on the canonical host;
  in-flight legacy sign-ins must restart there. Preserve the Access issuer, audience,
  app and providers so verified issuer+subject still identifies the same internal
  user. Never merge by email, recreate an account to bypass continuity failure, or
  transfer repository/token ownership. The Google chooser presentation flag stays false.

## Exact reviewed revision and local build

Use the final merged full 40-character SHA supplied with the PR, not a floating main tip:

```sh
export RELEASE_SHA='<FULL_40_CHARACTER_REVIEWED_MERGE_SHA>'
git fetch origin main
git checkout --detach "$RELEASE_SHA"
test "$(git rev-parse HEAD)" = "$RELEASE_SHA"
test -z "$(git status --porcelain)"
node --version  # pinned Node 24 family
npm --version   # pinned npm 11 family
npm ci
npm run types
npm run lint
npm run check
npm test
npm run test:db
npm run build:worker
test -z "$(git status --porcelain)"
```

These tests need no production credentials. The local Git integration runs real
clone/fetch/push and denial cases through both origins, with disposable local D1
and a test-only native Git provider. It is not hosted Artifacts evidence.

## Coordinator staging: same app, both custom domains

Record the currently deployed Worker version and source SHA for rollback. Read back
its current custom domains and the callback Access app before making changes. Preserve:

- D1 `simplerepos`: `73d5bbf9-0941-4af0-b427-fdfec7734567` (no migration).
- Artifacts namespace `simplerepos`, same account and bindings.
- Access app `c53bc8a5-db75-4fbe-89f4-55736e4b9fca`.
- Access issuer `https://black-meadow-61da.cloudflareaccess.com`.
- Audience `df2d7f0bd8d9658fd7e82bcd602b567afeb0a79df4127f9e28f2b7964ba21c51`.
- App-local policy `04ec96bf-a02b-4660-b23b-f00ff62f3494`, explicit OTP and Google
  providers, cookie/session settings and instant-redirect setting. See
  [chooser configuration evidence](google-access-chooser.md); re-read live values.

Append **exactly `simplrepos.com/auth/callback`** to that same Access application's
protected destinations. Retain `simplerepos.melbourneandrew.com/auth/callback` and
all other existing settings. Do not create a second app/audience, change a shared
policy or IdP, enable an app-wide wildcard, or protect public pages/guidance/Git.
Read back the exact destination list and unchanged app ID/audience/policy/providers.

The checked-in `routes: []` is a non-activating source default, **not the desired
production trigger configuration**. Do not deploy the base config directly to the
already-routed production Worker. Generate this untracked release config from the
reviewed source, retaining **both** approved custom domains:

```sh
node --input-type=module -e '
import fs from "node:fs";
const c=JSON.parse(fs.readFileSync("wrangler.jsonc","utf8"));
c.routes=[
  {pattern:"simplerepos.melbourneandrew.com",custom_domain:true},
  {pattern:"simplrepos.com",custom_domain:true}
];
fs.writeFileSync(".release-activation.json",JSON.stringify(c,null,2)+"\n");
'
npx wrangler triggers deploy --config .release-activation.json --dry-run --show-diff
# Inspect: only the approved additional domain, previous domain retained;
# no workers.dev/preview enablement or unrelated resource changes.
npx wrangler triggers deploy --config .release-activation.json --show-diff
npx wrangler deploy --config .release-activation.json --dry-run --outdir /tmp/simplerepos-release-dry-run
```

Stop if any diff removes the previous hostname or changes unrelated associations.
The coordinator verifies TLS/DNS readiness for the new domain. Before the code
cutover, the previous Worker may reject the new host with 421; that is expected.
Do not remove host validation to make staging appear healthy.

## Coordinator deployment and verification

After domain and callback staging are read back, deploy the exact reviewed build
using the **same two-domain configuration**:

```sh
npx wrangler whoami
npx wrangler deploy --config .release-activation.json \
  --var "SOURCE_COMMIT:$RELEASE_SHA" \
  --tag "${RELEASE_SHA:0:12}" \
  --message "Reviewed Simple Repos canonical-domain cutover $RELEASE_SHA" --strict
npx wrangler versions list --name simplerepos --json
npx wrangler deployments list --name simplerepos --json
rm .release-activation.json
npx tsx tests/http/check-public-release.ts "$RELEASE_SHA" '<WORKER_VERSION_ID>'
```

Record deployment ID, Worker version ID, source SHA, build output and redacted HTTP
results. The read-only check verifies canonical public pages, metadata, exact PNG,
three equal guidance GET/HEAD responses, source/version headers, and legacy safe
GET redirects. It does not log in or prove private Git/identity continuity.

Verify separately through real hosted flows:

1. Canonical callback protection, sign-in and same-account continuity with the same
   immutable user/repositories/credentials. Do not treat seeded sessions as Access evidence.
2. Native issue/revoke/sign-out and CSRF rejection of missing/null/foreign/**legacy**
   Origin on the canonical domain; legacy browser mutations/callbacks never replay.
3. With disposable project-scoped fixtures, public anonymous clone/fetch and owner
   private clone/fetch/push on **both** domains; invalid/revoked/expired credentials,
   non-owner writes and anonymous/non-owner private reads denied without provider work.
4. Safe old browser links land on the canonical origin; private pages/raw files
   require the canonical session and reveal nothing from legacy cookies. Unknown
   hostnames, workers.dev and mismatched hosts do not serve application data.

Never mutate or clean up `melbourneandrew` or its imported repositories: they are
permanent production data. Remove only fixtures created by the verification run.
Existing hosted readiness and OTP/Google continuity gates remain independent;
do not close them merely because this cutover's public smoke passes.

## Rollback

If canonical sign-in, continuity, private isolation or Git compatibility fails,
stop verification writes and restore the recorded prior Worker version using the
coordinator's authorized release workflow. Preserve both custom-domain associations
and the existing app/audience/identity model; do not delete data or revoke legitimate
credentials. The old release serves the previous hostname and rejects the new one;
announce that rollback limitation rather than inventing cross-domain session transfer.
Re-read deployed version and test the previous-host public/auth/Git behavior. Leave
an additive callback destination in place unless its removal is explicitly coordinated;
never restore an entire stale Access app snapshot over unrelated changes.

## Local HTTP reproduction

After building, use a fresh disposable state directory only:

```sh
npx wrangler d1 migrations apply DB --local --persist-to /tmp/simplerepos-local-cutover
npx wrangler dev --local --local-protocol https --ip 127.0.0.1 --port 8810 --persist-to /tmp/simplerepos-local-cutover
# Separate terminal, all transport pinned to loopback:
npx tsx tests/http/check-domain-cutover.ts /tmp/simplerepos-local-cutover 8810
npx tsx tests/http/check-native-forms.ts /tmp/simplerepos-local-cutover 8810
```

No remote database, Cloudflare staging or production writes are part of local checks.
