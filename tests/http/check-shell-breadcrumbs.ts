/** Local built-Worker check with the docs-fixture/docs fixture documented in
 * docs/markdown-diagrams.md. Usage: npx tsx tests/http/check-shell-breadcrumbs.ts 8815
 * Only loopback GETs; no production traffic or mutations.
 */
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const port = Number(process.argv[2] ?? 8815);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Invalid port");
const origin = "https://simplrepos.com",
  base = "/docs-fixture/docs",
  rev = "a".repeat(40);
const browser = await chromium.launch({
  args: [
    "--no-proxy-server",
    `--host-resolver-rules=MAP simplrepos.com 127.0.0.1:${port}, MAP * ~NOTFOUND`,
  ],
});
try {
  for (const width of [994, 390, 320]) {
    const context = await browser.newContext({
      viewport: { width, height: 844 },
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
      "/",
      "/about",
      "/login",
      "/signup",
      "/account",
      "/new",
      "/missing-owner/missing-repo",
      base,
    ]) {
      const response = await page.goto(origin + path);
      assert.ok(response && response.status() < 500, path);
      await expect(page.locator(".page > footer")).toHaveCount(0);
      const padding = await page.evaluate(
        () =>
          Number.parseFloat(
            getComputedStyle(document.querySelector(".page") as Element).paddingBottom,
          ) +
          Number.parseFloat(
            getComputedStyle(document.querySelector("main") as Element).paddingBottom,
          ),
      );
      assert.ok(padding >= 28, `${path}: bottom padding ${padding}`);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
        path,
      );
      if (path === "/about") {
        const footer = page.locator("footer.about-attribution");
        await expect(footer).toContainText("Built by Andrew Melbourne");
        for (const [name, href] of [
          ["Andrew Melbourne on X", "https://x.com/melbourneandrew"],
          ["Andrew Melbourne on LinkedIn", "https://www.linkedin.com/in/melbourneandrew"],
          ["Simple Repos on GitHub", "https://github.com/Melbourneandrew/simplerepos"],
        ])
          await expect(footer.getByRole("link", { name, exact: true })).toHaveAttribute(
            "href",
            href,
          );
        assert.deepEqual(
          await footer.evaluate((el) => {
            const style = getComputedStyle(el);
            return [
              style.marginTop,
              style.paddingTop,
              style.paddingBottom,
              style.fontSize,
              style.gap,
            ];
          }),
          ["32px", "16px", "8px", "13px", "12px"],
        );
      } else await expect(page.locator("footer")).toHaveCount(0);
    }
    for (const path of [base, `${base}?rev=${rev}`, `${base}/tree?rev=${rev}`]) {
      await page.goto(origin + path);
      await expect(page.locator(".file-breadcrumb")).toHaveCount(0);
      const commit = await page.locator(".latest-commit").boundingBox(),
        listing = await page.locator(".file-panel").boundingBox();
      assert.ok(commit && listing);
      assert.equal(listing.y - commit.y - commit.height, 0, "No empty root breadcrumb gap");
    }
    await page.locator(".file-table").getByRole("link", { name: "docs", exact: true }).click();
    await expect(page).toHaveURL(`${origin}${base}/tree/docs?rev=${rev}`);
    const root = page.locator(".file-breadcrumb > a");
    await expect(root).toHaveText("docs");
    await expect(root).toHaveAttribute("href", `${base}?rev=${rev}`);
    await expect(page.locator(".file-breadcrumb")).not.toContainText("Root");
    const parent = page.locator(".file-table").getByRole("link", { name: "..", exact: true });
    await expect(parent).toHaveAttribute("href", `${base}/tree?rev=${rev}`);
    await parent.click();
    await expect(page).toHaveURL(`${origin}${base}/tree?rev=${rev}`);
    await expect(page.locator(".file-breadcrumb")).toHaveCount(0);
    await page.locator(".file-table").getByRole("link", { name: "docs", exact: true }).click();
    await page.locator(".file-table").getByRole("link", { name: "SCHEMA.md", exact: true }).click();
    await expect(page).toHaveURL(`${origin}${base}/blob/docs/SCHEMA.md?rev=${rev}`);
    await expect(root).toHaveText("docs");
    await expect(root).toHaveAttribute("href", `${base}?rev=${rev}`);
    const directory = page.locator(".file-breadcrumb span a").first();
    await expect(directory).toHaveAttribute("href", `${base}/tree/docs?rev=${rev}`);
    await directory.click();
    await expect(page).toHaveURL(`${origin}${base}/tree/docs?rev=${rev}`);
    await root.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`${origin}${base}?rev=${rev}`);
    await expect(page.locator(".file-breadcrumb")).toHaveCount(0);
    console.log(
      `PASS ${width}px: no Shell footer, preserved About attribution/padding, gap-free root and pinned breadcrumb/parent navigation`,
    );
    await context.close();
  }
} finally {
  await browser.close();
}
