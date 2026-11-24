# Persistence boundary

D1 owns accounts, sessions, credential hashes and repository metadata. Artifacts remains the authority for objects and refs. Production authorization must use the `D1Database` binding directly, not an unconstrained replica session or a cached viewer. The preview cookie/fixtures are not connected to these records and are not authentication.

## Forward migration

`0001_lush_changeling.sql` extends the original migration without rewriting it. It adds issuer+subject identity, case-insensitive namespace indexes, owner session links/revocation, onboarding proofs, owner-bound issuance/reservation keys, UTC-hour admission counters and durable first-push initialization records.

Old users receive `urn:simplerepos:legacy-unverified`; their names and repository mappings are preserved, but live identity/credential/session adapters must never authenticate this sentinel. Old sessions retain a null owner link. Never adopt a legacy identity by matching email or subject alone. Any intentional legacy conversion requires a separately verified operator migration, not automatic login-time claiming. Existing case-insensitive namespace collisions cause migration failure rather than data loss; inspect and resolve them before applying the migration.

Migrations are forward-only. Back up before production application, apply with the previous application quiesced, and verify constraints and schema before traffic. Do not roll back to an older application that trusts subject-only identities. On an uncertain migration result, inspect D1's migration journal before retrying. Local regression tests never select remote bindings or load project secret files.

## Admission and recovery

The persistence service consumes trusted, validated domain inputs; it does not verify Access assertions or accept browser-submitted owner IDs. Tokens/proofs are generated and hashed before persistence; plaintext never belongs in D1. Only report success or reveal a new credential after the write is acknowledged.

Admission and conditional resource insertion run in one atomic D1 batch. Drizzle 0.45.4 cannot execute parameterized `SQLiteRaw` entries through its batch driver (it assumes an absent `.stmt`); the adapter compiles queries with Drizzle and executes the parameter-bound statements using native D1 batch. No dependency patch or manual value interpolation is used. The adjacent SQL `changes()` guard binds insertion to successful quota admission; do not split or reorder that pair. Resource uniqueness and the UTC-hour counter therefore share rollback. An admitted attempt that later fails in Artifacts is not refunded. Replays consume neither another slot nor another hourly allowance, and credential replays never authorize secret redisplay.

Incomplete repository reservations keep capacity and their opaque storage mapping. Failed status alone does not prove absence. Confirmed release retains a terminal owner/request-key record atomically with freeing capacity. Replaying that request reports the terminal release without creating another reservation or consuming quota; a deliberate new attempt needs a new request key. Release only after outstanding provisioning has settled and absence has been confirmed; never release ready repositories through this recovery path. First-push candidates/outcomes are durable. Uncertain initialization blocks another initializer regardless of elapsed time; only confirmed outcome evidence permits completion. The transport layer must choose a default from accepted refs, not requested refs or provider HEAD.

The isolated local D1 tests are necessary evidence, not hosted readiness. Deployed-runtime behavior, provider safety and isolation remain WO-9 obligations.
