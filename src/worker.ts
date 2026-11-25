import worker from "../.open-next/worker.js";
import { canonicalRequest, protectResponse } from "./modules/deployment/http";

export * from "../.open-next/worker.js";
export default {
  async fetch(request: Request, env: CloudflareEnv, ctx: ExecutionContext): Promise<Response> {
    if (!canonicalRequest(request, env.CANONICAL_ORIGIN))
      return new Response("Unavailable origin\n", {
        status: 421,
        headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
      });
    const response = protectResponse(
      await worker.fetch(request, env, ctx),
      new URL(request.url).pathname,
    );
    response.headers.set("x-simplerepos-source", env.SOURCE_COMMIT);
    response.headers.set("x-simplerepos-version", env.CF_VERSION_METADATA.id);
    return response;
  },
};
