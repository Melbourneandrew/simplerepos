import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalRequest, protectResponse } from "../src/modules/deployment/http";

const origin = "https://simplerepos.melbourneandrew.com";
test("canonical host gate rejects alternate hosts before cookies or provider requests", () => {
  assert.equal(canonicalRequest(new Request(origin), origin), true);
  for (const url of [
    "http://simplerepos.melbourneandrew.com",
    "https://simplerepos.example.workers.dev",
    "https://simplrepos.com",
  ])
    assert.equal(canonicalRequest(new Request(url), origin), false);
  assert.equal(
    canonicalRequest(new Request(origin, { headers: { host: "evil.example" } }), origin),
    false,
  );
});
test("application output is private no-store; only public guidance and hashed assets retain public caching", () => {
  for (const path of ["/", "/account", "/alice/private", "/alice/private/raw", "/auth/callback"]) {
    const response = protectResponse(
      new Response("private", { headers: { "cache-control": "public,max-age=3600" } }),
      path,
    );
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  }
  for (const path of ["/llms.txt", "/skill.md", "/SKILL.md", "/_next/static/chunk.js"]) {
    const response = protectResponse(
      new Response("static", { headers: { "cache-control": "public,max-age=3600" } }),
      path,
    );
    assert.equal(response.headers.get("cache-control"), "public,max-age=3600");
  }
});
