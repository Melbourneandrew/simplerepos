import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BULK_CRAWLERS, ROBOTS_TEXT } from "../src/modules/deployment/crawlers";
import { LEGACY_ORIGIN, PRODUCTION_ORIGIN, routeRequest } from "../src/modules/deployment/routing";

const route = (ua: string, path = "/", method = "GET", origin = PRODUCTION_ORIGIN, host?: string) =>
  routeRequest(
    new Request(origin + path, {
      method,
      headers: { "user-agent": ua, ...(host ? { host } : {}) },
    }),
    PRODUCTION_ORIGIN,
  );

test("bulk products are rejected case-insensitively on both admitted hosts before expensive routing", async () => {
  for (const name of BULK_CRAWLERS)
    for (const ua of [
      name,
      `${name.toUpperCase()}/1.0`,
      `Mozilla/5.0 (compatible; ${name.toLowerCase()}/1.2; +https://example.test/bot)`,
    ]) {
      for (const origin of [PRODUCTION_ORIGIN, LEGACY_ORIGIN])
        for (const path of [
          "/",
          "/alice/repo?rev=abc",
          "/alice/repo/tree/src",
          "/alice/repo/raw",
          "/alice/repo.git/info/refs?service=git-upload-pack",
          "/skill.md",
          "/auth/callback",
        ]) {
          const result = route(ua, path, "GET", origin);
          assert.ok(result instanceof Response);
          assert.equal(result.status, 403, `${ua} ${origin}${path}`);
          assert.equal(result.headers.get("cache-control"), "private, no-store");
          assert.equal(result.headers.get("set-cookie"), null);
          assert.equal(result.headers.get("location"), null);
        }
    }
  for (const method of ["HEAD", "POST", "PUT", "OPTIONS"]) {
    const result = route("GPTBot/1.0", "/", method);
    assert.ok(result instanceof Response);
    assert.equal(result.status, 403);
    if (method === "HEAD") assert.equal(await result.text(), "");
  }
});
test("robots is real plaintext GET/HEAD even for blocked products on both validated hosts", async () => {
  for (const origin of [PRODUCTION_ORIGIN, LEGACY_ORIGIN])
    for (const ua of [...BULK_CRAWLERS, "Googlebot/2.1", ""])
      for (const method of ["GET", "HEAD"]) {
        const result = route(ua, "/robots.txt", method, origin);
        assert.ok(result instanceof Response);
        assert.equal(result.status, 200);
        assert.equal(result.headers.get("content-type"), "text/plain; charset=utf-8");
        assert.equal(await result.text(), method === "HEAD" ? "" : ROBOTS_TEXT);
      }
  assert.equal((route("GPTBot", "/robots.txt", "POST") as Response).status, 403);
  assert.equal((route("GPTBot", "/robots.txt/extra") as Response).status, 403);
  for (const name of BULK_CRAWLERS)
    assert.equal(ROBOTS_TEXT.split(`User-agent: ${name}\n`).length, 2);
  assert.match(ROBOTS_TEXT, /Disallow: \/\n\nUser-agent: \*\n/);
  for (const path of ["commits", "commit/", "raw", "tree", "blob", "branches"])
    assert.ok(ROBOTS_TEXT.includes(`Disallow: /*/*/${path}\n`));
  assert.ok(ROBOTS_TEXT.includes("Disallow: /*/*.git\n"));
  assert.ok(ROBOTS_TEXT.includes("Disallow: /*?rev=\n"));
  assert.ok(ROBOTS_TEXT.includes("Disallow: /*?*&rev=\n"));
});
test("host validation precedes bot and robots responses", () => {
  for (const path of ["/", "/robots.txt"])
    for (const origin of [
      "https://evil.invalid",
      "http://simplrepos.com",
      "https://simplerepos.melbourneandrew.com.evil.invalid",
    ]) {
      assert.equal((route("GPTBot", path, "GET", origin) as Response).status, 421);
    }
  for (const origin of [PRODUCTION_ORIGIN, LEGACY_ORIGIN])
    assert.equal(
      (route("GPTBot", "/robots.txt", "GET", origin, "evil.invalid") as Response).status,
      421,
    );
});
test("browsers, discovery, user-directed agents and Git retain existing routing", () => {
  for (const ua of [
    "",
    "Mozilla/5.0",
    "ChatGPT-User/1.0",
    "OAI-SearchBot/1.0",
    "Googlebot/2.1",
    "bingbot/2.0",
    "Claude-User/1.0",
    "Claude-SearchBot/1.0",
    "meta-externalfetcher/1.1",
    "git/2.47.0",
    "NotGPTBot/1",
    "GPTBotExtra/1",
    "GoogleOtherThing/1",
    "Example/1 (+https://example.test/GPTBot)",
  ]) {
    for (const path of [
      "/",
      "/skill.md",
      "/llms.txt",
      "/SKILL.md",
      "/auth/callback",
      "/alice/repo/tree/src?rev=abc",
      "/alice/repo.git/info/refs?service=git-upload-pack",
    ])
      assert.ok(route(ua, path) instanceof Request, `${ua} ${path}`);
    assert.equal((route(ua, "/alice/repo?rev=abc", "GET", LEGACY_ORIGIN) as Response).status, 308);
    assert.ok(
      route(
        ua,
        "/alice/repo.git/info/refs?service=git-upload-pack",
        "GET",
        LEGACY_ORIGIN,
      ) instanceof Request,
    );
    assert.equal((route(ua, "/auth/callback", "GET", LEGACY_ORIGIN) as Response).status, 421);
  }
});
test("directory and repository Next links explicitly opt out of automatic prefetch", () => {
  for (const file of [
    "layout/shell",
    "repositories/components/directory",
    "repositories/components/directory-row",
    "repositories/components/repository-page",
    "repositories/components/repository-views",
    "repositories/components/repository-history",
  ]) {
    const source = readFileSync(`src/modules/${file}.tsx`, "utf8");
    const links = source.match(/<Link\b[\s\S]*?(?=\bhref=)/g) ?? [];
    assert.ok(links.length > 0, file);
    for (const link of links) assert.match(link, /prefetch=\{false\}/, file);
  }
});
