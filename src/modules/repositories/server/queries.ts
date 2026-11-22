import "server-only";
import { Context, Effect, Layer, Schema } from "effect";
import { cookies } from "next/headers";
import { samples } from "../data/fixtures";
import { type Repo, RepoSchema } from "../domain/repository";

export class PreviewReadError extends Schema.TaggedError<PreviewReadError>()("PreviewReadError", {
  cause: Schema.Defect(),
}) {}
export class PreviewRepositories extends Context.Service<
  PreviewRepositories,
  {
    readonly list: () => Effect.Effect<readonly Repo[], PreviewReadError>;
  }
>()("simplerepos/repositories/PreviewRepositories") {}
const decodeRepos = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(RepoSchema)));
const previewLayer = Layer.succeed(
  PreviewRepositories,
  PreviewRepositories.of({
    list: Effect.fn("PreviewRepositories.list")(function* () {
      const store = yield* Effect.tryPromise({
        try: () => cookies(),
        catch: (cause) => new PreviewReadError({ cause }),
      });
      const raw = store.get("preview_repos")?.value;
      const created = raw
        ? yield* decodeRepos(raw).pipe(Effect.catchTag("SchemaError", () => Effect.succeed([])))
        : [];
      return [...samples, ...created];
    }),
  }),
);
export async function repositories() {
  return Effect.runPromise(
    Effect.gen(function* () {
      const service = yield* PreviewRepositories;
      return yield* service.list();
    }).pipe(Effect.provide(previewLayer)),
  );
}
export async function viewer() {
  const value = (await cookies()).get("preview_username")?.value;
  return value && /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/.test(value) ? value : "andrew";
}
