import { guidanceMarkdown } from "./document.generated";

/** Public installation-wide text only: no request, session, database, or bindings. */
export function guidanceResponse(head = false): Response {
  return new Response(head ? null : guidanceMarkdown, {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
