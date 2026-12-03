/** Built-Worker browser regression with local-only disposable directory fixtures.
 * Build Worker, migrate a fresh /tmp/simplerepos-local-* directory, then start
 * HTTPS Wrangler on 8797 with that --persist-to path. Run:
 * npx tsx tests/http/check-directory-rows.ts /tmp/simplerepos-local-rows-XXXXXX 8797
 * All browser traffic stays on loopback; no provider repositories or production writes.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, chromium, expect } from "@playwright/test";

const state = process.argv[2],
  port = Number(process.argv[3] ?? 8797);
if (!/^\/tmp\/simplerepos-local-[a-zA-Z0-9_-]+$/.test(state ?? ""))
  throw Error("Pass a disposable local persistence directory");
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Invalid local port");
const origin = "https://simplrepos.com";
const temp = await mkdtemp("/tmp/simplerepos-row-fixtures-");
const evidence = await mkdtemp("/tmp/simplerepos-row-evidence-");
const suffix = randomBytes(5).toString("hex");
const owner = `fixture-a-${suffix}-${"x".repeat(18)}`;
const owners = [owner, ...["b", "c", "d", "e", "f"].map((letter) => `fixture-${letter}-${suffix}`)];
const longName = `long-${"n".repeat(95)}`;
const token = randomBytes(32).toString("hex");
const digest = createHash("sha256").update(token).digest("hex");
const ids = owners.map((name) => `'${name}'`).join(",");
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
  await sql(
    owners
      .map(
        (name) =>
          `INSERT INTO users(id,access_issuer,access_sub,username,email) VALUES('${name}','https://local.invalid','${name}','${name}','fixture@example.invalid');`,
      )
      .join("\n") +
      `INSERT INTO sessions(token_hash,user_id,access_sub,email,expires_at) VALUES('${digest}','${owner}','${owner}','fixture@example.invalid',${Date.now() + 900000});` +
      owners
        .flatMap((name, o) =>
          Array.from({ length: 9 }, (_, i) => {
            const repoName = o === 0 && i === 0 ? longName : `repo-${String(i).padStart(2, "0")}`;
            const description =
              i === 0
                ? "A readable repository description with real fixture metadata."
                : i === 1
                  ? "w".repeat(180)
                  : "";
            const id = `${name}-${i}`;
            return `INSERT INTO repos(id,owner_id,name,description,artifact_name,visibility,status,created_at) VALUES('${id}','${name}','${repoName}','${description}','local-${id}','public','ready','2026-11-30 23:59:00');`;
          }),
        )
        .join("\n") +
      `INSERT INTO repos(id,owner_id,name,artifact_name,visibility,status,created_at) VALUES('${owner}-private','${owner}','private-only','local-${owner}-private','private','ready','2026-11-30 23:59:00');`,
  );
  browser = await chromium.launch({
    args: [
      "--no-proxy-server",
      `--host-resolver-rules=MAP simplrepos.com 127.0.0.1:${port}, MAP * ~NOTFOUND`,
    ],
  });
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
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin && route.request().method() === "GET"
        ? route.continue()
        : route.abort(),
    );
    const page = await context.newPage();
    async function inspect(path: string, count: number, active: string | null, screenshot: string) {
      const response = await page.goto(origin + path);
      assert.equal(response?.status(), 200);
      const rows = page.locator(".repo-row");
      await expect(rows).toHaveCount(count);
      const selected = page.locator('.topnav [aria-current="page"]');
      await expect(selected).toHaveCount(active ? 1 : 0);
      if (active) await expect(selected).toHaveText(active);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
        true,
      );
      const row = rows.first(),
        heading = row.locator(".repo-row-heading"),
        title = row.locator(".repo-row-title");
      const style = await row.evaluate((el) => {
        const s = getComputedStyle(el);
        return {
          top: s.paddingTop,
          bottom: s.paddingBottom,
          border: s.borderBottomWidth,
          background: s.backgroundColor,
        };
      });
      assert.deepEqual(style, {
        top: "24px",
        bottom: "24px",
        border: "1px",
        background: "rgba(0, 0, 0, 0)",
      });
      assert.equal(await title.evaluate((el) => getComputedStyle(el).color), "rgb(88, 166, 255)");
      assert.equal(await title.evaluate((el) => getComputedStyle(el).fontWeight), "600");
      assert.equal(
        await row
          .locator(".repo-row-visibility")
          .evaluate((el) => getComputedStyle(el).borderTopWidth),
        "1px",
      );
      const headBox = await heading.boundingBox(),
        metaBox = await row.locator(".repo-row-metadata").boundingBox();
      assert.ok(headBox && metaBox && metaBox.y >= headBox.y + headBox.height);
      const text = await row.textContent();
      assert.match(text ?? "", /Owner fixture-/);
      assert.match(text ?? "", /Created Nov 30, 2026/);
      assert.doesNotMatch(text ?? "", /Updated|TypeScript|JavaScript|stars/i);
      await expect(rows.locator("button,svg,canvas")).toHaveCount(0);
      // Keyboard-only traversal reaches the actual repo link with a visible outline.
      await page.keyboard.press("Tab");
      for (let i = 0; i < 14 && !(await title.evaluate((el) => el === document.activeElement)); i++)
        await page.keyboard.press("Tab");
      assert.equal(await title.evaluate((el) => el === document.activeElement), true);
      assert.equal(await title.evaluate((el) => getComputedStyle(el).outlineWidth), "2px");
      assert.equal(await title.evaluate((el) => getComputedStyle(el).outlineStyle), "solid");
      await page.screenshot({ path: join(evidence, `${viewport.width}-${screenshot}.png`) });
    }
    await inspect("/", 50, "All Repositories", "all");
    await expect(page.getByRole("link", { name: longName, exact: true })).toBeVisible();
    await expect(page.locator(".repo-row-visibility").filter({ hasText: "Private" })).toHaveCount(
      0,
    );
    // Keep a nonempty literal filter throughout both directions; no JavaScript navigation.
    await page.getByRole("textbox", { name: "Search repositories", exact: true }).fill("fixture-");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    const firstRows = await page
      .locator(".repo-row-title")
      .evaluateAll((links) => links.map((a) => a.getAttribute("href")));
    const pager = page.getByRole("navigation", { name: "Pagination", exact: true });
    const next = pager.getByRole("link", { name: "Next page", exact: true });
    await expect(pager.locator('span[aria-disabled="true"]')).toHaveText("Previous");
    await expect(
      pager.locator('span[aria-disabled="true"] a, span[aria-disabled="true"][tabindex], button'),
    ).toHaveCount(0);
    await expect(next).toHaveText("Next");
    await expect(next).toHaveAttribute("rel", "next");
    const nextUrl = await next.getAttribute("href");
    assert.ok(nextUrl);
    const cursor = new URL(nextUrl, origin).searchParams.get("cursor");
    assert.ok(cursor);
    assert.equal(new URL(nextUrl, origin).searchParams.get("q"), "fixture-");
    const styles = await next.evaluate((el) => {
      const s = getComputedStyle(el),
        svg = el.querySelector("svg");
      return {
        font: s.fontSize,
        line: s.lineHeight,
        padding: s.padding,
        border: s.borderTopWidth,
        borderColor: s.borderTopColor,
        radius: s.borderRadius,
        gap: s.gap,
        color: s.color,
        width: svg?.getBoundingClientRect().width,
        height: svg?.getBoundingClientRect().height,
      };
    });
    assert.deepEqual(styles, {
      font: "14px",
      line: "20px",
      padding: "5px 10px",
      border: "1px",
      borderColor: "rgba(0, 0, 0, 0)",
      radius: "6px",
      gap: "4px",
      color: "rgb(88, 166, 255)",
      width: 16,
      height: 16,
    });
    assert.equal(await pager.evaluate((el) => getComputedStyle(el).marginTop), "16px");
    assert.equal(await pager.evaluate((el) => getComputedStyle(el).marginBottom), "16px");
    assert.equal(
      await pager.locator("span").evaluate((el) => getComputedStyle(el).color),
      "rgb(148, 151, 156)",
    );
    const navBox = await pager.boundingBox(),
      firstBox = await pager.locator(":scope > span").boundingBox(),
      lastBox = await next.boundingBox();
    assert.ok(navBox && firstBox && lastBox);
    assert.ok(
      Math.abs((firstBox.x + lastBox.x + lastBox.width) / 2 - (navBox.x + navBox.width / 2)) < 1,
    );
    await next.hover();
    assert.notEqual(
      await next.evaluate((el) => getComputedStyle(el).borderTopColor),
      "rgba(0, 0, 0, 0)",
    );
    await page.mouse.move(0, 0);
    // Start at the final row link; Tab must skip disabled Previous and focus Next.
    await page.locator(".repo-row-metadata a").last().focus();
    await page.keyboard.press("Tab");
    await expect(next).toBeFocused();
    assert.equal(await next.evaluate((el) => getComputedStyle(el).outlineWidth), "2px");
    assert.equal(await next.evaluate((el) => getComputedStyle(el).outlineStyle), "solid");
    await page.screenshot({ path: join(evidence, `${viewport.width}-pager-first.png`) });
    await page.keyboard.press("Enter");
    await expect(page.locator(".repo-row")).toHaveCount(4);
    const lastRows = await page
      .locator(".repo-row-title")
      .evaluateAll((links) => links.map((a) => a.getAttribute("href")));
    assert.equal(new Set([...firstRows, ...lastRows]).size, 54);
    await expect(pager.locator('span[aria-disabled="true"]')).toHaveText("Next");
    const previous = pager.getByRole("link", { name: "Previous page", exact: true });
    await expect(previous).toHaveText("Previous");
    await expect(previous).toHaveAttribute("rel", "prev");
    await expect(previous).toHaveAttribute("href", "/?q=fixture-");
    await page.locator(".repo-row-metadata a").last().focus();
    await page.keyboard.press("Tab");
    await expect(previous).toBeFocused();
    await page.screenshot({ path: join(evidence, `${viewport.width}-pager-last.png`) });
    await page.keyboard.press("Enter");
    await expect(page.locator(".repo-row")).toHaveCount(50);
    assert.equal(new URL(page.url()).searchParams.get("cursor"), null);
    assert.equal(new URL(page.url()).searchParams.get("q"), "fixture-");
    assert.deepEqual(
      await page
        .locator(".repo-row-title")
        .evaluateAll((links) => links.map((a) => a.getAttribute("href"))),
      firstRows,
    );
    // Existing query and owner/scope bindings still reject cross-view cursor reuse.
    for (const path of [
      `/?q=repo-01&cursor=${encodeURIComponent(cursor)}`,
      `/${owner}?q=fixture-&cursor=${encodeURIComponent(cursor)}`,
    ]) {
      await page.goto(origin + path);
      await expect(page.getByRole("heading", { name: "Temporarily unavailable" })).toBeVisible();
      await expect(pager).toHaveCount(0);
    }
    await page.goto(`${origin}/?q=fixture-`);
    await page.getByRole("textbox", { name: "Search repositories", exact: true }).fill("repo-01");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.locator(".repo-row")).toHaveCount(6);
    await expect(pager).toHaveCount(0);
    await expect(page.locator(".repo-row-description").first()).toHaveText("w".repeat(180));
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
      true,
    );
    await page.goto(`${origin}/?q=no-such-repository-${suffix}`);
    await expect(page.getByRole("heading", { name: "No repositories found" })).toBeVisible();
    await expect(pager).toHaveCount(0);
    await inspect(`/${owner}`, 9, null, "owner-anonymous");
    await expect(pager).toHaveCount(0);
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
    for (const path of [nextUrl, `/?scope=mine&q=fixture-&cursor=${encodeURIComponent(cursor)}`]) {
      await page.goto(origin + path);
      await expect(page.getByRole("heading", { name: "Temporarily unavailable" })).toBeVisible();
      await expect(pager).toHaveCount(0);
    }
    await inspect("/?scope=mine", 10, "Your Repositories", "mine");
    await expect(pager).toHaveCount(0);
    await expect(page.locator(".repo-row-visibility").filter({ hasText: "Private" })).toHaveCount(
      1,
    );
    await page
      .getByRole("textbox", { name: "Search repositories", exact: true })
      .fill("private-only");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    assert.equal(new URL(page.url()).searchParams.get("scope"), "mine");
    await expect(page.locator(".repo-row")).toHaveCount(1);
    await expect(pager).toHaveCount(0);
    await expect(page.locator(".repo-row-description")).toHaveCount(0);
    await expect(page.locator(".repo-row-visibility")).toHaveText("Private");
    await inspect(`/${owner}`, 10, null, "owner-signed-in");
    await expect(pager).toHaveCount(0);
    await inspect("/", 50, "All Repositories", "all-signed-in");
    await expect(page.locator(".repo-row-visibility").filter({ hasText: "Private" })).toHaveCount(
      0,
    );
    await context.close();
    console.log(
      `PASS populated All/Your/owner, long names/descriptions, keyboard, search and pagination at ${viewport.width}x${viewport.height}`,
    );
  }
  console.log(`Screenshots: ${evidence}`);
} finally {
  try {
    await browser?.close();
  } finally {
    try {
      await sql(
        `DELETE FROM sessions WHERE token_hash='${digest}'; DELETE FROM repos WHERE owner_id IN (${ids}); DELETE FROM users WHERE id IN (${ids});`,
      );
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }
}
