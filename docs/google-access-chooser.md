# Staged Google and email Access chooser

The canonical-domain release uses `https://simplrepos.com`. The coordinator appends
`simplrepos.com/auth/callback` to the same Access app without replacing its previous
destination or changing providers/policy/audience. Historical observations below
retain their original hostname. See [release handoff](release-handoff.md).

## Shipped boundary

The only production code change is server-rendered presentation. `ACCESS_GOOGLE_CHOOSER_VERIFIED`
defaults to the string `false` in Wrangler. Only the exact string `true` changes the button to
**Continue with email or Google** and explains that selection happens on Cloudflare Access.
Missing/malformed values or unavailable runtime configuration fall back to email-only copy.
The existing native `POST /auth/start`, intent cookie, protected callback, assertion validation,
onboarding and session flow are unchanged. There is no provider query parameter or direct Google URL.

This flag is an **operator attestation**, not a live configuration probe or security control.
Access configuration determines which providers can authenticate, even while the UI flag is off.
Do not set it to `true` merely because an OAuth client exists or the code builds.
No schema migration, alias table, account rekeying or linking endpoint is introduced.

Account lookup uses the cryptographically verified Access issuer and subject, never email.
Repositories and Git credentials remain attached to the immutable internal user ID. Same-identity
logins in either order restore that account. A distinct subject cannot take its username, inherit
its private repositories, or use its Git credentials, even when email matches. A distinct subject
can follow ordinary new-identity onboarding; that creates a separate account, not a link or recovery.
If continuity testing returns distinct subjects for the intended same account, **stop activation**.
Do not work around that failure by creating a duplicate account or transferring assets.

## Verified installation baseline

Read-only Access API inspection on 2026-11-26 found:

- Cloudflare account: `e257374af7c5cd7179f4b237dd28c5c7`.
- Team domain / assertion issuer: `https://black-meadow-61da.cloudflareaccess.com`.
- Self-hosted Access application: `c53bc8a5-db75-4fbe-89f4-55736e4b9fca`.
- Protected application path: `simplerepos.melbourneandrew.com/auth/callback` only.
- Audience: `df2d7f0bd8d9658fd7e82bcd602b567afeb0a79df4127f9e28f2b7964ba21c51`.
- OTP provider: `ad477416-bb0c-47ef-9924-f41934823816` (`onetimepin`).
- Application `allowed_idps`: only that OTP provider; `auto_redirect_to_identity: true`.
- Non-reusable application policy: `04ec96bf-a02b-4660-b23b-f00ff62f3494`, decision `allow`,
  Include contains only `login_method.id` equal to the OTP provider; Require/Exclude empty.
- Application session duration: `24h`. No Google provider was registered at inspection.

Re-read these settings before changing them; this record is evidence, not immutable live state.
Never output provider `config` or client secrets when collecting a configuration snapshot.

## Hosted verification configuration — 2026-11-30

Andrew reported Google integration verification and authorized only the Simple Repos application
changes. A fresh read at 22:25:14 UTC confirmed Google IdP
`221a74b6-ed2b-4561-a197-1276802a600d` with type `google` and the OTP-only baseline above.
At 22:26:24 UTC, application readback confirmed exactly the OTP and Google IDs in `allowed_idps`
and instant redirect off, with policy admission still OTP-only. At 22:26:53 UTC, readback confirmed
the existing non-reusable policy now Includes OTP OR Google. Policy ID/name, precedence, Require,
Exclude, callback-only destination, audience, 24h duration and cookie settings were preserved.
This is configuration evidence only; real-browser continuity remains unverified and the UI flag
remains `false` in source. Restore the OTP-only baseline if continuity fails.

Andrew explicitly permitted the Google integration to be inherited by three other applications
provided their existing individual-email policies continue blocking unauthorized admin signup.
He reported Vercel Board and Artificial Thought each allow only his personal email, and Bride
Portal Production allows exactly two individual emails. This change did not inspect or modify
those policies. The approval does not authorize expanding them or editing account-wide policies.
PR #18 deployment and public smoke success were reported by Andrew and recorded on that PR.

## Credential prerequisites (Andrew / Codex)

Use the standard **Google** identity provider, not Google Workspace. In the separately managed
personal Google project, configure a Web application OAuth client with:

```text
Authorized JavaScript origin:
https://black-meadow-61da.cloudflareaccess.com

Authorized redirect URI:
https://black-meadow-61da.cloudflareaccess.com/cdn-cgi/access/callback
```

The redirect above is Google's callback to Access, **not** `/auth/callback` on Simple Repos.
Configure the consent audience/publishing state for the intended users; a test-user-only Google
consent screen does not prove public signup. Enter the OAuth client ID and secret directly into
the authorized Cloudflare Google integration. Do not send them in chat, store them in this repo,
put them in Worker vars, or transfer them into Factory. Only the resulting non-secret Access
Google provider ID and redacted verification outcomes are needed for the handoff.

Creating an IdP registers an account-scoped integration. Audit whether other applications inherit
all IdPs before registration/activation; stop if it would cause unintended exposure. Do not change
other applications or account-wide/reusable policies to compensate without separate approval.

## Application-scoped activation prerequisites

1. Confirm the exact account, team, application, audience and callback path above. Save a redacted
   snapshot of this application's settings and its non-reusable policy for rollback.
2. Verify the Google integration connection and obtain its Access provider ID.
3. Set this application's explicit `allowed_idps` to **exactly OTP plus that Google ID**. Never use
   an empty/default all-provider list. Set `auto_redirect_to_identity` to `false` for the chooser.
