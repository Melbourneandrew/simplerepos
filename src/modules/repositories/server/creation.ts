import { Context, Effect, Layer } from "effect";
import { makePersistence } from "../../database/persistence";
import { makeRepositoryMetadata } from "../../database/repository-metadata";
import type { StoredRepository } from "../../database/repository-store";
import { type ArtifactConfiguration, RepositoryError, repositoryInput } from "../domain/input";
import { ArtifactBudget, ensureArtifact } from "./artifacts";

type CreationResult = { kind: "ready" | "resume"; repository: StoredRepository };
/** ownerId is supplied by the primary-D1 browser session boundary, never a form field. */
export function makeRepositoryCreation(
  persistence: ReturnType<typeof makePersistence>,
  metadata: ReturnType<typeof makeRepositoryMetadata>,
  artifacts: Pick<Artifacts, "get" | "create">,
  configuration: ArtifactConfiguration,
) {
  return {
    create: Effect.fn("RepositoryCreation.create")(function* (
      ownerId: string | undefined,
      input: Parameters<typeof repositoryInput>[0],
    ) {
      if (!ownerId) return yield* new RepositoryError({ reason: "unauthenticated" });
      const validated = yield* repositoryInput(input);
      const reservation = yield* persistence
        .reserveRepository({
          ...validated,
          ownerId,
          id: crypto.randomUUID(),
          artifactName: `sr-${crypto.randomUUID()}`,
        })
        .pipe(
          Effect.map(({ repository }) => ({ kind: "reserved" as const, repository })),
          Effect.catch((error) =>
            Effect.gen(function* () {
              if (
                error.reason !== "conflict" ||
                (yield* metadata.request(ownerId, validated.requestKey))
              )
                return yield* error;
              const pending = yield* metadata.reservation(ownerId, validated.name);
              if (!pending || pending.status === "ready" || !pending.requestKey)
                return yield* error;
              // A fresh conflicting key must not silently alias another operation.
              // Present an explicit resume result with the original immutable settings
              // and key. Only a subsequent owner POST using that key performs recovery.
              return { kind: "resume" as const, repository: pending };
            }),
          ),
        );
      const repository = reservation.repository;
      if (reservation.kind === "resume")
        return { kind: "resume", repository } satisfies CreationResult;
      if (repository.status === "ready")
        return { kind: "ready", repository } satisfies CreationResult;
      const ready = () =>
        persistence
          .repositoryForOwner(ownerId, repository.id)
          .pipe(
            Effect.map(
              (row) => row?.status === "ready" && row.artifactName === repository.artifactName,
            ),
          );
      yield* ensureArtifact(
        artifacts,
        configuration,
        repository.artifactName,
        repository.description,
        new ArtifactBudget(),
        ready,
      ).pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            // Never release capacity on timeout/unavailable, nor roll back another
            // reconciler's ready transition. Persistence only marks non-ready rows.
            yield* persistence
              .markRepository(ownerId, repository.id, repository.artifactName, "failed")
              .pipe(Effect.ignore);
            return yield* error;
          }),
        ),
      );
      yield* persistence.markRepository(ownerId, repository.id, repository.artifactName, "ready");
      const confirmed = yield* persistence.repositoryForOwner(ownerId, repository.id);
      if (confirmed?.status !== "ready" || confirmed.artifactName !== repository.artifactName)
        return yield* new RepositoryError({ reason: "unavailable" });
      return { kind: "ready", repository: confirmed } satisfies CreationResult;
    }),
  };
}
export class RepositoryCreation extends Context.Service<
  RepositoryCreation,
  ReturnType<typeof makeRepositoryCreation>
>()("simplerepos/repositories/RepositoryCreation") {
  static layer(binding: D1Database, artifacts: Artifacts, configuration: ArtifactConfiguration) {
    return Layer.succeed(
      RepositoryCreation,
      makeRepositoryCreation(
        makePersistence(binding),
        makeRepositoryMetadata(binding),
        artifacts,
        configuration,
      ),
    );
  }
}
