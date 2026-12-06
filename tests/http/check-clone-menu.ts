/** Local-only built Worker test using fixtures/markdown-worker.ts. Migrate a fresh
 * /tmp/simplerepos-local-* state first, then start that fixture Worker with it.
 * Usage: npx tsx tests/http/check-clone-menu.ts /tmp/simplerepos-local-clone-XXXX 8814
 * Fixtures are removed in finally. All browser traffic stays on loopback.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, chromium, expect } from "@playwright/test";

const state = process.argv[2],
  port = Number(process.argv[3] ?? 8814);
if (!/^\/tmp\/simplerepos-local-[a-zA-Z0-9_-]+$/.test(state ?? ""))
  throw Error("Disposable local state required");
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Invalid port");
const temp = await mkdtemp("/tmp/simplerepos-clone-fixture-");
const evidence = await mkdtemp("/tmp/simplerepos-clone-evidence-");
const id = `clone-${randomBytes(6).toString("hex")}`;
const owner = `${id}-${"o".repeat(20)}`,
  name = "r".repeat(100);
const token = randomBytes(32).toString("hex"),
  digest = createHash("sha256").update(token).digest("hex");
const origin = "https://simplrepos.com",
  base = `/${owner}/${name}`,
  remote = `${origin}${base}.git`;
const rev = "a".repeat(40);
async function sql(text: string) {
  const file = join(temp, "fixture.sql");
  await writeFile(file, text, { mode: 0o600 });
  execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "DB", "--local", "--persist-to", state, "--file", file],
    { stdio: "pipe" },
  );
}
let browser: Browser | undefined;
try {
  await sql(`INSERT INTO users(id,access_issuer,access_sub,username,email) VALUES('${id}','https://local.invalid','${id}','${owner}','fixture@example.invalid');
    INSERT INTO sessions(token_hash,user_id,access_sub,email,expires_at) VALUES('${digest}','${id}','${id}','fixture@example.invalid',${Date.now() + 1800000});
    INSERT INTO repos(id,owner_id,name,artifact_name,visibility,status,default_branch) VALUES('${id}-repo','${id}','${name}','local-docs','public','ready','main');
    INSERT INTO repos(id,owner_id,name,artifact_name,visibility,status) VALUES('${id}-empty','${id}','empty','local-empty','public','ready');`);
  browser = await chromium.launch({
    args: [
      "--no-proxy-server",
      `--host-resolver-rules=MAP simplrepos.com 127.0.0.1:${port}, MAP * ~NOTFOUND`,
    ],
  });
  for (const width of [994, 390, 320]) {
    const height = width === 320 ? 640 : 844;
    for (const javascript of [false, true]) {
      await sql(`UPDATE repos SET visibility='public' WHERE id='${id}-repo';`);
      const context = await browser.newContext({
        viewport: { width, height },
        ignoreHTTPSErrors: true,
        javaScriptEnabled: javascript,
        permissions: javascript ? ["clipboard-read", "clipboard-write"] : [],
      });
      await context.route("**/*", (route) =>
        new URL(route.request().url()).origin === origin && route.request().method() === "GET"
          ? route.continue()
          : route.abort(),
      );
      const page = await context.newPage();
      for (const path of [
        `${base}?rev=${rev}`,
        `${base}/tree/docs/SCHEMA.md?rev=${rev}`,
        `${base}/commits?rev=${rev}`,
        `/${owner}/empty`,
        `/${owner}/empty/commits`,
      ]) {
        assert.equal((await page.goto(origin + path))?.status(), 200);
        const expected = path.includes("/empty") ? `${origin}/${owner}/empty.git` : remote;
        const beforeWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        const summary = page.locator(".clone-picker > summary"),
          panel = page.locator(".clone-popover");
        await summary.focus();
        await page.keyboard.press("Enter");
        await expect(panel).toBeVisible();
        assert.equal(
          await panel.locator("h3").evaluate((el) => getComputedStyle(el).marginTop),
          "0px",
        );
        const field = page.getByRole("textbox", { name: "HTTPS clone URL" });
        const copy = page.getByRole("button", { name: "Copy HTTPS clone URL" });
        await expect(field).toHaveValue(expected);
        assert.equal(await field.evaluate((el) => (el as HTMLInputElement).readOnly), true);
        const url = new URL(await field.inputValue());
        assert.equal(url.search + url.hash + url.username + url.password, "");
        await expect(panel).toContainText("Public cloning needs no login");
        await expect(panel.getByRole("link", { name: "Git HTTPS guide" })).toHaveAttribute(
          "href",
          "/about#git-https",
        );
        await page.keyboard.press("Tab");
        await expect(field).toBeFocused();
        await page.keyboard.press("ControlOrMeta+A");
        assert.equal(
          await field.evaluate(
            (el) =>
              ((el as HTMLInputElement).selectionEnd ?? 0) -
              ((el as HTMLInputElement).selectionStart ?? 0),
          ),
          expected.length,
        );
        if (javascript) {
          await expect(copy).toBeEnabled();
          await page.keyboard.press("Tab");
          await expect(copy).toBeFocused();
          assert.equal(await copy.evaluate((el) => getComputedStyle(el).outlineWidth), "2px");
          await page.keyboard.press("Enter");
          await expect(panel.getByRole("status")).toHaveText("Clone URL copied.");
          assert.equal(await page.evaluate(() => navigator.clipboard.readText()), expected);
          await expect(copy).toBeFocused();
        } else await expect(copy).toBeDisabled();
        // Scroll the panel into view, retaining its position directly under Clone.
        await panel.scrollIntoViewIfNeeded();
        const box = await panel.boundingBox(),
          trigger = await summary.boundingBox();
        assert.ok(box && trigger);
        // Chromium rounds scrolling to whole CSS pixels; allow subpixel edge rounding.
        assert.ok(
          box.x >= 0 &&
            box.x + box.width <= width &&
            box.y >= 0 &&
            box.y + box.height <= height + 1,
          JSON.stringify({ width, height, javascript, path, box, trigger }),
        );
        assert.ok(Math.abs(box.y - trigger.y - trigger.height - 7) < 1);
        assert.equal(
          await panel.evaluate((el) => getComputedStyle(el).backgroundColor),
          "rgb(26, 28, 30)",
        );
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), beforeWidth);
        if (javascript) {
          await page.keyboard.press("Escape");
          await expect(panel).toBeHidden();
          await expect(summary).toBeFocused();
          await summary.click();
          await page.locator(".repo-heading").click();
          await expect(panel).toBeHidden();
        } else {
          await summary.focus();
          await page.keyboard.press("Enter");
          await expect(panel).toBeHidden();
        }
        const branch = page.locator(".branch-picker > summary");
        if (await branch.count()) {
          if (javascript) {
            await summary.click();
            await branch.focus();
            await page.keyboard.press("Escape");
            await expect(branch).toBeFocused();
            await expect(panel).toBeHidden();
          }
          await branch.focus();
          await page.keyboard.press("Enter");
          await expect(page.locator(".branch-picker")).toHaveAttribute("open", "");
          await page.keyboard.press("Enter");
          await expect(page.locator(".branch-picker")).not.toHaveAttribute("open", "");
        }
      }
      if (javascript) {
        await page.goto(`${origin}${base}?rev=${rev}`);
        await page.locator(".clone-picker > summary").click();
        const field = page.getByRole("textbox", { name: "HTTPS clone URL" });
        const copy = page.getByRole("button", { name: "Copy HTTPS clone URL" });
        await expect(copy).toBeEnabled();
        for (const missing of [false, false, true]) {
          await page.evaluate(
            missing
              ? "Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })"
              : "Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new DOMException('Denied', 'NotAllowedError'); } } })",
          );
          await copy.click();
          await expect(page.locator(".clone-feedback")).toHaveText(
            "Copy unavailable. Select the URL and copy it manually.",
          );
          await expect(field).toBeFocused();
          assert.equal(
            await field.evaluate((el) =>
              (el as HTMLInputElement).value.slice(
                (el as HTMLInputElement).selectionStart ?? 0,
                (el as HTMLInputElement).selectionEnd ?? 0,
              ),
            ),
            remote,
          );
        }
        await page.screenshot({ path: join(evidence, `${width}-fallback.png`), fullPage: true });
      }
      await sql(`UPDATE repos SET visibility='private' WHERE id='${id}-repo';`);
      await page.goto(`${origin}${base}?rev=${rev}`);
      await expect(page.locator(".clone-picker")).toHaveCount(0);
      await context.addCookies([
        {
          name: "__Host-sr-session",
          value: token,
          url: origin,
          secure: true,
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);
      await page.goto(`${origin}${base}?rev=${rev}`);
      await page.locator(".clone-picker > summary").click();
      await expect(page.locator(".clone-popover")).toContainText(
        "Private cloning and pushing require an owner Git credential",
      );
      await expect(page.getByRole("textbox", { name: "HTTPS clone URL" })).toHaveValue(remote);
      if (javascript) {
        const copy = page.getByRole("button", { name: "Copy HTTPS clone URL" });
        await expect(copy).toBeEnabled();
        await copy.click();
        await expect(page.locator(".clone-feedback")).toHaveText("Clone URL copied.");
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), remote);
      }
      await page.locator(".clone-popover").scrollIntoViewIfNeeded();
      const privateBox = await page.locator(".clone-popover").boundingBox();
      assert.ok(
        privateBox &&
          privateBox.x >= 0 &&
          privateBox.x + privateBox.width <= width &&
          privateBox.y >= 0 &&
          privateBox.y + privateBox.height <= height + 1,
      );
      await page.screenshot({
        path: join(evidence, `${width}-${javascript ? "enhanced" : "no-js"}-private.png`),
        fullPage: true,
      });
      console.log(
        `PASS Clone ${width}px JS=${javascript}: pinned/long/empty URLs, visibility, selection, copy/fallback, layout and branch picker`,
      );
      await context.close();
    }
  }
  const touch = await browser.newContext({
    viewport: { width: 320, height: 640 },
    ignoreHTTPSErrors: true,
    javaScriptEnabled: false,
    hasTouch: true,
    isMobile: true,
  });
  await touch.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin && route.request().method() === "GET"
      ? route.continue()
      : route.abort(),
  );
  await touch.addCookies([
    {
      name: "__Host-sr-session",
      value: token,
      url: origin,
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const mobile = await touch.newPage();
  await mobile.goto(`${origin}${base}?rev=${rev}`);
  await mobile.locator(".clone-picker > summary").tap();
  await expect(mobile.locator(".clone-popover")).toBeVisible();
  await mobile.getByRole("textbox", { name: "HTTPS clone URL" }).tap();
  await expect(mobile.getByRole("textbox", { name: "HTTPS clone URL" })).toHaveValue(remote);
  await mobile.locator(".clone-picker > summary").tap();
  await expect(mobile.locator(".clone-popover")).toBeHidden();
  await touch.close();
  console.log("PASS native touch fallback at 320x640");
  console.log(`Evidence: ${evidence}`);
} finally {
  await browser?.close();
  await sql(
    `DELETE FROM repos WHERE owner_id='${id}'; DELETE FROM sessions WHERE user_id='${id}'; DELETE FROM users WHERE id='${id}';`,
  );
  await rm(temp, { recursive: true, force: true });
}
