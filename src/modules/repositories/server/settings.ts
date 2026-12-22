import { and, eq, isNull, sql } from "drizzle-orm";
import { Effect, Schema } from "effect";
import { database } from "../../database/client";
import { makeAtomicBatch } from "../../database/persistence";
import { repos, repositoryInitializations } from "../../database/schema";
import type { ArtifactConfiguration } from "../domain/input";
import { ArtifactBudget, artifactFailure, verifiedRemote } from "./artifacts";

export type Target = Pick<typeof repos.$inferSelect, "id" | "name" | "visibility">;
export class SettingsError extends Schema.TaggedError<SettingsError>()("SettingsError", {
  reason: Schema.Literals(["changed", "unavailable"]),
}) {}
const changed = () => new SettingsError({ reason: "changed" });
const boundary = <T>(operation: () => Promise<T>) =>
  Effect.tryPromise({
    try: operation,
    catch: (error) =>
      error instanceof SettingsError ? error : new SettingsError({ reason: "unavailable" }),
  });

// A released creation key plus an inaccessible reservation records a pending delete.
// This also prevents delayed creation retries from provisioning replacement storage.
export function makeSettings(
  binding: D1Database,
  artifacts: Pick<Artifacts, "get" | "delete">,
  config: ArtifactConfiguration,
) {
  const db = database(binding);
  const matches = (ownerId: string, target: Target) =>
    and(eq(repos.ownerId, ownerId), eq(repos.name, target.name), eq(repos.id, target.id));
  const deleting = and(
    eq(repos.status, "failed"),
    isNull(repos.requestKey),
    eq(repos.visibility, "private"),
    sql`exists (select 1 from released_repository_requests r where r.repository_id=repos.id and r.owner_id=repos.owner_id and r.artifact_name=repos.artifact_name)`,
  );
  return {
    pending: (ownerId: string, target: Target) =>
      boundary(
        async () =>
          !!(await db
            .select({ id: repos.id })
            .from(repos)
            .where(and(matches(ownerId, target), deleting))
            .get()),
      ),
    toggle: (ownerId: string, target: Target) =>
      boundary(async () => {
        const result = await db
          .update(repos)
          .set({ visibility: target.visibility === "public" ? "private" : "public" })
          .where(
            and(
              matches(ownerId, target),
              eq(repos.status, "ready"),
              eq(repos.visibility, target.visibility),
            ),
          );
        if (result.meta.changes !== 1) throw changed();
      }),
    remove: (ownerId: string, target: Target) =>
      boundary(async () => {
        const match = matches(ownerId, target);
        const row = await db
          .select()
          .from(repos)
          .where(
            and(
              match,
              eq(repos.visibility, target.visibility),
              sql`(${repos.status}='ready' or (${deleting}))`,
            ),
          )
          .get();
        if (!row || !/^sr-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(row.artifactName))
          throw changed();
        const name = row.artifactName;
        const exact = and(match, eq(repos.artifactName, name));
        const budget = new ArtifactBudget();
        // Never trust a browser-supplied storage name or proceed on an ambiguous lookup.
        const repo = await budget
          .run(() => artifacts.get(name))
          .catch((error) => {
            if (artifactFailure(error).reason === "missing" && row.status === "failed")
              return undefined;
            throw error;
          });
        if (repo) {
          try {
            verifiedRemote(config, name, await budget.run(() => repo.info()));
          } finally {
            repo[Symbol.dispose]();
          }
        }
        if (row.status === "ready") {
          const [lock] = await makeAtomicBatch(binding)([
            db.run(sql`UPDATE repos SET status='failed',visibility='private',request_key=NULL
 WHERE id=${row.id} AND owner_id=${ownerId} AND name=${row.name} AND artifact_name=${name} AND status='ready' AND visibility=${target.visibility}`),
            db.run(sql`INSERT INTO released_repository_requests(owner_id,repository_id,artifact_name,request_key)
 SELECT ${ownerId},${row.id},${name},${row.requestKey ?? `deleted:${row.id}`} WHERE changes()=1`),
          ]);
          if (lock.meta.changes !== 1) throw changed();
        }
        if (repo) {
          const result = await budget.run(() => artifacts.delete(name));
          if (typeof result !== "boolean") throw new SettingsError({ reason: "unavailable" });
        }
        const fence = and(exact, deleting);
        const [, removed] = await db.batch([
          db
            .delete(repositoryInitializations)
            .where(
              and(
                eq(repositoryInitializations.repoId, row.id),
                sql`exists (select 1 from repos where ${fence})`,
              ),
            ),
          db.delete(repos).where(fence),
        ]);
        if (removed.meta.changes !== 1) throw changed();
      }),
  };
}
