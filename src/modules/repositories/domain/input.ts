import { Effect, Schema } from "effect";

export class RepositoryError extends Schema.TaggedError<RepositoryError>()("RepositoryError", {
  reason: Schema.Literals([
    "name",
    "description",
    "visibility",
    "request",
    "not_found",
    "unauthenticated",
    "unavailable",
    "initializing",
    "default_missing",
    "revision_missing",
    "mapping",
    "busy",
  ]),
  revision: Schema.optionalKey(Schema.String),
}) {}
const Name = Schema.String.check(Schema.isPattern(/^[a-z0-9._-]{1,100}(?![\s\S])/));
const Create = Schema.Struct({
  name: Name,
  description: Schema.String.check(Schema.isMaxLength(180)),
  visibility: Schema.Literals(["public", "private"]),
  requestKey: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}(?![\s\S])/)),
});
export const normalizeRepositoryName = Effect.fn("normalizeRepositoryName")(function* (
  input: unknown,
) {
  const name = yield* Schema.decodeUnknownEffect(Name)(
    typeof input === "string" ? input.trim().toLowerCase() : input,
  ).pipe(Effect.mapError(() => new RepositoryError({ reason: "name" })));
  if (name === "." || name === ".." || name.endsWith(".git"))
    return yield* new RepositoryError({ reason: "name" });
  return name;
});
export const repositoryInput = Effect.fn("repositoryInput")(function* (input: {
  name: unknown;
  description?: unknown;
  visibility?: unknown;
  requestKey: unknown;
}) {
  const name = yield* normalizeRepositoryName(input.name);
  const description = yield* Schema.decodeUnknownEffect(Create.fields.description)(
    input.description ?? "",
  ).pipe(Effect.mapError(() => new RepositoryError({ reason: "description" })));
  const visibility = yield* Schema.decodeUnknownEffect(Create.fields.visibility)(
    input.visibility ?? "private",
  ).pipe(Effect.mapError(() => new RepositoryError({ reason: "visibility" })));
  const requestKey = yield* Schema.decodeUnknownEffect(Create.fields.requestKey)(
    input.requestKey,
  ).pipe(Effect.mapError(() => new RepositoryError({ reason: "request" })));
  return { name, description, visibility, requestKey };
});
export const ArtifactConfiguration = Schema.Struct({
  accountId: Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}(?![\s\S])/)),
  namespace: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}(?![\s\S])/)),
});
export type ArtifactConfiguration = typeof ArtifactConfiguration.Type;
export const decodeArtifactConfiguration = (input: unknown) =>
  Schema.decodeUnknownEffect(ArtifactConfiguration)(input).pipe(
    Effect.mapError(() => new RepositoryError({ reason: "mapping" })),
  );
