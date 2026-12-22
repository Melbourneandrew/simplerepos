import { and, desc, eq, gt, isNull, ne, type SQL, sql } from "drizzle-orm";
import { SQLiteAsyncDialect } from "drizzle-orm/sqlite-core";
import { Context, Effect, Layer, Schema } from "effect";
import { database } from "./client";
import {
  LEGACY_ISSUER,
  onboardingProofs,
  repos,
  repositoryInitializations,
  sessions,
  tokens,
  users,
} from "./schema";

export const HOUR = 3_600_000;
export const SESSION_LIFETIME = 7 * 24 * HOUR;
export const CREDENTIAL_LIFETIME = 30 * 24 * HOUR;
export class PersistenceError extends Schema.TaggedError<PersistenceError>()("PersistenceError", {
  reason: Schema.Literals([
    "released",
    "unavailable",
    "expired",
    "not_found",
    "conflict",
    "account_rate",
    "repository_rate",
    "repository_owner",
    "repository_installation",
    "credential_rate",
    "credential_active",
  ]),
}) {}
const fail = (reason: PersistenceError["reason"]): never => {
  throw new PersistenceError({ reason });
};
const boundary = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    // Do not propagate SQL (which can contain identity or credential material) to callers.
    catch: (error) =>
      error instanceof PersistenceError ? error : new PersistenceError({ reason: "unavailable" }),
  });
type Identity = { accessIssuer: string; accessSub: string };
type Reservation = {
  id: string;
  ownerId: string;
  requestKey: string;
  name: string;
  description: string;
  visibility: "public" | "private";
  artifactName: string;
};
type Credential = {
  id: string;
  userId: string;
  requestKey: string;
  name: string;
  tokenHash: string;
};
const safeToken = {
  id: tokens.id,
  name: tokens.name,
  createdAt: tokens.createdAt,
  expiresAt: tokens.expiresAt,
  revokedAt: tokens.revokedAt,
};

