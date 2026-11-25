import { Effect } from "effect";
export type Failure = {
  reason: string;
  revision?: string;
  limit?: { resource: string; maximum: number };
};
export async function readOutcome<A, E>(effect: Effect.Effect<A, E>) {
  try {
    return await Effect.runPromise(
      effect.pipe(
        Effect.match({
          onSuccess: (value) => ({ ok: true as const, value }),
          onFailure: (error) => ({ ok: false as const, error: failure(error) }),
        }),
      ),
    );
  } catch {
    return { ok: false as const, error: { reason: "unavailable" } as Failure };
  }
}
export function failure(error: unknown): Failure {
  if (typeof error !== "object" || error === null || !("reason" in error))
    return { reason: "unavailable" };
  const value = error as Failure;
  return { reason: value.reason, revision: value.revision, limit: value.limit };
}
export function failureMessage(error: Failure): string {
  switch (error.reason) {
    case "not_found":
      return "Repository unavailable. It may not exist or you may not have access.";
    case "default_missing":
      return "The established default branch is missing. Select a remaining branch.";
    case "revision_missing":
    case "missing_commit":
      return "The selected revision is unavailable. No replacement revision has been loaded.";
    case "missing_path":
      return "This path is unavailable at the selected revision.";
    case "initializing":
      return "The first push is still being reconciled. Try again shortly; the repository is not known to be empty.";
    case "oversized":
      return `Preview unavailable: browsing limit exceeded${error.limit ? ` (${error.limit.resource}: ${error.limit.maximum})` : ""}. Inline previews are limited to 512 KiB, directories to 1,000 entries, paths to 32 segments / 2,048 UTF-8 bytes, and branch discovery to 1,000 branches / 1 MiB. Use Git for larger content.`;
    case "unsupported":
      return "Inline preview unavailable: binary, invalid UTF-8, or unsupported content. No partial preview is shown.";
    case "request":
      return "The requested view or query is invalid.";
    case "path_limit":
      return "Path browsing limit exceeded: at most 32 segments and 2,048 UTF-8 bytes.";
    default:
      return "Repository data is temporarily unavailable. Retry this view without changing its revision.";
  }
}
