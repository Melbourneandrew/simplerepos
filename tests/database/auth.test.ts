import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import {
  AUTH_COOKIES,
  AUTH_EXCHANGE_LIFETIME,
  AuthError,
} from "../../src/modules/auth/domain/model";
import { makeExchangeStore } from "../../src/modules/auth/server/exchange-store";
import { makeAuthFlow } from "../../src/modules/auth/server/flow";
import { handleAuth } from "../../src/modules/auth/server/http";
import { hash, verifyAccess } from "../../src/modules/auth/server/security";
import { makePersistence } from "../../src/modules/database/persistence";
import { localD1 } from "./local-d1";

const config = {
  canonicalOrigin: "https://simplerepos.example.com",
  teamDomain: "test.cloudflareaccess.com",
  audience: "a".repeat(64),
};
const run = Effect.runPromise;
const { privateKey, publicKey } = await generateKeyPair("RS256");
const keys = createLocalJWKSet({
  keys: [{ ...(await exportJWK(publicKey)), kid: "test", alg: "RS256" }],
});
async function fixture() {
  const local = await localD1();
  await local.migrate();
  let now = Date.now();
  const persistence = makePersistence(local.db);
  const flow = makeAuthFlow(
    persistence,
    makeExchangeStore(local.db),
    (token) =>
      Effect.tryPromise({
        try: () => verifyAccess(token, config, { keys, now: new Date(now) }),
        catch: (e) => (e instanceof AuthError ? e : new AuthError({ reason: "unavailable" })),
      }),
    () => now,
  );
  const sign = (sub = "person") =>
    new SignJWT({
      iss: `https://${config.teamDomain}`,
      aud: config.audience,
      sub,
      email: `${sub}@example.invalid`,
      type: "app",
      exp: Math.floor(now / 1000) + 3600,
    })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .sign(privateKey);
  const request = (path: string, method = "POST", options: RequestInit = {}) =>
    new Request(`${config.canonicalOrigin}${path}`, {
      method,
      ...options,
      headers: {
        origin: config.canonicalOrigin,
        ...Object.fromEntries(new Headers(options.headers)),
      },
    });
  const begin = async (sub = "person") => {
    const start = await run(flow.start());
    const intent = start.cookies[0].value;
    return run(flow.callback(intent, intent, await sign(sub)));
  };
  return {
    ...local,
    persistence,
    flow,
    sign,
    request,
    begin,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test("verified uninvited onboarding preserves correctable proof and issues one session atomically", async () => {
  const f = await fixture();
  try {
    const result = await f.begin();
    assert.equal(result.location, "/signup");
    const proof = result.cookies.find((c) => c.name === AUTH_COOKIES.proof)?.value;
    assert.ok(proof);
    assert.equal(await run(f.flow.viewer(proof)), undefined);
    await assert.rejects(run(f.flow.complete(proof, "about")), { reason: "reserved" });
    assert.ok(await run(f.flow.proof(proof)));
    const submissions = await Promise.all(
      Array.from({ length: 8 }, () => run(f.flow.complete(proof, "ALICE"))),
    );
    const sessionCookies = submissions
      .flatMap((r) => r.cookies)
      .filter((c) => c.name === AUTH_COOKIES.session);
    assert.equal(sessionCookies.length, 1);
    assert.equal((await run(f.flow.viewer(sessionCookies[0].value)))?.username, "alice");
    assert.equal(await f.db.prepare("SELECT count(*) AS n FROM users").first("n"), 1);
    assert.equal(await f.db.prepare("SELECT count(*) AS n FROM sessions").first("n"), 1);
    await run(f.flow.logout(sessionCookies[0].value, undefined, undefined));
    assert.equal(await run(f.flow.viewer(sessionCookies[0].value)), undefined);
    const replay = await run(f.flow.complete(proof, "different-name"));
    assert.ok(!replay.cookies.some((c) => c.name === AUTH_COOKIES.session));
    const returning = await f.begin();
    assert.equal(returning.location, "/account");
    const restored = returning.cookies.find((c) => c.name === AUTH_COOKIES.session)?.value;
    assert.equal((await run(f.flow.viewer(restored)))?.username, "alice");
    assert.equal(
      await f.db.prepare("SELECT used FROM quota_windows WHERE kind='account'").first("used"),
      1,
    );
  } finally {
    await f.dispose();
  }
});

test("intent expiry, callback replay, expired proof and invalid assertions never create an account", async () => {
  const f = await fixture();
  try {
    const start = await run(f.flow.start());
    const intent = start.cookies[0].value;
    await assert.rejects(run(f.flow.callback(intent, "b".repeat(64), await f.sign())), {
      reason: "intent",
    });
    await assert.rejects(run(f.flow.callback(intent, intent, "invalid")), { reason: "assertion" });
    const accepted = await run(f.flow.callback(intent, intent, await f.sign()));
    await assert.rejects(run(f.flow.callback(intent, intent, await f.sign())), {
      reason: "intent",
    });
    const proof = accepted.cookies.find((c) => c.name === AUTH_COOKIES.proof)?.value;
    const expiredIntent = (await run(f.flow.start())).cookies[0].value;
    f.advance(AUTH_EXCHANGE_LIFETIME);
    await assert.rejects(run(f.flow.complete(proof, "alice")), { reason: "expired" });
    await assert.rejects(run(f.flow.callback(expiredIntent, expiredIntent, await f.sign())), {
      reason: "intent",
    });
    assert.equal(await f.db.prepare("SELECT count(*) AS n FROM users").first("n"), 0);
  } finally {
    await f.dispose();
  }
});

test("session insertion failure rolls back username, proof consumption and account quota", async () => {
  const f = await fixture();
  try {
    const initial = await f.begin("first");
    const proof = initial.cookies.find((c) => c.name === AUTH_COOKIES.proof)?.value;
    assert.ok(proof);
    await run(f.flow.complete(proof, "first"));
    const second = await f.begin("second");
    const secondProof = second.cookies.find((c) => c.name === AUTH_COOKIES.proof)?.value;
    assert.ok(secondProof);
    const existingHash = await f.db
      .prepare("SELECT token_hash FROM sessions LIMIT 1")
      .first<string>("token_hash");
    assert.ok(existingHash);
    await assert.rejects(
      run(
        f.persistence.completeOnboarding(
          await hash(secondProof),
          "second",
          "second",
          Date.now(),
          existingHash,
        ),
      ),
      { reason: "unavailable" },
    );
    assert.equal(await f.db.prepare("SELECT count(*) AS n FROM users").first("n"), 1);
    assert.equal(
      await f.db.prepare("SELECT used FROM quota_windows WHERE kind='account'").first("used"),
      1,
    );
    assert.equal((await run(f.flow.proof(secondProof))).record.consumedUserId, null);
    await run(f.flow.complete(secondProof, "second"));
    assert.equal(await f.db.prepare("SELECT count(*) AS n FROM users").first("n"), 2);
  } finally {
    await f.dispose();
  }
});

test("HTTP exchange enforces canonical origin, mutation origin, method, bounded forms and secure cookies", async () => {
  const f = await fixture();
  try {
    assert.equal(
      (
        await handleAuth(
          new Request("https://alternate.example.com/auth/start", { method: "POST" }),
          config,
          f.flow,
        )
      ).status,
      421,
    );
    assert.equal(
      (
        await handleAuth(
          new Request(`${config.canonicalOrigin}/auth/start`, {
            method: "POST",
            headers: { origin: "https://evil.example.com" },
          }),
          config,
          f.flow,
        )
      ).status,
      403,
    );
    assert.equal((await handleAuth(f.request("/auth/start", "GET"), config, f.flow)).status, 405);
    assert.equal(
      (await handleAuth(f.request("/auth/callback", "HEAD"), config, f.flow)).status,
      405,
    );
    const start = await handleAuth(f.request("/auth/start"), config, f.flow);
    assert.equal(start.status, 303);
    assert.equal(start.headers.get("cache-control"), "private, no-store");
    const cookie = start.headers.getSetCookie()[0];
    assert.match(cookie, /; Path=\/; Max-Age=300; Secure; HttpOnly; SameSite=Lax$/);
    assert.ok(!cookie.includes("Domain="));
    const location = start.headers.get("location");
    assert.ok(location);
    const accepted = await handleAuth(
      f.request(location, "GET", {
        headers: { cookie: cookie.split(";")[0], "cf-access-jwt-assertion": await f.sign() },
      }),
      config,
      f.flow,
    );
    assert.equal(accepted.headers.get("location"), "/signup");
    const proofCookie = accepted.headers
      .getSetCookie()
      .find((c) => c.startsWith(`${AUTH_COOKIES.proof}=`))
      ?.split(";")[0];
    assert.ok(proofCookie);
    for (const body of ["username=alice&username=bob", `username=${"x".repeat(4097)}`]) {
      const response = await handleAuth(
        f.request("/auth/complete", "POST", {
          headers: { cookie: proofCookie, "content-type": "application/x-www-form-urlencoded" },
          body,
        }),
        config,
        f.flow,
      );
      assert.equal(response.headers.get("location"), "/login?error=request");
    }
    const complete = await handleAuth(
      f.request("/auth/complete", "POST", {
        headers: { cookie: proofCookie, "content-type": "application/x-www-form-urlencoded" },
        body: "username=alice",
      }),
      config,
      f.flow,
    );
    assert.equal(complete.headers.get("location"), "/account");
    const session = complete.headers
      .getSetCookie()
      .find((c) => c.startsWith(`${AUTH_COOKIES.session}=`));
    assert.ok(session);
    assert.match(session, /Max-Age=604800/);
    await f.db.prepare("DROP TABLE sessions").run();
    const logout = await handleAuth(
      f.request("/auth/logout", "POST", { headers: { cookie: session.split(";")[0] } }),
      config,
      f.flow,
    );
    assert.equal(logout.headers.get("location"), "/login?error=unavailable");
    assert.equal(logout.headers.getSetCookie().length, 0);
  } finally {
    await f.dispose();
  }
});

test("anonymous intent state has bounded cleanup and atomic capacity admission", async () => {
  const f = await fixture();
  try {
    const expires = Date.now() + AUTH_EXCHANGE_LIFETIME;
    for (let start = 0; start < 999; start += 100) {
      await f.db.batch(
        Array.from({ length: Math.min(100, 999 - start) }, (_, i) =>
          f.db
            .prepare("INSERT INTO login_intents(token_hash,expires_at) VALUES(?,?)")
            .bind(`seed-${start + i}`, expires),
        ),
      );
    }
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        run(
          f.flow
            .start()
            .pipe(Effect.match({ onSuccess: () => "ok", onFailure: (error) => error.reason })),
        ),
      ),
    );
    assert.equal(results.filter((r) => r === "ok").length, 1);
    assert.equal(results.filter((r) => r === "busy").length, 7);
    assert.equal(await f.db.prepare("SELECT count(*) AS n FROM login_intents").first("n"), 1000);
    const busy = await handleAuth(f.request("/auth/start"), config, f.flow);
    assert.equal(busy.headers.get("location"), "/login?error=busy");
    assert.equal(busy.headers.getSetCookie().length, 0);
    for (const [suffix, expiry] of [
      ["expired", expires],
      ["active", expires + 3 * AUTH_EXCHANGE_LIFETIME],
    ] as const) {
      await f.db.batch([
        f.db
          .prepare(
            "INSERT INTO onboarding_proofs(token_hash,access_issuer,access_sub,email,expires_at) VALUES(?, 'https://issuer','subject','email',?)",
          )
          .bind(suffix, expiry),
        f.db
          .prepare(
            "INSERT INTO sessions(token_hash,access_sub,email,expires_at) VALUES(?,'subject','email',?)",
          )
          .bind(suffix, expiry),
      ]);
    }
    f.advance(2 * AUTH_EXCHANGE_LIFETIME);
    await run(f.flow.start());
    assert.deepEqual(
      (await f.db.prepare("SELECT token_hash FROM onboarding_proofs").all()).results,
      [{ token_hash: "active" }],
    );
    assert.deepEqual((await f.db.prepare("SELECT token_hash FROM sessions").all()).results, [
      { token_hash: "active" },
    ]);
    assert.equal(await f.db.prepare("SELECT count(*) AS n FROM login_intents").first("n"), 937);
    for (let i = 0; i < 16; i++) await run(f.flow.start());
    assert.equal(await f.db.prepare("SELECT count(*) AS n FROM login_intents").first("n"), 17);
  } finally {
    await f.dispose();
  }
});
