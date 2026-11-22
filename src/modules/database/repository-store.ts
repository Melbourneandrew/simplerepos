import { and, eq, or } from "drizzle-orm";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { database } from "./client";
import { repos, users } from "./schema";
export class RepositoryStorageError extends Schema.TaggedError<RepositoryStorageError>()(
  "RepositoryStorageError",
  { cause: Schema.Defect() },
) {}
export type StoredRepository = typeof repos.$inferSelect;
export class RepositoryStore extends Context.Service<
  RepositoryStore,
  {
    readonly findVisible: (
      owner: string,
      name: string,
      viewerId: Option.Option<string>,
    ) => Effect.Effect<Option.Option<StoredRepository>, RepositoryStorageError>;
  }
>()("simplerepos/database/RepositoryStore") {
  static layer(binding: D1Database) {
    const db = database(binding);
    return Layer.succeed(
      RepositoryStore,
      RepositoryStore.of({
        findVisible: Effect.fn("RepositoryStore.findVisible")(function* (owner, name, viewerId) {
          const visible = Option.match(viewerId, {
            onNone: () => eq(repos.visibility, "public"),
            onSome: (id) => or(eq(repos.visibility, "public"), eq(repos.ownerId, id)),
          });
          const rows = yield* Effect.tryPromise({
            try: () =>
              db
                .select({ repo: repos })
                .from(repos)
                .innerJoin(users, eq(repos.ownerId, users.id))
                .where(
                  and(
                    eq(users.username, owner),
                    eq(repos.name, name),
                    eq(repos.status, "ready"),
                    visible,
                  ),
                )
                .limit(1),
            catch: (cause) => new RepositoryStorageError({ cause }),
          });
          return Option.fromNullishOr(rows[0]?.repo);
        }),
      }),
    );
  }
}
