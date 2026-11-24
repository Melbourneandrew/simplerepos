import { and, eq, gt, sql } from "drizzle-orm";
import { Effect } from "effect";
import { database } from "../../database/client";
import { loginIntents, onboardingProofs, sessions } from "../../database/schema";
import { AuthError, INTENT_CLEANUP_BATCH, MAX_LOGIN_INTENTS } from "../domain/model";

export function makeExchangeStore(binding: D1Database) {
  const db = database(binding);
  const boundary = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({
      try: run,
      catch: (error) =>
        error instanceof AuthError ? error : new AuthError({ reason: "unavailable" }),
    });
  return {
    createIntent: (tokenHash: string, expiresAt: number, now: number) =>
      boundary(async () => {
        await db.batch([
          db
            .delete(loginIntents)
            .where(
              sql`${loginIntents.tokenHash} IN (SELECT token_hash FROM login_intents WHERE expires_at<=${now} ORDER BY expires_at LIMIT ${INTENT_CLEANUP_BATCH})`,
            ),
          db
            .delete(onboardingProofs)
            .where(
              sql`${onboardingProofs.tokenHash} IN (SELECT token_hash FROM onboarding_proofs WHERE expires_at<=${now} ORDER BY expires_at LIMIT ${INTENT_CLEANUP_BATCH})`,
            ),
          db
            .delete(sessions)
            .where(
              sql`${sessions.tokenHash} IN (SELECT token_hash FROM sessions WHERE expires_at<=${now} ORDER BY expires_at LIMIT ${INTENT_CLEANUP_BATCH})`,
            ),
        ]);
        // Conditional insertion and count admission are one primary-D1 statement,
        // so concurrent anonymous starts cannot overrun the finite state budget.
        const result = await db.run(sql`INSERT INTO login_intents(token_hash,expires_at)
        SELECT ${tokenHash},${expiresAt} WHERE (SELECT count(*) FROM login_intents)<${MAX_LOGIN_INTENTS}`);
        if (result.meta.changes !== 1) throw new AuthError({ reason: "busy" });
      }),
    hasIntent: (tokenHash: string, now: number) =>
      boundary(
        async () =>
          !!(await db
            .select()
            .from(loginIntents)
            .where(and(eq(loginIntents.tokenHash, tokenHash), gt(loginIntents.expiresAt, now)))
            .get()),
      ),
    takeIntent: (tokenHash: string, now: number) =>
      boundary(
        async () =>
          (
            await db
              .delete(loginIntents)
              .where(and(eq(loginIntents.tokenHash, tokenHash), gt(loginIntents.expiresAt, now)))
              .returning({ hash: loginIntents.tokenHash })
          ).length === 1,
      ),
    proof: (tokenHash: string, now: number) =>
      boundary(() =>
        db
          .select()
          .from(onboardingProofs)
          .where(
            and(eq(onboardingProofs.tokenHash, tokenHash), gt(onboardingProofs.expiresAt, now)),
          )
          .get(),
      ),
    removeProof: (tokenHash: string) =>
      boundary(async () => {
        await db.delete(onboardingProofs).where(eq(onboardingProofs.tokenHash, tokenHash));
      }),
  };
}
