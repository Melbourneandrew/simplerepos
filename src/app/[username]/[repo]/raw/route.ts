import { browserContext } from "@/modules/layout/server";
import { readOutcome } from "@/modules/repositories/browser/outcome";
import { exactPath } from "@/modules/repositories/browser/urls";
import { rawResponse, repositoryHeaders } from "@/modules/repositories/server/http";
export const dynamic = "force-dynamic";
export const revalidate = 0;
function errorResponse(text: string, status: number) {
  return new Response(text, {
    status,
    headers: { ...repositoryHeaders, "Content-Type": "text/plain; charset=utf-8" },
  });
}
export async function GET(
  request: Request,
  { params }: { params: Promise<{ username: string; repo: string }> },
) {
  const { username, repo } = await params;
  const query = new URL(request.url).searchParams;
  let path: string[];
  const revision = query.get("rev");
  try {
    if (query.getAll("rev").length !== 1 || !revision || !/^[a-f0-9]{40}$/.test(revision))
      return errorResponse("A single pinned commit is required.", 400);
    path = exactPath(query.getAll("path"));
    if (!path.length) return errorResponse("A file path is required.", 400);
  } catch {
    return errorResponse(
      "Invalid path or path browsing limit exceeded (32 segments / 2,048 UTF-8 bytes).",
      400,
    );
  }
  let context: Awaited<ReturnType<typeof browserContext>>;
  try {
    context = await browserContext();
  } catch {
    return errorResponse("Repository data is temporarily unavailable. Retry this URL.", 503);
  }
  const outcome = await readOutcome(
    context.reads.raw(
      { owner: username, name: repo, viewerId: context.viewer?.id },
      revision,
      path,
    ),
  );
  if (outcome.ok) return rawResponse(outcome.value.result);
  switch (outcome.error.reason) {
    case "not_found":
    case "missing_commit":
    case "missing_path":
      return errorResponse("File unavailable.", 404);
    case "oversized":
      return errorResponse(
        "Raw download limit exceeded (10 MiB). Obtain this file with Git; no partial download was returned.",
        413,
      );
    case "unsupported":
      return errorResponse("This entry cannot be downloaded as a regular file. Use Git.", 415);
    case "request":
      return errorResponse("Invalid raw request.", 400);
    default:
      return errorResponse(
        "Repository data is temporarily unavailable. Retry this pinned URL.",
        503,
      );
  }
}