export function makeAtomicBatch(binding: D1Database) {
  const dialect = new SQLiteAsyncDialect();
  // Drizzle 0.45.4 batch assumes a .stmt on parameterized SQLiteRaw queries.
  // Compile with Drizzle, then use the native atomic D1 batch instead; never
  // interpolate values or substitute separate awaited statements here.
  const atomicBatch = (queries: readonly { getSQL(): SQL }[]) =>
    binding.batch(
      queries.map((query) => {
        const compiled = dialect.sqlToQuery(query.getSQL());
        return binding.prepare(compiled.sql).bind(...compiled.params);
      }),
    );
  return atomicBatch;
}
// Accept D1Database, not a replica session. Every authorization query uses the primary.
export function makePersistence(binding: D1Database) {
  const db = database(binding);
  const atomicBatch = makeAtomicBatch(binding);
  const identityWhere = (identity: Identity) =>
    and(
      eq(users.accessIssuer, identity.accessIssuer),
      eq(users.accessSub, identity.accessSub),
      ne(users.accessIssuer, LEGACY_ISSUER),
    );
  const trustedOwner = (ownerId: string) =>
    sql`EXISTS (SELECT 1 FROM users WHERE id = ${ownerId} AND access_issuer != ${LEGACY_ISSUER})`;
  // All callers place this and the conditional insert in ONE atomic D1 batch.
  // changes() is intentionally adjacent: a denied admission cannot insert a resource.
  const admit = (
    kind: "account" | "repository" | "credential",
    scope: string,
    now: number,
    limit: number,
    eligible: SQL,
  ) =>
    db.run(sql`
    INSERT INTO quota_windows(kind, scope, hour, used)
    SELECT ${kind}, ${scope}, ${Math.floor(now / HOUR)}, 1 WHERE ${eligible}
    ON CONFLICT(kind, scope, hour) DO UPDATE SET used = used + 1 WHERE used < ${limit}`);
  const used = async (kind: string, scope: string, now: number) =>
    (
      await db.get<{ used: number }>(
        sql`SELECT used FROM quota_windows WHERE kind=${kind} AND scope=${scope} AND hour=${Math.floor(now / HOUR)}`,
      )
    )?.used ?? 0;
  const repositoryCounts = async (ownerId: string) =>
    db.get<{ owner: number; installation: number }>(
      sql`SELECT count(*) AS installation, coalesce(sum(owner_id=${ownerId}),0) AS owner FROM repos`,
    );

  return {
    findIdentity: (identity: Identity) =>
      boundary(() => db.select().from(users).where(identityWhere(identity)).get()),
    createProof: (proof: typeof onboardingProofs.$inferInsert) =>
      boundary(async () => {
        if (proof.accessIssuer === LEGACY_ISSUER || proof.consumedUserId) fail("conflict");
        await db.insert(onboardingProofs).values(proof);
      }),
    completeOnboarding: (
      tokenHash: string,
      username: string,
      userId: string,
      now = Date.now(),
      sessionHash?: string,
    ) =>
      boundary(async () => {
        const proof = await db
          .select()
          .from(onboardingProofs)
          .where(
            and(eq(onboardingProofs.tokenHash, tokenHash), gt(onboardingProofs.expiresAt, now)),
          )
          .get();
        if (!proof || proof.accessIssuer === LEGACY_ISSUER) return fail("expired");
        const result = await atomicBatch([
          admit(
            "account",
            "installation",
            now,
            100,
            sql`
          EXISTS (SELECT 1 FROM onboarding_proofs WHERE token_hash=${tokenHash} AND expires_at>${now})
          AND NOT EXISTS (SELECT 1 FROM users WHERE access_issuer=${proof.accessIssuer} AND access_sub=${proof.accessSub})
          AND NOT EXISTS (SELECT 1 FROM users WHERE lower(username)=lower(${username}))`,
          ),
          db.run(sql`INSERT INTO users(id,access_issuer,access_sub,username,email)
          SELECT ${userId}, access_issuer, access_sub, ${username}, email FROM onboarding_proofs
          WHERE token_hash=${tokenHash} AND changes()=1`),
          db.run(sql`UPDATE onboarding_proofs SET consumed_user_id=(SELECT id FROM users WHERE access_issuer=${proof.accessIssuer} AND access_sub=${proof.accessSub})
          WHERE token_hash=${tokenHash} AND consumed_user_id IS NULL AND EXISTS (SELECT 1 FROM users WHERE access_issuer=${proof.accessIssuer} AND access_sub=${proof.accessSub})`),
          db.run(sql`INSERT INTO sessions(token_hash,user_id,access_sub,email,expires_at)
            SELECT ${sessionHash ?? null}, id, access_sub, email, ${now + SESSION_LIFETIME} FROM users
            WHERE access_issuer=${proof.accessIssuer} AND access_sub=${proof.accessSub} AND changes()=1 AND ${sessionHash ?? null} IS NOT NULL`),
        ]);
        const account = await db.select().from(users).where(identityWhere(proof)).get();
        if (account) return { ...account, sessionIssued: result[3].meta.changes === 1 };
        if (
          await db
            .select({ id: users.id })
            .from(users)
            .where(sql`lower(${users.username})=lower(${username})`)
            .get()
        )
          return fail("conflict");
        return fail("account_rate");
      }),
    createSession: (userId: string, tokenHash: string, now = Date.now()) =>
      boundary(async () => {
        const result =
          await db.run(sql`INSERT INTO sessions(token_hash,user_id,access_sub,email,expires_at)
        SELECT ${tokenHash}, id, access_sub, email, ${now + SESSION_LIFETIME} FROM users
        WHERE id=${userId} AND access_issuer != ${LEGACY_ISSUER}`);
        if (!result.meta.changes) fail("not_found");
      }),
    session: (tokenHash: string, now = Date.now()) =>
      boundary(
        async () =>
          (
            await db
              .select({ user: users })
              .from(sessions)
              .innerJoin(users, eq(sessions.userId, users.id))
              .where(
                and(
                  eq(sessions.tokenHash, tokenHash),
                  gt(sessions.expiresAt, now),
                  isNull(sessions.revokedAt),
                  ne(users.accessIssuer, LEGACY_ISSUER),
                ),
              )
              .get()
          )?.user,
      ),
    revokeSession: (tokenHash: string, now = Date.now()) =>
      boundary(async () => {
        await db
          .update(sessions)
          .set({ revokedAt: now })
          .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt)));
      }),
    reserveRepository: (input: Reservation, now = Date.now()) =>
      boundary(async () => {
        const result = await atomicBatch([
          admit(
            "repository",
            input.ownerId,
            now,
            5,
            sql`${trustedOwner(input.ownerId)}
          AND NOT EXISTS (SELECT 1 FROM repos WHERE owner_id=${input.ownerId} AND (request_key=${input.requestKey} OR lower(name)=lower(${input.name})))
          AND NOT EXISTS (SELECT 1 FROM released_repository_requests WHERE owner_id=${input.ownerId} AND request_key=${input.requestKey})
          AND (SELECT count(*) FROM repos WHERE owner_id=${input.ownerId}) < 10
          AND (SELECT count(*) FROM repos) < 100`,
          ),
          db.run(sql`INSERT INTO repos(id,owner_id,name,description,visibility,artifact_name,request_key)
          SELECT ${input.id},${input.ownerId},${input.name},${input.description},${input.visibility},${input.artifactName},${input.requestKey} WHERE changes()=1`),
        ]);
        const row = await db
          .select()
          .from(repos)
          .where(and(eq(repos.ownerId, input.ownerId), eq(repos.requestKey, input.requestKey)))
          .get();
        if (row) {
          if (
            row.name !== input.name ||
            row.visibility !== input.visibility ||
            row.description !== input.description
          )
            return fail("conflict");
          return { repository: row, created: result[1].meta.changes === 1 };
        }
        if (
          !(await db
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.id, input.ownerId), ne(users.accessIssuer, LEGACY_ISSUER)))
            .get())
        )
          return fail("not_found");
        if (
          await db.get(
            sql`SELECT 1 FROM released_repository_requests WHERE owner_id=${input.ownerId} AND request_key=${input.requestKey}`,
          )
        )
          return fail("released");
        if (
          await db
            .select({ id: repos.id })
            .from(repos)
            .where(
              and(eq(repos.ownerId, input.ownerId), sql`lower(${repos.name})=lower(${input.name})`),
            )
            .get()
        )
          return fail("conflict");
        const counts = await repositoryCounts(input.ownerId);
        if (counts.owner >= 10) return fail("repository_owner");
        if (counts.installation >= 100) return fail("repository_installation");
        return fail("repository_rate");
      }),
    repositoryForOwner: (ownerId: string, id: string) =>
      boundary(() =>
        db
          .select()
          .from(repos)
          .where(and(eq(repos.id, id), eq(repos.ownerId, ownerId)))
          .get(),
      ),
    markRepository: (
      ownerId: string,
      id: string,
      artifactName: string,
      status: "ready" | "failed",
    ) =>
      boundary(async () => {
        const result = await db
          .update(repos)
          .set({ status })
          .where(
            and(
              eq(repos.id, id),
              eq(repos.ownerId, ownerId),
              eq(repos.artifactName, artifactName),
              ne(repos.status, "ready"),
              sql`${repos.requestKey} IS NOT NULL`,
            ),
          );
        return result.meta.changes === 1;
      }),
    // Only call after provisioning has settled AND storage absence is confirmed.
    // Ambiguous outcomes retain their reservation; no timer releases capacity.
    releaseConfirmedAbsent: (ownerId: string, id: string, artifactName: string) =>
      boundary(async () => {
        const result = await atomicBatch([
          db.run(sql`INSERT INTO released_repository_requests(owner_id,request_key,repository_id,artifact_name)
          SELECT owner_id,request_key,id,artifact_name FROM repos
          WHERE id=${id} AND owner_id=${ownerId} AND artifact_name=${artifactName} AND status='failed' AND request_key IS NOT NULL
          ON CONFLICT(owner_id,request_key) DO NOTHING`),
          db.run(sql`DELETE FROM repos WHERE id=${id} AND owner_id=${ownerId} AND artifact_name=${artifactName} AND status='failed'
          AND EXISTS (SELECT 1 FROM released_repository_requests WHERE owner_id=${ownerId} AND request_key=repos.request_key AND repository_id=${id} AND artifact_name=${artifactName})`),
        ]);
        return result[1].meta.changes === 1;
      }),
    issueCredential: (input: Credential, now = Date.now()) =>
      boundary(async () => {
        const result = await atomicBatch([
          admit(
            "credential",
            input.userId,
            now,
            20,
            sql`${trustedOwner(input.userId)}
          AND NOT EXISTS (SELECT 1 FROM tokens WHERE user_id=${input.userId} AND request_key=${input.requestKey})
          AND (SELECT count(*) FROM tokens WHERE user_id=${input.userId} AND expires_at>${now} AND revoked_at IS NULL) < 10`,
          ),
          db.run(sql`INSERT INTO tokens(id,user_id,name,token_hash,expires_at,request_key)
          SELECT ${input.id},${input.userId},${input.name},${input.tokenHash},${now + CREDENTIAL_LIFETIME},${input.requestKey} WHERE changes()=1`),
        ]);
        const row = await db
          .select(safeToken)
          .from(tokens)
          .where(and(eq(tokens.userId, input.userId), eq(tokens.requestKey, input.requestKey)))
          .get();
        if (row) return { credential: row, created: result[1].meta.changes === 1 };
        if (
          !(await db
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.id, input.userId), ne(users.accessIssuer, LEGACY_ISSUER)))
            .get())
        )
          return fail("not_found");
        if ((await used("credential", input.userId, now)) >= 20) return fail("credential_rate");
        return fail("credential_active");
      }),
    credentials: (userId: string, now = Date.now()) =>
      boundary(() =>
        db
          .select(safeToken)
          .from(tokens)
          .where(eq(tokens.userId, userId))
          .orderBy(
            sql`(${tokens.revokedAt} IS NULL AND ${tokens.expiresAt}>${now}) DESC`,
            desc(tokens.createdAt),
            tokens.id,
          )
          .limit(50)
          .all(),
      ),
    credential: (username: string, tokenHash: string, now = Date.now()) =>
      boundary(
        async () =>
          (
            await db
              .select({ user: users })
              .from(tokens)
              .innerJoin(users, eq(tokens.userId, users.id))
              .where(
                and(
                  eq(users.username, username),
                  eq(tokens.tokenHash, tokenHash),
                  gt(tokens.expiresAt, now),
                  isNull(tokens.revokedAt),
                  ne(users.accessIssuer, LEGACY_ISSUER),
                ),
              )
              .get()
          )?.user,
      ),
    revokeCredential: (userId: string, id: string, now = Date.now()) =>
      boundary(async () => {
        await db
          .update(tokens)
          .set({ revokedAt: now })
          .where(and(eq(tokens.id, id), eq(tokens.userId, userId), isNull(tokens.revokedAt)));
      }),
    claimInitialization: (
      repoId: string,
      operationId: string,
      candidates: string,
      now = Date.now(),
    ) =>
      boundary(async () => {
        const result =
          await db.run(sql`INSERT INTO repository_initializations(repo_id,operation_id,candidates,status,started_at)
        SELECT ${repoId},${operationId},${candidates},'pending',${now}
        WHERE EXISTS (SELECT 1 FROM repos WHERE id=${repoId} AND status='ready' AND default_branch IS NULL)
        ON CONFLICT(repo_id) DO UPDATE SET operation_id=excluded.operation_id,candidates=excluded.candidates,status='pending',started_at=excluded.started_at,evidence=NULL
        WHERE repository_initializations.status='complete'`);
        const record = await db
          .select()
          .from(repositoryInitializations)
          .where(eq(repositoryInitializations.repoId, repoId))
          .get();
        return { claimed: result.meta.changes === 1, record };
      }),
    uncertainInitialization: (repoId: string, operationId: string, evidence: string) =>
      boundary(async () => {
        await db
          .update(repositoryInitializations)
          .set({ status: "uncertain", evidence })
          .where(
            and(
              eq(repositoryInitializations.repoId, repoId),
              eq(repositoryInitializations.operationId, operationId),
              eq(repositoryInitializations.status, "pending"),
            ),
          );
      }),
    finishInitialization: (
      repoId: string,
      operationId: string,
      defaultBranch: string | null,
      evidence: string,
    ) =>
      boundary(async () => {
        const result = await atomicBatch([
          db
            .update(repositoryInitializations)
            .set({ status: "complete", evidence })
            .where(
              and(
                eq(repositoryInitializations.repoId, repoId),
                eq(repositoryInitializations.operationId, operationId),
                ne(repositoryInitializations.status, "complete"),
              ),
            ),
          db.run(
            sql`UPDATE repos SET default_branch=${defaultBranch} WHERE id=${repoId} AND default_branch IS NULL AND changes()=1`,
          ),
        ]);
        return result[0].meta.changes === 1;
      }),
  };
}
export class Persistence extends Context.Service<Persistence, ReturnType<typeof makePersistence>>()(
  "simplerepos/database/Persistence",
) {
  static layer(binding: D1Database) {
    return Layer.succeed(Persistence, makePersistence(binding));
  }
}
