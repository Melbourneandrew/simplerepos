import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { decodeAuthConfiguration, normalizeUsername } from "../src/modules/auth/domain/model";
import { hash, randomToken, verifyAccess } from "../src/modules/auth/server/security";

const config = {
  canonicalOrigin: "https://simplerepos.example.com",
  teamDomain: "test.cloudflareaccess.com",
  audience: "a".repeat(64),
};
const now = Math.floor(Date.now() / 1000);
const { privateKey, publicKey } = await generateKeyPair("RS256");
const keys = createLocalJWKSet({
  keys: [{ ...(await exportJWK(publicKey)), kid: "test", alg: "RS256" }],
});
const sign = (overrides: Record<string, unknown> = {}) =>
  new SignJWT({
    iss: `https://${config.teamDomain}`,
    aud: config.audience,
    sub: "stable-subject",
    email: "verified@example.invalid",
    type: "app",
    exp: now + 60,
    ...overrides,
  })
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .sign(privateKey);

test("verified Access human assertions preserve issuer+subject identity", async () => {
  assert.deepEqual(await verifyAccess(await sign(), config, { keys }), {
    accessIssuer: `https://${config.teamDomain}`,
    accessSub: "stable-subject",
    email: "verified@example.invalid",
  });
  for (const payload of [
    { iss: "https://other.cloudflareaccess.com" },
    { aud: "wrong" },
    { exp: now - 1 },
    { sub: "" },
    { email: "" },
    { email: undefined },
    { type: "service" },
  ]) {
    await assert.rejects(verifyAccess(await sign(payload), config, { keys }), {
      reason: "assertion",
    });
  }
  const token = await sign();
  const [header, payload, signature] = token.split(".");
  await assert.rejects(
    verifyAccess(
      `${header}.${payload}.${signature[0] === "A" ? "B" : "A"}${signature.slice(1)}`,
      config,
      { keys },
    ),
    { reason: "assertion" },
  );
  await assert.rejects(verifyAccess("spoofed-email-header", config, { keys }), {
    reason: "assertion",
  });
  await assert.rejects(
    verifyAccess(await sign(), config, {
      keys: async () => {
        throw new TypeError("provider offline");
      },
    }),
    { reason: "unavailable" },
  );
});

test("username normalization and configuration validate the accepted boundary", async () => {
  assert.equal(await Effect.runPromise(normalizeUsername(" A-B9 ")), "a-b9");
  for (const name of [
    "ab",
    "a".repeat(40),
    "-abc",
    "abc-",
    "a/b",
    "a_b",
    "école",
    "account",
    "about",
    "AUTH",
  ]) {
    await assert.rejects(Effect.runPromise(normalizeUsername(name)));
  }
  assert.deepEqual(await Effect.runPromise(decodeAuthConfiguration(config)), config);
  for (const origin of [
    "http://example.com",
    "https://example.com/",
    "https://evil@example.com",
    "https://example.com:8443",
    "https://example.com?x=1",
  ]) {
    await assert.rejects(
      Effect.runPromise(decodeAuthConfiguration({ ...config, canonicalOrigin: origin })),
      { reason: "configuration" },
    );
  }
  const token = randomToken();
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.notEqual(randomToken(), token);
  assert.match(await hash(token), /^[a-f0-9]{64}$/);
  assert.notEqual(await hash(token), token);
});
