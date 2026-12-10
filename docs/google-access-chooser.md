# Sign in through Cloudflare Access

Both native forms on `https://simplrepos.com/login` start a same-origin POST. Cloudflare
handles Google OAuth and email verification. The Worker never receives a Google client secret.

| Button | POST | Protected GET | Access application |
| --- | --- | --- | --- |
| Sign in with Google | `/auth/google-start` | `/auth/google-callback` | Google only, instant redirect, `ACCESS_GOOGLE_AUD` |
| Continue with Cloudflare Access | `/auth/start` | `/auth/callback` | Email code or Google, chooser, `ACCESS_AUD` |

Keep the two applications on the same Access team with separate audiences and exact
callback paths. Only the callbacks need Access protection. The Worker picks the audience by
path and binds the callback choice to the single-use intent in both the cookie and D1 digest.
A missing, malformed or shared Google audience disables the shortcut. To roll it back, unset
`ACCESS_GOOGLE_AUD` and redeploy. Removing the shortcut leaves Google in the original chooser.
Disabling Google entirely requires changing both Simple Repos applications. Leave unrelated
applications and the shared identity provider alone.

## Account continuity

Account lookup uses the cryptographically verified Access issuer and subject, never email.
Repositories and Git credentials remain attached to the immutable internal user ID. Same-identity
logins in either order restore that account. A distinct subject cannot take its username, inherit
its private repositories, or use its Git credentials, even when email matches. A distinct subject
can follow ordinary new-identity onboarding; that creates a separate account, not a link or recovery.
If continuity testing returns distinct subjects for the intended same account, **stop activation**.
Do not work around that failure by creating a duplicate account or transferring assets.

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

## Local verification

Run `npm test` and `npm run test:db`. Build the Worker with `npm run build:worker`,
apply migrations with `npm run db:local`, then run
`npx wrangler dev --local --local-protocol https --port 8791` and
`npx tsx tests/http/check-live-ux.ts 8791` in separate terminals.

## Sources

- [Google integration](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/google/)
- [Self-hosted application setup](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/)
- [Application allowed_idps and instant-authentication controls](https://developers.cloudflare.com/api/resources/zero_trust/subresources/access/subresources/applications/methods/get/)
- [Application policy semantics](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/)
- [Access token identity and claims](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/)
- [Access session reuse and logout](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/)
