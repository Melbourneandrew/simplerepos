import { getCloudflareContext } from "@opennextjs/cloudflare";
import { Effect, Schema } from "effect";
import { makePersistence } from "../database/persistence";
import { makeRepositoryMetadata } from "../database/repository-metadata";
import { ArtifactConfiguration } from "../repositories/domain/input";
import { makeGitCredentials } from "./credentials";
import { exchangeErrorResponse, makeGitExchange } from "./exchange";
import { makeInitialization } from "./initialization";
import { makeGitPolicy, policyErrorResponse } from "./policy";

/** Only framework/context adaptation lives here. No browser session or Access redirect. */
export async function dispatchGit(request: Request): Promise<Response> {
  try {
    const { env, ctx } = await getCloudflareContext({ async: true });
    const configuration = await Effect.runPromise(
      Schema.decodeUnknownEffect(ArtifactConfiguration)({
        accountId: env.ARTIFACTS_ACCOUNT_ID,
        namespace: env.ARTIFACTS_NAMESPACE,
      }),
    );
    const persistence = makePersistence(env.DB);
    const metadata = makeRepositoryMetadata(env.DB);
    const policy = makeGitPolicy(makeGitCredentials(persistence), metadata, env.CANONICAL_ORIGIN);
    const exchange = makeGitExchange(
      makeInitialization(persistence, metadata),
      env.ARTIFACTS,
      configuration,
    );
    return await exchange(
      request,
      policy.authorize(request),
      (task) => ctx.waitUntil(task),
      policyErrorResponse,
    );
  } catch {
    return exchangeErrorResponse();
  }
}
