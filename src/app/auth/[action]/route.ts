import { getCloudflareContext } from "@opennextjs/cloudflare";
import { Effect } from "effect";
import { decodeAuthConfiguration } from "@/modules/auth/domain/model";
import { AuthFlow } from "@/modules/auth/server/flow";
import { authUnavailable, handleAuth } from "@/modules/auth/server/http";
import { authAudience } from "@/modules/auth/sign-in-presentation";
export const dynamic = "force-dynamic";
async function dispatch(request: Request) {
  try {
    const { env } = await getCloudflareContext({ async: true });
    const configuration = await Effect.runPromise(
      decodeAuthConfiguration({
        canonicalOrigin: env.CANONICAL_ORIGIN,
        teamDomain: env.ACCESS_TEAM_DOMAIN,
        audience: authAudience(new URL(request.url).pathname, env),
      }),
    );
    const flow = await Effect.runPromise(
      AuthFlow.pipe(Effect.provide(AuthFlow.layer(env.DB, configuration))),
    );
    return await handleAuth(request, configuration, flow);
  } catch {
    return authUnavailable();
  }
}
export const GET = dispatch;
export const POST = dispatch;
export const HEAD = dispatch;
