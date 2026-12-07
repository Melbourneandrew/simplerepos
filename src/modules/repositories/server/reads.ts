import { Context, Effect, Layer, Schema } from "effect";
import {
  type DirectoryScope,
  makeRepositoryMetadata,
  type RepositoryMetadata,
} from "../../database/repository-metadata";
import { validRefName } from "../../git/protocol";
import {
  CommitHash,
  directoryCursor,
  historyCursor,
  readDirectoryCursor,
  readHistoryCursor,
} from "../domain/cursors";
import { type ArtifactConfiguration, RepositoryError } from "../domain/input";
import {
  ArtifactBudget,
  ArtifactError,
  type ArtifactRemote,
  discoverBranches,
  verifiedRemote,
  withArtifact,
} from "./artifacts";
import {
  ContentError,
  type ReadCall,
  readCommitDetails,
  readContent,
  readHistory,
  readRaw,
} from "./content";

import { type PublicObjectCache, publicObjects } from "./object-cache";

const Selection = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("default") }),
  Schema.Struct({
    kind: Schema.Literal("branch"),
    name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(65516)),
  }),
  Schema.Struct({ kind: Schema.Literal("commit"), hash: CommitHash }),
]);
export type RevisionSelection = typeof Selection.Type;
export type ReadRequest = { owner: string; name: string; viewerId?: string };
export class SnapshotError extends Schema.TaggedError<SnapshotError>()("SnapshotError", {
  reason: Schema.Literals([
    "missing_commit",
    "missing_path",
    "oversized",
    "unsupported",
    "unavailable",
    "timeout",
    "budget",
  ]),
  revision: CommitHash,
  limit: Schema.optional(Schema.Struct({ resource: Schema.String, maximum: Schema.Number })),
}) {}
const summary = (repository: RepositoryMetadata, viewerId?: string) => ({
  owner: repository.owner,
  name: repository.name,
  description: repository.description,
  visibility: repository.visibility,
  createdAt: repository.createdAt,
  defaultBranch: repository.defaultBranch,
  isOwner: repository.ownerId === viewerId,
});
type Snapshot = {
  repository: ReturnType<typeof summary>;
  branches: { name: string; hash: string }[];
} & ({ kind: "empty" } | { kind: "resolved"; revision: string; selectedBranch: string | null });
const contentFailure = (error: ArtifactError) =>
  new ContentError({
    reason: ["oversized", "unsupported", "timeout", "budget"].includes(error.reason)
      ? (error.reason as "oversized" | "unsupported" | "timeout" | "budget")
      : "unavailable",
  });
const unavailable = (error: ArtifactError) =>
  error.reason === "missing" ||
  error.reason === "exists" ||
  error.reason === "in_progress" ||
  error.reason === "mapping"
    ? new ArtifactError({ reason: "unavailable" })
    : error;

