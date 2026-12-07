/** Built Worker + local markdown fixture only. Usage: tsx tests/http/check-crawler-control.ts 8816 */
import assert from "node:assert/strict";
import { request as https } from "node:https";
import { chromium, expect } from "@playwright/test";
import { BULK_CRAWLERS, ROBOTS_TEXT } from "../../src/modules/deployment/crawlers";

const port = Number(process.argv[2] ?? 8816);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Invalid local port");
async function http(host: string, path: string, ua: string, method = "GET") {
  return new Promise<{
    status: number | undefined;
    headers: import("node:http").IncomingHttpHeaders;
    body: string;
  }>((resolve, reject) => {
    const req = https(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method,
        rejectUnauthorized: false,
        headers: { host, "user-agent": ua },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}
for (const host of ["simplrepos.com", "simplerepos.melbourneandrew.com"]) {
  for (const bot of BULK_CRAWLERS) {
    for (const path of [
      "/",
      `/docs-fixture/docs/commits?rev=${"a".repeat(40)}`,
      "/docs-fixture/docs/raw",
      "/docs-fixture/docs.git/info/refs?service=git-upload-pack",
      "/skill.md",
    ]) {
      const r = await http(host, path, `Mozilla/5.0 (compatible; ${bot.toUpperCase()}/1.0)`);
      assert.equal(r.status, 403, `${host}${path} ${bot}`);
      assert.equal(r.headers["cache-control"], "private, no-store");
      assert.equal(r.headers["set-cookie"], undefined);
      assert.equal(r.body, "Bulk crawler access denied.\n");
    }
    for (const method of ["GET", "HEAD"]) {
      const r = await http(host, "/robots.txt", bot, method);
      assert.equal(r.status, 200);
      assert.equal(r.headers["content-type"], "text/plain; charset=utf-8");
      assert.equal(r.body, method === "HEAD" ? "" : ROBOTS_TEXT);
    }
  }
}
assert.equal((await http("evil.invalid", "/robots.txt", "GPTBot")).status, 421);
for (const ua of [
  "Mozilla/5.0",
  "ChatGPT-User/1.0",
  "OAI-SearchBot/1.0",
  "Googlebot/2.1",
  "git/2.47.0",
]) {
  for (const path of ["/", "/docs-fixture/docs", "/skill.md", "/llms.txt", "/SKILL.md"])
    assert.equal((await http("simplrepos.com", path, ua)).status, 200, `${ua} ${path}`);
  assert.equal(
    (await http("simplerepos.melbourneandrew.com", `/docs-fixture/docs?rev=${"a".repeat(40)}`, ua))
      .status,
    308,
  );
  assert.equal((await http("simplerepos.melbourneandrew.com", "/auth/callback", ua)).status, 421);
}
console.log("PASS built-Worker crawler/robots/host/allowed-agent and legacy HTTP matrix");
const browser = await chromium.launch({
  args: [
    "--no-proxy-server",
    `--host-resolver-rules=MAP simplrepos.com 127.0.0.1:${port}, MAP * ~NOTFOUND`,
  ],
});
try {
  for (const width of [994, 320]) {
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      ignoreHTTPSErrors: true,
    });
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === "https://simplrepos.com"
        ? route.continue()
        : route.abort(),
    );
    const page = await context.newPage();
    let speculative: string[] = [];
    page.on("request", (request) => {
      if (
        ["fetch", "xhr"].includes(request.resourceType()) ||
        new URL(request.url()).searchParams.has("_rsc")
      )
        speculative.push(request.url());
    });
    for (const path of [
      "/",
      "/docs-fixture/docs",
      `/docs-fixture/docs/tree/docs/SCHEMA.md?rev=${"a".repeat(40)}`,
      `/docs-fixture/docs/commits?rev=${"a".repeat(40)}`,
      "/docs-fixture/docs/branches",
    ]) {
      speculative = [];
      await page.goto(`https://simplrepos.com${path}`);
      await page.waitForLoadState("networkidle");
      if (await page.locator(".clone-copy").count())
        await expect(page.locator(".clone-copy")).toBeEnabled();
      for (const link of await page.locator("header a, main a").all()) {
        if (await link.isVisible()) await link.hover();
      }
      // Deliberate observation window for idle/viewport/hover prefetch scheduling.
      await page.waitForTimeout(1000);
      assert.deepEqual(speculative, [], `${width} ${path}: no speculative requests`);
    }
    await page.goto("https://simplrepos.com/");
    await page.locator(".repo-row-title").click();
    await expect(page).toHaveURL("https://simplrepos.com/docs-fixture/docs");
    await expect(page.locator(".repo-heading h1")).toHaveText("docs");
    await expect(page.locator(".clone-copy")).toBeEnabled();
    await page.locator(".file-table").getByRole("link", { name: "docs", exact: true }).click();
    await expect(page).toHaveURL(
      `https://simplrepos.com/docs-fixture/docs/tree/docs?rev=${"a".repeat(40)}`,
    );
    console.log(
      `PASS ${width}px: no viewport/hover prefetch; explicit directory and file navigation works`,
    );
    await context.close();
  }
} finally {
  await browser.close();
}
