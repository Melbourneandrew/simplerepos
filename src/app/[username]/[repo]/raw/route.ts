import { content } from "@/modules/repositories/data/fixtures";
import { repositories } from "@/modules/repositories/server/queries";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ username: string; repo: string }> },
) {
  const { username, repo } = await params;
  const exists = (await repositories()).some(
    (r) => r.owner === username && r.name === repo && !r.empty,
  );
  const path = new URL(request.url).searchParams.get("path") || "";
  const text = content(path, repo);
  return new Response(exists && text !== undefined ? text : "Not found", {
    status: exists && text !== undefined ? 200 : 404,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    },
  });
}
