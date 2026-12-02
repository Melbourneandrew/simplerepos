import assert from "node:assert/strict";
import { test } from "node:test";
import { LEGACY_ORIGIN, PRODUCTION_ORIGIN, routeRequest } from "../src/modules/deployment/routing";

const route = (path: string, init?: RequestInit, origin = LEGACY_ORIGIN) =>
  routeRequest(new Request(origin + path, init), PRODUCTION_ORIGIN);
function response(value: Request | Response) {
  assert.ok(value instanceof Response);
  assert.equal(value.headers.get("cache-control"), "private, no-store");
  assert.equal(value.headers.get("referrer-policy"), "no-referrer");
  assert.equal(value.headers.get("set-cookie"), null);
  return value;
}
test("canonical requests are unchanged; only the exact previous production origin is eligible", () => {
  const request = new Request(`${PRODUCTION_ORIGIN}/account`, { method: "POST" });
  assert.equal(routeRequest(request, PRODUCTION_ORIGIN), request);
  for (const origin of [
    "http://simplerepos.melbourneandrew.com",
    "https://simplerepos.melbourneandrew.com:444",
    "https://simplerepos.melbourneandrew.com.evil.invalid",
    "https://simplrepos.com.evil.invalid",
    "https://simplrepos.com:444",
    "https://www.simplrepos.com",
    "https://unknown.workers.dev",
  ]) {
    assert.equal(response(route("/", undefined, origin)).status, 421);
    assert.equal(
      response(route("/alice/project.git/info/refs?service=git-upload-pack", undefined, origin))
        .status,
      421,
    );
  }
  for (const origin of [PRODUCTION_ORIGIN, LEGACY_ORIGIN])
    assert.equal(response(route("/", { headers: { host: "evil.invalid" } }, origin)).status, 421);
  for (const config of ["", "not a URL", "https://other.invalid", `${PRODUCTION_ORIGIN}/`])
    assert.equal(response(routeRequest(new Request(LEGACY_ORIGIN), config)).status, 421);
});
test("legacy browse redirects preserve supported query values and encoded file paths, not auth state", () => {
  const cases = [
    [
      "/?q=hello+world&scope=mine&cursor=next&token=secret",
      "/?q=hello+world&scope=mine&cursor=next",
    ],
    ["/alice?cursor=abc&q=project&code=secret", "/alice?cursor=abc&q=project"],
    [
      "/alice/project/blob/a%20b/%252F.md?ref=feature%2Fx&state=secret",
      "/alice/project/blob/a%20b/%252F.md?ref=feature%2Fx",
    ],
    [
      `/alice/project/raw?rev=${"a".repeat(40)}&path=dir&path=a%20b.md`,
      `/alice/project/raw?rev=${"a".repeat(40)}&path=dir&path=a+b.md`,
    ],
    ["/login?state=secret&code=secret&redirect=https://evil.invalid", "/login"],
    ["/account?revoked=secret&error=x", "/account"],
    ["/skill.md", "/skill.md"],
    ["/about", "/about"],
    ["/alice/project/blob/vendor.git?ref=main", "/alice/project/blob/vendor.git?ref=main"],
    ["/alice/project/tree/vendor.git/src", "/alice/project/tree/vendor.git/src"],
  ];
  for (const [input, output] of cases) {
    const r = response(route(input, { headers: { cookie: "__Host-sr-session=old-session" } }));
    assert.equal(r.status, 308);
    assert.equal(r.headers.get("location"), PRODUCTION_ORIGIN + output);
  }
});
test("legacy callback, mutations, non-GET browsing and unrecognized paths never redirect", () => {
  for (const path of [
    "/auth/callback?state=secret",
    "/auth/start",
    "/auth/logout",
    "/%61uth/callback",
    "//evil.invalid/",
    "/alice/project.git/HEAD",
    "/alice/project.git/info/refs/",
    "/alice/project%2egit/info/refs?service=git-upload-pack",
  ]) {
    const r = response(route(path));
    assert.equal(r.status, 421, path);
    assert.equal(r.headers.get("location"), null);
  }
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"])
    for (const path of ["/", "/account", "/new", "/auth/callback?state=secret"])
      assert.equal(response(route(path, { method })).status, 421);
  assert.equal(
    response(route("/account", { headers: { authorization: "Basic secret" } })).status,
    421,
  );
});
test("legacy Git is internally normalized with body, Basic auth and cancellation intact; no browser authority", async () => {
  const controller = new AbortController();
  const incoming = new Request(`${LEGACY_ORIGIN}/alice/project.git/git-receive-pack`, {
    method: "POST",
    body: "packet bytes",
    signal: controller.signal,
    headers: {
      host: new URL(LEGACY_ORIGIN).host,
      authorization: "Basic fixture",
      cookie: "session=fixture",
      "cf-access-jwt-assertion": "fixture",
      "x-forwarded-host": "evil.invalid",
      "content-type": "application/x-git-receive-pack-request",
      origin: LEGACY_ORIGIN,
    },
  });
  const routed = routeRequest(incoming, PRODUCTION_ORIGIN);
  assert.ok(routed instanceof Request);
  assert.equal(routed.url, `${PRODUCTION_ORIGIN}/alice/project.git/git-receive-pack`);
  assert.equal(routed.method, "POST");
  assert.equal(routed.headers.get("host"), "simplrepos.com");
  assert.equal(routed.headers.get("authorization"), "Basic fixture");
  assert.equal(routed.headers.get("origin"), LEGACY_ORIGIN, "never forge a browser Origin");
  for (const h of ["cookie", "cf-access-jwt-assertion", "x-forwarded-host"])
    assert.equal(routed.headers.get(h), null);
  assert.equal(await routed.text(), "packet bytes");
  controller.abort();
  assert.equal(routed.signal.aborted, true);
});

test("raw Git query rejection precedes framework normalization on both hosts", () => {
  for (const origin of [PRODUCTION_ORIGIN, LEGACY_ORIGIN])
    for (const suffix of [
      "git-upload-pack?",
      "git-receive-pack?",
      "git-upload-pack?x=1",
      "info/refs?%73ervice=git-upload-pack",
      "info/refs?service=git-upload-pack&",
      "info/refs?service=git-upload-pack&service=git-upload-pack",
    ])
      assert.equal(
        response(
          route(
            `/alice/project.git/${suffix}`,
            { method: suffix.startsWith("info") ? "GET" : "POST" },
            origin,
          ),
        ).status,
        400,
      );
});
