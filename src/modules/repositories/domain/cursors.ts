import { Effect, Schema } from "effect";
import { RepositoryError } from "./input";

const Bounded = Schema.String.check(Schema.isMaxLength(256));
export const CommitHash = Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}(?![\s\S])/));
const Position = Schema.Struct({
  owner: Schema.String.check(Schema.isPattern(/^[a-z0-9-]{3,39}(?![\s\S])/)),
  name: Schema.String.check(Schema.isPattern(/^[a-z0-9._-]{1,100}(?![\s\S])/)),
});
const Directory = Schema.Struct({
  v: Schema.Literal(1),
  kind: Schema.Literal("directory"),
  scope: Bounded,
  viewer: Schema.NullOr(Bounded),
  query: Schema.String.check(Schema.isMaxLength(180)),
  after: Position,
});
const History = Schema.Struct({
  v: Schema.Literal(1),
  kind: Schema.Literal("history"),
  repository: Bounded,
  commit: CommitHash,
  offset: Schema.Number.check(
    Schema.makeFilter(
      (value) =>
        Number.isSafeInteger(value) &&
        value >= 0 &&
        value <= Number.MAX_SAFE_INTEGER - 50 &&
        value % 50 === 0,
    ),
  ),
});
export type DirectoryBinding = { scope: string; viewer: string | null; query: string };
const encode = (value: unknown) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const decode = (cursor: string): unknown => {
  if (cursor.length > 4096 || !/^[A-Za-z0-9_-]+(?![\s\S])/.test(cursor))
    throw new Error("invalid cursor");
  const bytes = Uint8Array.from(atob(cursor.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
    c.charCodeAt(0),
  );
  const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (encode(parsed) !== cursor) throw new Error("noncanonical cursor");
  return parsed;
};
const requestError = () => new RepositoryError({ reason: "request" });
export const directoryCursor = (after: typeof Position.Type, binding: DirectoryBinding) =>
  encode({ v: 1, kind: "directory", ...binding, after });
export const readDirectoryCursor = Effect.fn("readDirectoryCursor")(function* (
  cursor: string | undefined,
  binding: DirectoryBinding,
) {
  if (!cursor) return undefined;
  const parsed = yield* Effect.try({ try: () => decode(cursor), catch: requestError });
  const value = yield* Schema.decodeUnknownEffect(Directory)(parsed, {
    onExcessProperty: "error",
  }).pipe(Effect.mapError(requestError));
  if (
    value.scope !== binding.scope ||
    value.viewer !== binding.viewer ||
    value.query !== binding.query
  )
    return yield* requestError();
  return value.after;
});
export const historyCursor = (repository: string, commit: string, offset: number) =>
  encode({ v: 1, kind: "history", repository, commit, offset });
export const readHistoryCursor = Effect.fn("readHistoryCursor")(function* (
  cursor: string | undefined,
  repository: string,
  commit: string,
) {
  if (!cursor) return 0;
  const parsed = yield* Effect.try({ try: () => decode(cursor), catch: requestError });
  const value = yield* Schema.decodeUnknownEffect(History)(parsed, {
    onExcessProperty: "error",
  }).pipe(Effect.mapError(requestError));
  if (value.repository !== repository || value.commit !== commit) return yield* requestError();
  return value.offset;
});
