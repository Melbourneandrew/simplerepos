import { Effect, Schema } from "effect";
import type { Repo } from "./repository";

const reserved = new Set([
  "api",
  "auth",
  "new",
  "settings",
  "login",
  "logout",
  "signup",
  "assets",
  "admin",
  "tokens",
  "health",
  "design",
]);
export const RepositoryName = Schema.String.check(
  Schema.isPattern(/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/),
);
const CreateRepository = Schema.Struct({
  name: RepositoryName,
  description: Schema.String.check(Schema.isMaxLength(180)),
  visibility: Schema.Literals(["public", "private"]),
});
export class CreateRepositoryError extends Schema.TaggedError<CreateRepositoryError>()(
  "CreateRepositoryError",
  {
    reason: Schema.Literals(["name", "exists", "limit"]),
  },
) {}
export const validateRepositoryName = Effect.fn("validateRepositoryName")(function* (
  input: unknown,
) {
  const name = yield* Schema.decodeUnknownEffect(RepositoryName)(input).pipe(
    Effect.mapError(() => new CreateRepositoryError({ reason: "name" })),
  );
  if (reserved.has(name)) return yield* new CreateRepositoryError({ reason: "name" });
  return name;
});
export const prepareRepository = Effect.fn("prepareRepository")(function* (
  input: unknown,
  owner: string,
  existing: readonly Repo[],
) {
  const data = yield* Schema.decodeUnknownEffect(CreateRepository)(input).pipe(
    Effect.mapError(() => new CreateRepositoryError({ reason: "name" })),
  );
  yield* validateRepositoryName(data.name);
  if (existing.some((r) => r.owner === owner && r.name === data.name))
    return yield* new CreateRepositoryError({ reason: "exists" });
  if (existing.filter((r) => r.empty).length >= 6)
    return yield* new CreateRepositoryError({ reason: "limit" });
  return { owner, ...data, language: "Empty", updated: "just now", empty: true } satisfies Repo;
});
