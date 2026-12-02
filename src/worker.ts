import worker from "../.open-next/worker.js";
import { protectResponse } from "./modules/deployment/http";

import { routeRequest } from "./modules/deployment/routing";

export * from "../.open-next/worker.js";
export default {
  async fetch(request: Request, env: CloudflareEnv, ctx: ExecutionContext): Promise<Response> {
    const routed = routeRequest(request, env.CANONICAL_ORIGIN);
    const response = protectResponse(
      routed instanceof Response ? routed : await worker.fetch(routed, env, ctx),
      new URL(request.url).pathname,
    );
    response.headers.set("x-simplerepos-source", env.SOURCE_COMMIT);
    response.headers.set("x-simplerepos-version", env.CF_VERSION_METADATA.id);
    return response;
  },
};
