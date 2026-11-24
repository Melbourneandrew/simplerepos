import { Effect, Schema } from "effect";
import { hash } from "../auth/server/security";
import type { Persistence } from "../database/persistence";
import type { RepositoryMetadata, RepositoryMetadataStore } from "../database/repository-metadata";
import { type GitBranchRef, validRefName } from "./protocol";
import {
  MAX_PUSH_COMMAND_BYTES,
  parsePushCommands,
  parsePushReport,
  type RefUpdate,
  ZERO_OID,
} from "./push-protocol";

export class InitializationError extends Schema.TaggedError<InitializationError>()(
  "InitializationError",
  {
    reason: Schema.Literals(["busy", "unavailable", "protocol"]),
  },
) {}
const unavailable = () => new InitializationError({ reason: "unavailable" });
const protocol = () => new InitializationError({ reason: "protocol" });
const attempt = <A>(f: () => A) => Effect.try({ try: f, catch: protocol });
export type InitializationLease = { repoId: string; operationId: string; prefix: Uint8Array };
type Store = Pick<
  Persistence["Service"],
  "claimInitialization" | "uncertainInitialization" | "finishInitialization"
>;
type Metadata = Pick<RepositoryMetadataStore["Service"], "initialization" | "findAuthorized">;
const Stored = Schema.Struct({
  version: Schema.Literal(1),
  prefix: Schema.String.check(Schema.isMaxLength(1_398_104)),
  baselineMatches: Schema.Boolean,
});
const Outcome = Schema.Struct({
  version: Schema.Literal(1),
  kind: Schema.Literal("verified"),
  branch: Schema.NullOr(Schema.String),
  digest: Schema.String,
});
function encode(bytes: Uint8Array) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
function decode(text: string) {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  if (bytes.length > MAX_PUSH_COMMAND_BYTES || encode(bytes) !== text) throw protocol();
  return bytes;
}
function commands(prefix: Uint8Array) {
  const parsed = parsePushCommands(prefix);
  if (!parsed || parsed.prefixLength !== prefix.length) throw protocol();
  return parsed;
}
function choose(updates: RefUpdate[]) {
  const names = updates
    .filter(
      (u) => u.oldOid === ZERO_OID && u.newOid !== ZERO_OID && u.ref.startsWith("refs/heads/"),
    )
    .map((u) => u.ref.slice(11));
  return names.includes("main") ? "main" : (names.sort()[0] ?? null);
}
/** Only call after the transport's primary owner authorization. Never takes over by elapsed time. */
export function makeInitialization(store: Store, metadata: Metadata) {
  const finish = Effect.fnUntraced(function* (
    lease: InitializationLease,
    branch: string | null,
    digest: string,
  ) {
    const evidence = JSON.stringify({ version: 1, kind: "verified", branch, digest });
    // Durable verified outcome allows recovery if the subsequent atomic default write loses its acknowledgement.
    yield* store
      .uncertainInitialization(lease.repoId, lease.operationId, evidence)
      .pipe(Effect.mapError(unavailable));
    const changed = yield* store
      .finishInitialization(lease.repoId, lease.operationId, branch, evidence)
      .pipe(Effect.mapError(unavailable));
    const record = yield* metadata.initialization(lease.repoId).pipe(Effect.mapError(unavailable));
    if (
      (!changed && record?.status !== "complete") ||
      record?.operationId !== lease.operationId ||
      record.evidence !== evidence
    )
      return yield* unavailable();
  });
  const reconcile = Effect.fnUntraced(function* (
    repository: RepositoryMetadata,
    refs: GitBranchRef[],
  ) {
    const record = yield* metadata.initialization(repository.id).pipe(Effect.mapError(unavailable));
    if (!record || record.status === "complete") return;
    const stored = yield* attempt(() => {
      const value: unknown = JSON.parse(record.candidates);
      if (!Schema.is(Stored)(value)) throw protocol();
      const prefix = decode(value.prefix);
      return { ...value, prefix, commands: commands(prefix) };
    });
    const lease = { repoId: repository.id, operationId: record.operationId, prefix: stored.prefix };
    const outcome = yield* attempt(() => {
      const value: unknown = record.evidence ? JSON.parse(record.evidence) : null;
      if (!Schema.is(Outcome)(value)) return undefined;
      if (
        !/^[a-f0-9]{64}$/.test(value.digest) ||
        (value.branch !== null && !validRefName(`refs/heads/${value.branch}`))
      )
        throw protocol();
      return value;
    });
    if (outcome) return yield* finish(lease, outcome.branch, outcome.digest);
    // All target values must be positively observed after a matching pre-push baseline.
    // Old values/absence alone never prove rejection or termination. V2 can rewrite refs;
    // original targets cannot prove its complete actual outcomes, so require its report.
    const current = new Map(refs.map((ref) => [ref.name, ref.hash]));
    if (
      stored.baselineMatches &&
      stored.commands.report !== "v2" &&
      stored.commands.updates.every(
        (u) => u.oldOid !== u.newOid && (current.get(u.ref) ?? ZERO_OID) === u.newOid,
      )
    ) {
      const digest = yield* Effect.tryPromise({
        try: () => hash(JSON.stringify(refs)),
        catch: unavailable,
      });
      return yield* finish(lease, choose(stored.commands.updates), digest);
    }
    return yield* new InitializationError({ reason: "busy" });
  });
  return {
    reconcile,
    begin: Effect.fnUntraced(function* (
      repository: RepositoryMetadata,
      prefix: Uint8Array,
      refs: GitBranchRef[],
    ) {
      yield* reconcile(repository, refs);
      const current = yield* metadata
        .findAuthorized(repository.owner, repository.name, repository.ownerId)
        .pipe(Effect.mapError(unavailable));
      if (!current || current.id !== repository.id) return yield* unavailable();
      if (current.defaultBranch !== null) return undefined;
      const parsed = yield* attempt(() => commands(prefix));
      const observed = new Map(refs.map((ref) => [ref.name, ref.hash]));
      const candidates = JSON.stringify({
        version: 1,
        prefix: encode(prefix),
        baselineMatches: parsed.updates.every(
          (u) => (observed.get(u.ref) ?? ZERO_OID) === u.oldOid,
        ),
      });
      const operationId = crypto.randomUUID();
      const claimed = yield* store
        .claimInitialization(repository.id, operationId, candidates)
        .pipe(Effect.mapError(unavailable));
      if (!claimed.claimed || claimed.record?.operationId !== operationId)
        return yield* new InitializationError({ reason: "busy" });
      return { repoId: repository.id, operationId, prefix } satisfies InitializationLease;
    }),
    report: Effect.fnUntraced(function* (lease: InitializationLease, bytes: Uint8Array) {
      const result = yield* attempt(() => parsePushReport(bytes, commands(lease.prefix)));
      const digest = yield* Effect.tryPromise({
        try: () => hash(encode(bytes)),
        catch: unavailable,
      });
      yield* finish(lease, choose(result.results.filter((ref) => ref.ok)), digest);
    }),
    // Keep the original candidates and any verified outcome. Pending already blocks competing writes.
    // No fabricated "rollback", timeout takeover, or unverified all-rejected completion.
  };
}
