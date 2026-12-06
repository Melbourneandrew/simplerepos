/** Local built-Worker spacing regression using the test-only markdown Worker and
 * docs-fixture/docs setup documented in docs/markdown-diagrams.md.
 * Usage: npx tsx tests/http/check-repository-spacing.ts 8813
 * Only loopback GETs; no production data or provider requests.
 */
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

const port = Number(process.argv[2] ?? 8813);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Invalid local port");
const origin = "https://simplrepos.com";
const revision = "a".repeat(40);
const browser = await chromium.launch({
  args: [
    "--no-proxy-server",
    `--host-resolver-rules=MAP simplrepos.com 127.0.0.1:${port}, MAP * ~NOTFOUND`,
  ],
});
try {
  for (const width of [994, 390, 320]) {
    const context = await browser.newContext({
      viewport: { width, height: 954 },
      ignoreHTTPSErrors: true,
      javaScriptEnabled: false,
    });
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin && route.request().method() === "GET"
        ? route.continue()
        : route.abort(),
    );
    const page = await context.newPage();
    for (const path of [
      "/docs-fixture/docs",
      `/docs-fixture/docs/tree/docs?rev=${revision}`,
      `/docs-fixture/docs/tree/docs/SCHEMA.md?rev=${revision}`,
      `/docs-fixture/docs/blob/docs/SCHEMA.md?rev=${revision}`,
      "/docs-fixture/docs/branches",
      `/docs-fixture/docs/commits?rev=${revision}`,
      `/docs-fixture/docs/commit/${revision}`,
    ]) {
      assert.equal((await page.goto(origin + path))?.status(), 200, path);
      assert.equal(await page.locator("main > .repo-heading").count(), 1, path);
      const header = await page.locator(".compact-header").boundingBox();
      const heading = await page.locator("main > .repo-heading").boundingBox();
      assert.ok(header && heading, path);
      assert.equal(heading.y - header.y - header.height, 24, `${width} ${path}`);
      // Compare against the previous spacing without assuming unrelated views
      // were already overflow-free (the history table can overflow on mobile).
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      await page.evaluate(
        (padding) => {
          (document.querySelector(".compact-header") as HTMLElement).style.marginBottom = "28px";
          (document.querySelector("main") as HTMLElement).style.paddingTop = `${padding}px`;
        },
        width > 650 ? 42 : 32,
      );
      const previousHeader = await page.locator(".compact-header").boundingBox();
      const previousHeading = await page.locator("main > .repo-heading").boundingBox();
      assert.ok(previousHeader && previousHeading);
      assert.equal(
        previousHeading.y - previousHeader.y - previousHeader.height,
        width > 650 ? 70 : 60,
      );
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        scrollWidth,
        path,
      );
    }
    // Existing directory spacing and unrelated shell spacing must remain unchanged.
    for (const [path, margin, padding] of [
      ["/", "0px", "24px"],
      ["/about", "28px", width > 650 ? "42px" : "32px"],
      ["/missing-owner/missing-repo", "28px", width > 650 ? "42px" : "32px"],
      ["/login", "0px", "24px"],
    ]) {
      await page.goto(origin + path);
      assert.equal(
        await page.locator(".compact-header").evaluate((el) => getComputedStyle(el).marginBottom),
        margin,
        String(path),
      );
      assert.equal(
        await page.locator("main").evaluate((el) => getComputedStyle(el).paddingTop),
        padding,
        String(path),
      );
    }
    console.log(
      `PASS 24px repository gap across seven views; unrelated spacing unchanged at ${width}px`,
    );
    await context.close();
  }
} finally {
  await browser.close();
}
