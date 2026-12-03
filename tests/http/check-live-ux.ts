/** Read-only local Worker UX regression. Build Worker, migrate an empty disposable
 * local DB, start HTTPS Wrangler on 8791, then: npx tsx tests/http/check-live-ux.ts
 * Optional arguments: local port, email|chooser (default email). Screenshots go to /tmp/simplerepos-ux-*.
 * No identities, repositories, login intents, or production requests are created.
 */
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";

const port = Number(process.argv[2] ?? 8791);
const mode = process.argv[3] ?? "email";
if (!["email", "chooser"].includes(mode)) throw Error("Expected email or chooser mode");
const signInLabel = mode === "chooser" ? "Continue with email or Google" : "Continue with email";
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Invalid local port");
const host = "simplrepos.com",
  origin = `https://${host}`;
const evidence = await mkdtemp("/tmp/simplerepos-ux-");
const browser = await chromium.launch({
  args: [
    "--no-proxy-server",
    `--host-resolver-rules=MAP ${host} 127.0.0.1:${port}, MAP * ~NOTFOUND`,
  ],
});
try {
  for (const viewport of [
    { width: 994, height: 954 },
    { width: 390, height: 844 },
    { width: 320, height: 640 },
  ]) {
    const context = await browser.newContext({
      viewport,
      ignoreHTTPSErrors: true,
      javaScriptEnabled: false,
    });
    // Every mutation is intercepted. A native sign-in click is observed, never sent.
    await context.route("**/*", (route) => {
      const request = route.request();
      if (new URL(request.url()).origin !== origin) return route.abort();
      if (request.method() !== "GET") return route.fulfill({ status: 204 });
      return route.continue();
    });
    const page = await context.newPage();
    const routes: [string, string | null][] = [
      ["/", "All Repositories"],
      ["/?q=needle", "All Repositories"],
      ["/?q=needle&cursor=invalid", "All Repositories"],
      ["/?scope=mine", "Your Repositories"],
      ["/?scope=mine&q=needle&cursor=invalid", "Your Repositories"],
      ["/about", "About"],
      ["/login", "Sign in"],
      ["/login?error=expired", "Sign in"],
      ["/missing-owner", null],
      ["/missing-owner/missing-repo", null],
    ];
    for (const [path, active] of routes) {
      const response = await page.goto(origin + path);
      assert.ok(response && response.status() < 500, path);
      const nav = page.getByRole("navigation", { name: "Main navigation" });
      const selected = nav.locator('[aria-current="page"]');
      await expect(selected).toHaveCount(active ? 1 : 0);
      if (active) {
        await expect(selected).toHaveText(active);
        assert.equal(
          await selected.evaluate((e) => getComputedStyle(e).textDecorationLine),
          "underline",
        );
        // Keyboard focus has an independent outline; it is not the active underline.
        await page.keyboard.press("Tab");
        for (
          let i = 0;
          i < 8 && !(await selected.evaluate((e) => e === document.activeElement));
          i++
        )
          await page.keyboard.press("Tab");
        assert.equal(await selected.evaluate((e) => e === document.activeElement), true);
        assert.equal(await selected.evaluate((e) => getComputedStyle(e).outlineStyle), "solid");
        assert.equal(await selected.evaluate((e) => getComputedStyle(e).outlineWidth), "2px");
      }
      await expect(nav.getByRole("link", { name: "About", exact: true })).toHaveCount(1);
      await expect(
        page.locator("footer").getByRole("link", { name: "About", exact: true }),
      ).toHaveCount(0);
      const width = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      assert.ok(
        width.scroll <= width.client,
        `${path}: no horizontal overflow at ${viewport.width}`,
      );
      if (path.startsWith("/?") || path === "/") {
        const header = await page.locator(".compact-header").boundingBox();
        const content = await page
          .locator(path.includes("scope=mine") ? "main > h1" : 'input[name="q"]')
          .boundingBox();
        assert.ok(header && content);
        const gap = content.y - header.y - header.height;
        assert.ok(gap >= 20 && gap <= 28, `${path}: gap ${gap}`);
      }
      if (path === "/about") {
        const article = page.locator("article.about-page");
        const intro = article.locator(":scope > p").first();
        const artifacts = intro.getByRole("link", { name: "Cloudflare Artifacts", exact: true });
        await expect(artifacts).toHaveAttribute(
          "href",
          "https://developers.cloudflare.com/artifacts/",
        );
        // No hover/focus is needed to recognize this inline link.
        assert.equal(
          await artifacts.evaluate((el) => getComputedStyle(el).textDecorationLine),
          "underline",
        );
        await expect(intro).toContainText("providing the Git storage.");
        await expect(intro).toContainText(
          "private repositories and all writes belong only to their owner.",
        );
        await expect(article.locator("h2")).toHaveText([
          "Why",
          "System design",
          "Limits and recovery",
          "Git over HTTPS",
          "Agent guidance",
        ]);
        await expect(article.locator(":scope > p + h2").first()).toHaveText("Why");
        await expect(
          article.locator("h2").first().locator("xpath=following-sibling::*[1]"),
        ).toHaveText(
          "Sometimes a project just needs a Git remote. Push from the tools you already use, then share a public repository with a link anyone can browse or clone without an account.",
        );
        await expect(article.locator("#system-design")).toHaveText("System design");
        for (
          let i = 0;
          i < 8 && !(await artifacts.evaluate((el) => el === document.activeElement));
          i++
        )
          await page.keyboard.press("Tab");
        assert.equal(await artifacts.evaluate((el) => el === document.activeElement), true);
        assert.equal(await artifacts.evaluate((el) => getComputedStyle(el).outlineWidth), "2px");
      }
      if (path.startsWith("/login")) {
        const panel = await page.locator(".signin-panel").boundingBox();
        const main = await page.locator("main").boundingBox();
        const button = page.getByRole("button", {
          name: signInLabel,
          exact: true,
        });
        const box = await button.boundingBox();
        assert.ok(panel && main && box);
        assert.ok(panel.width <= 380);
        assert.ok(
          Math.abs(panel.x + panel.width / 2 - viewport.width / 2) <= 1,
          "panel horizontally centered",
        );
        assert.ok(
          Math.abs(panel.y + panel.height / 2 - main.y - main.height / 2) <= 1,
          "panel vertically centered in content",
        );
        assert.ok(Math.abs(box.width - (panel.width - 50)) <= 1, "full-width provider button");
        assert.ok(box.height >= 44);
        await expect(page.locator(".signin-providers form")).toHaveCount(1);
        await expect(page.locator(".signin-providers form")).toHaveAttribute(
          "action",
          "/auth/start",
        );
        await expect(page.locator(".signin-providers form")).toHaveAttribute("method", "post");
        assert.equal(response.headers()["referrer-policy"], "same-origin");
        await expect(
          page.getByText("Choose email or Google on Cloudflare Access.", { exact: true }),
        ).toHaveCount(mode === "chooser" ? 1 : 0);
        await expect(page.locator('.signin-providers input[name="provider"]')).toHaveCount(0);
      }
      if (["/", "/?scope=mine", "/login", "/login?error=expired", "/about"].includes(path)) {
        await page.mouse.click(viewport.width - 2, viewport.height - 2);
        await page.screenshot({
          path: `${evidence}/${viewport.width}-${path.replace(/[^a-z]/g, "_") || "home"}.png`,
          fullPage: true,
        });
      }
    }
    // A real GET search preserves selected scope without client JavaScript.
    await page.goto(`${origin}/`);
    await page.getByRole("textbox", { name: "Search repositories", exact: true }).fill("needle");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page).toHaveURL(`${origin}/?q=needle`);
    await expect(page.locator('.topnav [aria-current="page"]')).toHaveText("All Repositories");
    await page
      .getByRole("navigation")
      .getByRole("link", { name: "Your Repositories", exact: true })
      .click();
    await expect(page.locator('.topnav [aria-current="page"]')).toHaveText("Your Repositories");
    await expect(
      page.getByText("to see your public and private repositories.", { exact: false }),
    ).toBeVisible();
    await page.goto(`${origin}/login`);
    const post = page.waitForRequest((r) => r.method() === "POST");
    await page.getByRole("button", { name: signInLabel }).click();
    const request = await post;
    assert.equal(request.url(), `${origin}/auth/start`);
    assert.equal((await request.allHeaders()).origin, origin);
    await context.close();
    console.log(
      `PASS SSR, nav, gap, focus, sign-in and wrapping: ${viewport.width}x${viewport.height}`,
    );
  }
  console.log(`Screenshots: ${evidence}`);
} finally {
  await browser.close();
}