export function makeRepositoryReads(
  metadata: ReturnType<typeof makeRepositoryMetadata>,
  artifacts: Pick<Artifacts, "get">,
  configuration: ArtifactConfiguration,
  options: {
    fetcher?: typeof fetch;
    budget?: () => ArtifactBudget;
    cache?: PublicObjectCache | false;
  } = {},
) {
  const freshBudget = () => options.budget?.() ?? new ArtifactBudget();
  const timed = <A, E>(effect: Effect.Effect<A, E>, budget: ArtifactBudget) =>
    effect.pipe(
      Effect.timeoutOrElse({
        duration: budget.remaining,
        orElse: () => Effect.fail(new ArtifactError({ reason: "timeout" })),
      }),
    );
  const authorize = Effect.fn("RepositoryReads.authorize")(function* (
    request: ReadRequest,
    budget: ArtifactBudget,
  ) {
    const repository = yield* timed(
      metadata.findAuthorized(request.owner, request.name, request.viewerId),
      budget,
    );
    if (!repository) return yield* new RepositoryError({ reason: "not_found" });
    const initialization = yield* timed(metadata.initialization(repository.id), budget);
    if (initialization && initialization.status !== "complete")
      return yield* new RepositoryError({ reason: "initializing" });
    return repository;
  });
  const scoped = Effect.fn("RepositoryReads.scoped")(function* <A, E>(
    repository: RepositoryMetadata,
    budget: ArtifactBudget,
    use: (
      repo: ArtifactsRepo,
      remote: ArtifactRemote,
      budget: ArtifactBudget,
      call: ReadCall,
      info: ArtifactsRepoInfo,
    ) => Effect.Effect<A, E>,
  ) {
    const call: ReadCall = (operation) =>
      budget.call(operation).pipe(Effect.mapError(contentFailure));
    return yield* withArtifact(
      artifacts,
      configuration,
      repository.artifactName,
      budget,
      (repo, remote, info) =>
        Effect.gen(function* () {
          let staged: ReturnType<PublicObjectCache["scope"]> | undefined;
          // No cache lookup until fresh D1 authorization and exact live mapping succeed.
          if (repository.visibility === "public" && options.cache !== false) {
            try {
              staged = (options.cache ?? publicObjects).scope([
                configuration.accountId,
                configuration.namespace,
                repository.ownerId,
                repository.id,
                repository.artifactName,
                info.id,
                remote,
              ]);
              call.objects = staged;
            } catch {
              /* cache failure falls through to native reads */
            }
          }
          yield* Effect.addFinalizer(() => Effect.sync(() => staged?.discard()));
          const result = yield* use(repo, remote, budget, call, info);
          if (staged?.pending() && budget.remaining > 100) {
            // Do not publish candidates if visibility/mapping changed during native IO.
            const eligible = yield* Effect.gen(function* () {
              const current = yield* timed(
                metadata.findAuthorized(repository.owner, repository.name),
                budget,
              );
              if (
                current?.visibility !== "public" ||
                current.id !== repository.id ||
                current.ownerId !== repository.ownerId ||
                current.artifactName !== repository.artifactName
              )
                return false;
              const initialization = yield* timed(metadata.initialization(current.id), budget);
              if (initialization && initialization.status !== "complete") return false;
              const fresh = yield* budget.call(() => repo.info());
              return yield* Effect.try({
                try: () =>
                  fresh.id === info.id &&
                  verifiedRemote(configuration, repository.artifactName, fresh) === remote,
                catch: () => new ArtifactError({ reason: "mapping" }),
              });
            }).pipe(
              Effect.catch(() => Effect.succeed(false)),
              Effect.timeoutOrElse({
                duration: Math.min(1000, budget.remaining / 2),
                orElse: () => Effect.succeed(false),
              }),
            );
            if (eligible) staged.publish();
          }
          return result;
        }).pipe(Effect.scoped),
    ).pipe(
      Effect.mapError((error) => (error instanceof ArtifactError ? unavailable(error) : error)),
    );
  });
  const pinned = Effect.fn("RepositoryReads.pinned")(function* <A>(
    request: ReadRequest,
    hash: string,
    use: (
      repo: ArtifactsRepo,
      call: ReadCall,
      repository: RepositoryMetadata,
    ) => Effect.Effect<A, ContentError | RepositoryError>,
  ) {
    const budget = freshBudget();
    const repository = yield* authorize(request, budget);
    const revision = yield* Schema.decodeUnknownEffect(CommitHash)(hash).pipe(
      Effect.mapError(() => new RepositoryError({ reason: "request" })),
    );
    const result = yield* scoped(repository, budget, (repo, _remote, _budget, call) =>
      use(repo, call, repository),
    ).pipe(
      Effect.mapError((error) => {
        if (error instanceof RepositoryError) return error;
        const failure = error instanceof ContentError ? error : contentFailure(error);
        return new SnapshotError({ reason: failure.reason, revision, limit: failure.limit });
      }),
    );
    return { repository: summary(repository, request.viewerId), revision, result };
  });
  // One authorization/default-branch boundary for resolution and content browsing.
  // The callback decides whether to verify just the commit or also read its content.
  const withSnapshot = Effect.fn("RepositoryReads.withSnapshot")(function* <A>(
    request: ReadRequest,
    selection: RevisionSelection,
    use: (
      repo: ArtifactsRepo,
      call: ReadCall,
      snapshot: Snapshot,
    ) => Effect.Effect<A, ContentError | RepositoryError>,
  ) {
    const budget = freshBudget();
    const repository = yield* authorize(request, budget);
    const selected = yield* Schema.decodeUnknownEffect(Selection)(selection).pipe(
      Effect.mapError(() => new RepositoryError({ reason: "request" })),
    );
    let revision = selected.kind === "commit" ? selected.hash : undefined;
    return yield* scoped(repository, budget, (repo, remote, budget, call, info) =>
      Effect.gen(function* () {
        let branches: { name: string; hash: string }[] = [];
        if (selected.kind !== "commit") {
          const branch = selected.kind === "branch" ? selected.name : repository.defaultBranch;
          if (branch === null) {
            // Only authoritative never-pushed metadata proves emptiness. Ambiguous
            // state is recoverable through the explicit Branches view, never discovery here.
            if (info.lastPushAt !== null)
              return yield* new RepositoryError({ reason: "initializing" });
            return yield* use(repo, call, {
              kind: "empty",
              repository: summary(repository, request.viewerId),
              branches,
            });
          }
          const ref = `refs/heads/${branch}`;
          if (validRefName(ref) && new TextEncoder().encode(ref).byteLength <= 65516) {
            // Native log accepts branches, tags and hashes without an exact-ref guarantee.
            // Its result cannot prove this branch exists (or distinguish a same-name
            // tag/hash). Resolve only through a complete, validated advertisement.
            // Discovery failures propagate; only confirmed absence means missing.
            const discovered = yield* discoverBranches(repo, remote, budget, options.fetcher);
            revision = discovered.find((candidate) => candidate.name === branch)?.hash;
          }
          if (revision) branches = [{ name: branch, hash: revision }];
          if (!revision)
            return yield* new RepositoryError({
              reason: selected.kind === "default" ? "default_missing" : "revision_missing",
            });
        }
        if (!revision) return yield* new RepositoryError({ reason: "revision_missing" });
        return yield* use(repo, call, {
          kind: "resolved",
          repository: summary(repository, request.viewerId),
          branches,
          revision,
          selectedBranch:
            selected.kind === "commit"
              ? null
              : selected.kind === "branch"
                ? selected.name
                : repository.defaultBranch,
        });
      }),
    ).pipe(
      Effect.mapError((error) => {
        if (error instanceof RepositoryError) return error;
        const failure = error instanceof ContentError ? error : contentFailure(error);
        return revision
          ? new SnapshotError({ reason: failure.reason, revision, limit: failure.limit })
          : failure;
      }),
    );
  });
  return {
    directory: Effect.fn("RepositoryReads.directory")(function* (
      scope: DirectoryScope,
      viewerId: string | undefined,
      query: string,
      cursor?: string,
    ) {
      const budget = freshBudget();
      if (scope.kind === "owner" && !(yield* timed(metadata.owner(scope.owner), budget)))
        return yield* new RepositoryError({ reason: "not_found" });
      const binding = {
        scope: scope.kind === "owner" ? `owner:${scope.owner}` : scope.kind,
        viewer: viewerId ?? null,
        query: query.trim(),
      };
      const after = yield* readDirectoryCursor(cursor, binding);
      const page = yield* timed(metadata.directory(scope, viewerId, query, after), budget);
      return {
        repositories: page.repositories,
        next: page.next ? directoryCursor(page.next, binding) : undefined,
      };
    }),
    branches: Effect.fn("RepositoryReads.branches")(function* (request: ReadRequest) {
      const budget = freshBudget();
      const repository = yield* authorize(request, budget);
      const branches = yield* scoped(repository, budget, (repo, remote, budget) =>
        discoverBranches(repo, remote, budget, options.fetcher),
      );
      return { repository: summary(repository, request.viewerId), branches };
    }),
    resolve: (request: ReadRequest, selection: RevisionSelection = { kind: "default" }) =>
      withSnapshot(request, selection, (repo, call, snapshot) =>
        Effect.gen(function* () {
          if (snapshot.kind === "resolved") yield* readCommitDetails(repo, call, snapshot.revision);
          return snapshot;
        }),
      ),
    browse: (
      request: ReadRequest,
      selection: RevisionSelection = { kind: "default" },
      path: readonly string[] = [],
    ) =>
      withSnapshot(request, selection, (repo, call, snapshot) =>
        Effect.gen(function* () {
          if (snapshot.kind === "empty") {
            if (path.length > 0) return yield* new RepositoryError({ reason: "revision_missing" });
            return snapshot;
          }
          const content = yield* readContent(repo, call, snapshot.revision, path);
          return { ...snapshot, kind: "content" as const, ...content };
        }),
      ),
    raw: (request: ReadRequest, hash: string, path: readonly string[]) =>
      pinned(request, hash, (repo, call) => readRaw(repo, call, hash, path)),
    commit: (request: ReadRequest, hash: string) =>
      pinned(request, hash, (repo, call) => readCommitDetails(repo, call, hash)),
    history: (request: ReadRequest, hash: string, cursor?: string) =>
      pinned(request, hash, (repo, call, repository) =>
        Effect.gen(function* () {
          const offset = yield* readHistoryCursor(cursor, repository.id, hash);
          const page = yield* readHistory(repo, call, hash, offset);
          return {
            ...page,
            next: page.hasMore ? historyCursor(repository.id, hash, offset + 50) : undefined,
          };
        }),
      ),
  };
}
export class RepositoryReads extends Context.Service<
  RepositoryReads,
  ReturnType<typeof makeRepositoryReads>
>()("simplerepos/repositories/RepositoryReads") {
  static layer(binding: D1Database, artifacts: Artifacts, configuration: ArtifactConfiguration) {
    return Layer.succeed(
      RepositoryReads,
      makeRepositoryReads(makeRepositoryMetadata(binding), artifacts, configuration),
    );
  }
}
