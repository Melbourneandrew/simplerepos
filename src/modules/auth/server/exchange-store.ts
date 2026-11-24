import { and, eq, gt } from "drizzle-orm";
import { Effect } from "effect";
import { database } from "../../database/client";
import { loginIntents, onboardingProofs } from "../../database/schema";
import { AuthError } from "../domain/model";

export function makeExchangeStore(binding: D1Database) {
  const db = database(binding);
  const boundary = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({ try: run, catch: () => new AuthError({ reason: "unavailable" }) });
  return {
    createIntent: (tokenHash: string, expiresAt: number) =>
      boundary(async () => {
        await db.insert(loginIntents).values({ tokenHash, expiresAt });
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