4. In this application's non-reusable Allow policy, admit the approved OTP **or** Google login
   method IDs. Preserve unrelated fields and all intended constraints. Include rules are ORed;
   do not accidentally OR a new provider into a restrictive user allowlist. This installation's
   approved signup is invitation-free verified identity, not an email allowlist. Do not change
   account-wide policies, audiences, hostname scope, shared sessions or Git protection.
5. Keep the Worker presentation flag `false` while an authorized tester validates the actual
   Access chooser and callbacks. Start at the protected callback through the existing native
   app form; Access constructs its own login URL. Do not invent `idp=`, `prompt=login`, `max_age`,
   or hand-built Access authorize URL parameters.
6. Complete the hosted matrix below and record the source SHA, Worker version/deployment ID,
   approved provider IDs, redacted configuration and outcomes. Only then release the same
   reviewed source through the existing signed-in Wrangler workflow with the non-secret
   `ACCESS_GOOGLE_CHOOSER_VERIFIED` var set to the string `true`. Do not commit it enabled.

For subsequent Worker releases, preserve the existing canonical Custom Domain and triggers.
The checked-in `routes: []` and the older initial-staging instructions are not authorization to
remove the live hostname. Read back routes/domain bindings before and after the operator's release,
inspect any trigger diff, and stop if unrelated associations or exposure would change.

Application provider controls are documented; deterministic per-request provider routing is not
established for this self-hosted flow. One combined action avoids a misleading Google-only button.

## Hosted matrix before UI activation

Use authorized tester-controlled identities and disposable repositories. Never send raw JWTs,
session cookies, OTPs or Git credentials in evidence. A trusted verifier may record whether
validated issuer/subject pairs match and stable internal IDs remain equal, without logging tokens.

- Existing OTP account with username, private repository and Git credential: Google login restores
  the same user ID and username; existing private reads and Git credential still work.
- First-time Google signup then OTP login: same account and username, no extra account allowance.
  Also test OTP-first then Google, with fresh browser contexts and explicit provider selection.
- A different user cannot browse/raw-read/clone the owner's private repository, discover its name
  in search or use the owner's credential under a different username; unauthorized pushes fail.
- Cancellation/denial, expired intent/proof and callback replay create no extra account. A fresh
  retry succeeds; repeated onboarding does not claim another namespace or redisplay credentials.
- Observe actual subject continuity for the intended same identity in both orders. If subjects
  differ, block enablement and account linking; do not match email or treat recent JWT issuance
  as dual proof. Preserve existing accounts while investigating.
- Check verified identity/email behavior, approved provider-only chooser, and denial for any
  unapproved provider. Confirm public pages and Git still bypass browser SSO.
- Rehearse presentation and application-policy rollback below without changing user IDs, usernames,
  repositories, credential records or unrelated applications.

Local signed-assertion tests exercise these application invariants but **do not prove** hosted
Google/OTP subject continuity, provider configuration, upstream freshness or OAuth consent readiness.

## Rollback and linking boundary

First set the Worker presentation flag back to `false`. To disable Google authentication as well,
restore only this application's saved OTP-only `allowed_idps`, OTP-only policy login-method Include,
and single-provider `auto_redirect_to_identity: true`. Preserve the same application and audience.
Do not delete the account-wide Google integration or its OAuth client as a rollback shortcut.
No D1 migration rollback or user/token/repository rewrite is needed.

Existing application sessions and Access tokens may remain valid until expiry; a UI flag or provider
list change must not be represented as immediate revocation. If immediate session revocation is
required, obtain a separately approved, scoped response—never revoke account-wide sessions here.
Verify OTP sign-in and the unchanged account/private-repository/Git-credential ownership after rollback.

Distinct-subject linking stays unavailable. A separately verified design must prove **both** identities
freshly for the linking transaction, obtain explicit destination-account consent, and use a scoped,
single-use expiring intent plus unique atomic identity binding. Conflicting bindings, stale/missing
proof, expiry and replay fail without transferring assets. A recent Access JWT `iat`, an existing
session, an email match or an identity-cache nonce does not establish that proof. Do not use
account-wide logout/revocation to manufacture it.

## Local verification

Run `npm run lint`, `npm run check`, `npm test`, `npm run test:db`, and `npm run build:worker`.
For read-only rendered checks, use a fresh local migrated D1 directory and HTTPS Wrangler:

```sh
STATE=$(mktemp -d /tmp/simplerepos-local-chooser-XXXXXX)
npx wrangler d1 migrations apply DB --local --persist-to "$STATE"
npx wrangler dev --local --ip 127.0.0.1 --port 8795 --local-protocol https --persist-to "$STATE"
# Second terminal, default-off mode:
npx tsx tests/http/check-live-ux.ts 8795 email
# Stop the local server and restart with simulated verified presentation (not production evidence):
npx wrangler dev --local --ip 127.0.0.1 --port 8795 --local-protocol https --persist-to "$STATE" \
  --var ACCESS_GOOGLE_CHOOSER_VERIFIED:true
# Second terminal:
npx tsx tests/http/check-live-ux.ts 8795 chooser
# Restart without the var and rerun email mode to verify rollback. Stop server and delete only STATE.
```

## Sources

- [Google integration](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/google/)
- [Self-hosted application setup](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/)
- [Application allowed_idps and instant-authentication controls](https://developers.cloudflare.com/api/resources/zero_trust/subresources/access/subresources/applications/methods/get/)
- [Application policy semantics](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/)
- [Access token identity and claims](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/)
- [Access session reuse and logout](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/)
