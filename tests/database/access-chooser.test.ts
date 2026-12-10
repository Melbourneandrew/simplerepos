/** Signed synthetic Access assertions exercise application invariants, not hosted IdP behavior. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { AUTH_COOKIES, AuthError } from "../../src/modules/auth/domain/model";
import { makeExchangeStore } from "../../src/modules/auth/server/exchange-store";
import { makeAuthFlow } from "../../src/modules/auth/server/flow";
import { handleAuth } from "../../src/modules/auth/server/http";
import { verifyAccess } from "../../src/modules/auth/server/security";
import { makePersistence } from "../../src/modules/database/persistence";
import { makeRepositoryMetadata } from "../../src/modules/database/repository-metadata";
import { makeGitCredentials } from "../../src/modules/git/credentials";
import { localD1 } from "./local-d1";

const run = Effect.runPromise;
const config = {
  canonicalOrigin: "https://simplerepos.example.com",
  teamDomain: "test.cloudflareaccess.com",
  audience: "a".repeat(64),
};
const { privateKey, publicKey } = await generateKeyPair("RS256");
const keys = createLocalJWKSet({
  keys: [{ ...(await exportJWK(publicKey)), kid: "test", alg: "RS256" }],
});
const cookieValue = (result: { cookies: { name: string; value: string }[] }, name: string) => {
  const value = result.cookies.find((c) => c.name === name)?.value;
  assert.ok(value);
  return value;
};

for (const order of [
  ["otp", "google"],
  ["google", "otp"],
] as const) {
  test(`${order.join(" then ")}: stable identity, existing assets, distinct-user isolation, retries and rollback`, async () => {
    const local = await localD1();
    try {
      await local.migrate();
      const persistence = makePersistence(local.db);
      const metadata = makeRepositoryMetadata(local.db);
      const credentials = makeGitCredentials(persistence);
      const makeFlow = (audience: string) =>
        makeAuthFlow(persistence, makeExchangeStore(local.db), (assertion) =>
          Effect.tryPromise({
            try: () => verifyAccess(assertion, { ...config, audience }, { keys }),
            catch: (e) => (e instanceof AuthError ? e : new AuthError({ reason: "unavailable" })),
          }),
        );
      const flow = makeFlow(config.audience);
      const googleAudience = "b".repeat(64);
      const googleFlow = makeFlow(googleAudience);
      const login = async (
        method: string,
        sub = "stable-subject",
        email = "same@example.invalid",
      ) => {
        const google = method === "google";
        const active = google ? googleFlow : flow;
        const other = google ? flow : googleFlow;
        const start = await run(active.start(google));
        const url = new URL(start.location, config.canonicalOrigin);
        assert.equal(url.pathname, google ? "/auth/google-callback" : "/auth/callback");
        const state = url.searchParams.get("state");
        const intent = start.cookies[0].value;
        const assertion = await new SignJWT({
          iss: `https://${config.teamDomain}`,
          aud: google ? googleAudience : config.audience,
          type: "app",
          sub,
          email,
          // Test annotation deliberately ignored by the verifier; never an auth/provider claim.
          fixture_method: method,
          exp: Math.floor(Date.now() / 1000) + 3600,
        })
          .setProtectedHeader({ alg: "RS256", kid: "test" })
          .sign(privateKey);
        await assert.rejects(run(flow.callback(state, intent, assertion, !google)), {
          reason: "intent",
        });
        await assert.rejects(run(other.callback(state, intent, assertion, google)), {
          reason: "assertion",
        });
        const result = await run(active.callback(state, intent, assertion, google));
        await assert.rejects(run(active.callback(state, intent, assertion, google)), {
          reason: "intent",
        });
        return result;
      };
      const first = await login(order[0]);
      assert.equal(first.location, "/signup");
      const proof = cookieValue(first, AUTH_COOKIES.proof);
      const completed = await run(flow.complete(proof, "alice"));
      const session = cookieValue(completed, AUTH_COOKIES.session);
      const account = await run(flow.viewer(session));
      assert.ok(account);
      await local.db
        .prepare(
          "INSERT INTO repos(id,owner_id,name,artifact_name,visibility,status) VALUES('private-repo',?,'secret','local-fixture','private','ready')",
        )
        .bind(account.id)
        .run();
      const issued = await run(credentials.issue(account.id, "existing-token"));
      assert.ok(issued.created);
      const basic = `Basic ${btoa(`alice:${issued.secret}`)}`;
      const snapshot = async () => ({
        users: (await local.db.prepare("SELECT * FROM users ORDER BY id").all()).results,
        repos: (await local.db.prepare("SELECT * FROM repos ORDER BY id").all()).results,
        tokens: (await local.db.prepare("SELECT * FROM tokens ORDER BY id").all()).results,
      });
      const before = await snapshot();
      await run(flow.logout(session, undefined, undefined));
      // Second method reuses the exact issuer/sub; changed email remains only an attribute.
      const returning = await login(order[1], "stable-subject", "changed@example.invalid");
      assert.equal(returning.location, "/account");
      const returned = await run(flow.viewer(cookieValue(returning, AUTH_COOKIES.session)));
      assert.deepEqual(returned, account);
      assert.equal(
        (await run(metadata.findAuthorized("alice", "secret", returned?.id)))?.ownerId,
        account.id,
      );
      assert.deepEqual(await run(credentials.authenticate(basic)), {
        kind: "valid",
        userId: account.id,
        username: "alice",
      });
      assert.deepEqual(await snapshot(), before);
      assert.equal(
        await local.db.prepare("SELECT used FROM quota_windows WHERE kind='account'").first("used"),
        1,
      );
      const replay = await run(flow.complete(proof, "not-alice"));
      assert.ok(!replay.cookies.some((c) => c.name === AUTH_COOKIES.session));
      const retry = await login(order[1]);
      assert.equal(
        (await run(flow.viewer(cookieValue(retry, AUTH_COOKIES.session))))?.id,
        account.id,
      );
      // Rollback is presentation/configuration only; it cannot rewrite identity or assets.
      const emailLogin = await login("otp");
      assert.equal(
        (await run(flow.viewer(cookieValue(emailLogin, AUTH_COOKIES.session))))?.id,
        account.id,
      );
      assert.deepEqual(await snapshot(), before);

      // A second subject with the original matching email has no claim on the first account.
      const distinct = await login(order[1], "distinct-subject", "same@example.invalid");
      assert.equal(distinct.location, "/signup");
      assert.ok(!distinct.cookies.some((c) => c.name === AUTH_COOKIES.session));
      const distinctProof = cookieValue(distinct, AUTH_COOKIES.proof);
      await assert.rejects(run(flow.complete(distinctProof, "alice")), { reason: "conflict" });
      const bobResult = await run(flow.complete(distinctProof, "bob"));
      const bob = await run(flow.viewer(cookieValue(bobResult, AUTH_COOKIES.session)));
      assert.ok(bob && bob.id !== account.id);
      assert.equal(await run(metadata.findAuthorized("alice", "secret", bob.id)), undefined);
      assert.equal(await run(metadata.findAuthorized("alice", "secret")), undefined);
      assert.deepEqual(
        (await run(metadata.directory({ kind: "mine" }, bob.id, ""))).repositories,
        [],
      );
      assert.deepEqual(await run(credentials.list(bob.id)), []);
      assert.deepEqual(
        await run(credentials.authenticate(`Basic ${btoa(`bob:${issued.secret}`)}`)),
        { kind: "invalid" },
      );
      assert.deepEqual(await run(credentials.authenticate(basic)), {
        kind: "valid",
        userId: account.id,
        username: "alice",
      });
      for (const path of ["/auth/link", "/auth/link/confirm"]) {
        const response = await handleAuth(
          new Request(config.canonicalOrigin + path, {
            method: "POST",
            headers: {
              origin: config.canonicalOrigin,
              cookie: `${AUTH_COOKIES.session}=${session}`,
            },
          }),
          config,
          flow,
        );
        assert.equal(response.status, 404);
      }
      assert.equal((await snapshot()).users.length, 2);
      assert.deepEqual((await snapshot()).repos, before.repos);
      assert.deepEqual((await snapshot()).tokens, before.tokens);
    } finally {
      await local.dispose();
    }
  });
}
