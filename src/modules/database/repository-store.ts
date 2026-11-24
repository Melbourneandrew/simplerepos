import { Context, Effect, Layer, Option, Schema } from "effect";
import { makeRepositoryMetadata } from "./repository-metadata";
import type { repos } from "./schema";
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
    const metadata = makeRepositoryMetadata(binding);
    return Layer.succeed(
      RepositoryStore,
      RepositoryStore.of({
        findVisible: Effect.fn("RepositoryStore.findVisible")(function* (owner, name, viewerId) {
          const row = yield* metadata
            .findAuthorized(owner, name, Option.getOrUndefined(viewerId))
            .pipe(Effect.mapError((cause) => new RepositoryStorageError({ cause })));
          return Option.fromNullishOr(row);
        }),
      }),
    );
  }
}
