import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { Effect, Schema } from "effect";
import { headers } from "next/headers";
import { cache } from "react";
import { AUTH_COOKIES, AuthError } from "../auth/domain/model";
import { makeExchangeStore } from "../auth/server/exchange-store";
import { makeAuthFlow } from "../auth/server/flow";
import { readAuthCookie } from "../auth/server/http";
import { makePersistence } from "../database/persistence";
import { makeRepositoryMetadata } from "../database/repository-metadata";
import { makeGitCredentials } from "../git/credentials";
import { ArtifactConfiguration } from "../repositories/domain/input";
import { makeRepositoryCreation } from "../repositories/server/creation";
import { makeRepositoryReads } from "../repositories/server/reads";
import { makeSettings } from "../repositories/server/settings";

/** React cache deduplicates within one render, never across requests or users. */
export const browserContext = cache(async () => {
  const { env } = await getCloudflareContext({ async: true });
  const h = await headers();
  const canonical = new URL(env.CANONICAL_ORIGIN);
  if (canonical.protocol !== "https:" || h.get("host")?.toLowerCase() !== canonical.host)
    throw new Error("Unavailable origin");
  const persistence = makePersistence(env.DB);
  // Session/proof reads do not require Access audience configuration; only the
  // callback verifies assertions. No authentication is fabricated if setup fails.
  const auth = makeAuthFlow(persistence, makeExchangeStore(env.DB), () =>
    Effect.fail(new AuthError({ reason: "configuration" })),
  );
  const cookies = h.get("cookie");
  const session = readAuthCookie(cookies, AUTH_COOKIES.session);
  const user = await Effect.runPromise(auth.viewer(session));
  const configuration = await Effect.runPromise(
    Schema.decodeUnknownEffect(ArtifactConfiguration)({
      accountId: env.ARTIFACTS_ACCOUNT_ID,
      namespace: env.ARTIFACTS_NAMESPACE,
    }),
  );
  const metadata = makeRepositoryMetadata(env.DB);
  return {
    viewer: user ? { id: user.id, username: user.username } : undefined,
    canonicalOrigin: canonical.origin,
    settings: makeSettings(env.DB, env.ARTIFACTS, configuration),
    reads: makeRepositoryReads(metadata, env.ARTIFACTS, configuration),
    creation: makeRepositoryCreation(persistence, metadata, env.ARTIFACTS, configuration),
    credentials: makeGitCredentials(persistence),
    metadata,
    auth,
    proof: readAuthCookie(cookies, AUTH_COOKIES.proof),
  };
});
