/** Local-only built-Worker Account fixtures. Start HTTPS Wrangler with a fresh
 * /tmp/simplerepos-local-* DB, then pass that directory and port (default 8800).
 * Creates and removes only its own users, sessions and credential rows.
 * No provider calls, real identities, remote D1 or production mutations.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { AGENT_PROMPT } from "../../src/modules/account/agent-prompt";

const state = process.argv[2],
  port = Number(process.argv[3] ?? 8800);
if (!/^\/tmp\/simplerepos-local-[a-zA-Z0-9_-]+$/.test(state ?? ""))
  throw Error("Pass explicit local persistence directory");
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Invalid local port");
const origin = "https://simplerepos.melbourneandrew.com";
const suffix = randomBytes(4).toString("hex"),
  owner = `account-${suffix}-${"x".repeat(22)}`,
  empty = `empty-${suffix}`,
  quota = `quota-${suffix}`;
const users = [owner, empty, quota],
  sessions = users.map(() => randomBytes(32).toString("hex"));
const ids = [1, 2, 3].map((i) => `${suffix}-${String(i).repeat(4)}-4000-8000-11111111ffff`);
const expires = Date.now() + 2592000000;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const temp = await mkdtemp("/tmp/simplerepos-account-fixtures-"),
  evidence = await mkdtemp("/tmp/simplerepos-account-evidence-");
async function sql(text: string) {
  const file = join(temp, "fixture.sql");
  await writeFile(file, text, { mode: 0o600 });
  execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "DB", "--local", "--persist-to", state, "--file", file],
    { stdio: "pipe" },
  );
}
const browser = await chromium.launch({
  args: [
    "--no-proxy-server",
    `--host-resolver-rules=MAP simplerepos.melbourneandrew.com 127.0.0.1:${port}, MAP * ~NOTFOUND`,
  ],
});
try {
  await sql(
    users
      .map(
        (user, i) =>
          `INSERT INTO users(id,access_issuer,access_sub,username,email) VALUES('${user}','https://local.invalid','${user}','${user}','fixture@example.invalid'); INSERT INTO sessions(token_hash,user_id,access_sub,email,expires_at) VALUES('${hash(sessions[i])}','${user}','${user}','fixture@example.invalid',${Date.now() + 900000});`,
      )
      .join("\n") +
      ids
        .map(
          (id, i) =>
            `INSERT INTO tokens(id,user_id,name,token_hash,expires_at,created_at,revoked_at) VALUES('${id}','${owner}','Git credential','${hash(id)}',${i === 1 ? Date.now() - 1000 : expires},'2026-11-30 23:59:59',${i === 2 ? Date.now() : "NULL"});`,
        )
        .join("\n") +
      Array.from(
        { length: 10 },
        (_, i) =>
          `INSERT INTO tokens(id,user_id,name,token_hash,expires_at) VALUES('${quota}-${i}','${quota}','Git credential','${hash(`${quota}-${i}`)}',${expires});`,
      ).join("\n"),
  );
  for (const viewport of [
    { width: 976, height: 954 },
    { width: 390, height: 844 },
    { width: 320, height: 640 },
  ]) {
    const context = await browser.newContext({
      viewport,
      ignoreHTTPSErrors: true,
      javaScriptEnabled: false,
    });
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    await context.addCookies([
      {
        name: "__Host-sr-session",
        value: sessions[0],
        url: origin,
        secure: true,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    const page = await context.newPage();
    const response = await page.goto(`${origin}/account`);
    assert.equal(response?.status(), 200);
    assert.match(response?.headers()["cache-control"] ?? "", /no-store/);
    await expect(page.getByRole("heading", { name: "Account", exact: true })).toBeVisible();
    await expect(page.locator(".account-identity strong")).toHaveText(owner);
    await expect(page.getByRole("table")).toHaveCount(1);
    await expect(page.locator("tbody tr")).toHaveCount(3);
    const shorts = await page.locator(".credential-id summary code").allTextContents();
    assert.equal(new Set(shorts).size, 3);
    for (const id of ids)
      await expect(page.locator(`summary[id="credential-${id}"]`)).toHaveAccessibleName(
        `Credential ${id}`,
      );
    await expect(page.getByRole("button", { name: "Revoke", exact: true })).toHaveCount(1);
    await expect(
      page.getByRole("button", { name: "Revoke", exact: true }),
    ).toHaveAccessibleDescription(`Credential ${ids[0]}`);
    for (const status of ["Active", "Expired", "Revoked"])
      await expect(page.locator("tbody").getByText(status, { exact: true })).toHaveCount(1);
    await expect(page.locator("tbody time").first()).toHaveAttribute(
      "datetime",
      "2026-11-30T23:59:59.000Z",
    );
    assert.ok(
      (await page.locator("tbody time").allTextContents()).every((text) => text.endsWith(" UTC")),
    );
    await page.locator(".credential-id summary").first().click();
    await expect(page.locator(".credential-full-id").first()).toBeVisible();
    await expect(page.locator(".credential-full-id").first()).toHaveText(ids[0]);
    const table = page.getByRole("region", { name: "Git credentials table", exact: true });
    await table.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    assert.equal(await table.evaluate((el) => el === document.activeElement), true);
    assert.equal(await table.evaluate((el) => getComputedStyle(el).outlineWidth), "2px");
    if (await table.evaluate((el) => el.scrollWidth > el.clientWidth)) {
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    }
    await expect(page.getByLabel("Agent prompt", { exact: true })).toHaveValue(AGENT_PROMPT);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
      true,
      JSON.stringify(
        await page.evaluate(() =>
          [...document.querySelectorAll("body *")]
            .filter(
              (el) =>
                (el.getBoundingClientRect().right > document.documentElement.clientWidth ||
                  el.getBoundingClientRect().left < 0) &&
                !el.closest(".account-table-scroll"),
            )
            .slice(0, 12)
            .map((el) => ({
              tag: el.tagName,
              cls: el.className,
              right: el.getBoundingClientRect().right,
              width: el.clientWidth,
              scroll: el.scrollWidth,
            })),
        ),
      ),
    );
    await page.screenshot({
      path: join(evidence, `${viewport.width}-credentials.png`),
      fullPage: true,
    });
    await page.goto(`${origin}/account?error=revoke`);
    await expect(page.locator(".account-settings").getByRole("alert")).toContainText(
      "Revocation was not confirmed",
    );
    await context.addCookies([
      {
        name: "__Host-sr-session",
        value: sessions[2],
        url: origin,
        secure: true,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    await page.goto(`${origin}/account`);
    await page.getByRole("button", { name: "Issue Git credential", exact: true }).click();
    await expect(page.locator(".account-settings").getByRole("alert")).toContainText(
      "10 active Git credentials",
    );
    await expect(page.getByLabel("One-time Git credential")).toHaveCount(0);
    await context.close();
    const enhanced = await browser.newContext({
      viewport,
      ignoreHTTPSErrors: true,
      permissions: ["clipboard-read", "clipboard-write"],
    });
    await enhanced.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    await enhanced.addCookies([
      {
        name: "__Host-sr-session",
        value: sessions[0],
        url: origin,
        secure: true,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    const client = await enhanced.newPage();
    await client.goto(`${origin}/account`);
    await client.getByRole("button", { name: "Copy agent prompt", exact: true }).click();
    await expect(client.getByRole("status")).toHaveText("Agent prompt copied.");
    assert.equal(await client.evaluate(() => navigator.clipboard.readText()), AGENT_PROMPT);
    await client.evaluate(
      "Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{writeText:async()=>{throw new DOMException('Denied','NotAllowedError')}}})",
    );
    await client.getByRole("button", { name: "Copy agent prompt", exact: true }).click();
    await expect(client.getByRole("status")).toContainText("Copy unavailable");
    const selection = await client.getByLabel("Agent prompt", { exact: true }).evaluate((el) => {
      const t = el as HTMLTextAreaElement;
      return { active: t === document.activeElement, start: t.selectionStart, end: t.selectionEnd };
    });
    assert.deepEqual(selection, { active: true, start: 0, end: AGENT_PROMPT.length });
    await client.evaluate(() =>
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined }),
    );
    await client.getByRole("button", { name: "Copy agent prompt", exact: true }).click();
    await expect(client.getByRole("status")).toContainText("Copy unavailable");
    assert.equal(
      await client.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
      true,
    );
    await client.screenshot({
      path: join(evidence, `${viewport.width}-prompt-fallback.png`),
      fullPage: true,
    });
    await enhanced.close();
    console.log(
      `PASS Account table, exact IDs/UTC, status/actions, quota errors, clipboard/fallback and no overflow at ${viewport.width}`,
    );
  }
  // Hydrated one-time reveal also proves copying never includes the visible secret.
  // The separate native-forms regression covers these actions with JavaScript disabled.
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    permissions: ["clipboard-read", "clipboard-write"],
  });
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  await context.addCookies([
    {
      name: "__Host-sr-session",
      value: sessions[1],
      url: origin,
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const page = await context.newPage();
  await page.goto(`${origin}/account`);
  await expect(page.getByText("No Git credentials yet.", { exact: true })).toBeVisible();
  await sql("ALTER TABLE tokens RENAME TO tokens_unavailable_fixture;");
  try {
    await page.reload();
    await expect(page.locator(".account-settings").getByRole("alert")).toContainText(
      "Credential list unavailable.",
    );
  } finally {
    await sql("ALTER TABLE tokens_unavailable_fixture RENAME TO tokens;");
  }
  await page.goto(`${origin}/account`);
  await page.getByRole("button", { name: "Issue Git credential", exact: true }).click();
  await expect(page.getByLabel("One-time Git credential")).toHaveValue(/^sr_[a-f0-9]{64}$/);
  await page.getByRole("button", { name: "Copy agent prompt", exact: true }).click();
  await expect(page.locator(".agent-prompt [role=status]")).toHaveText("Agent prompt copied.");
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), AGENT_PROMPT);
  await page.getByRole("link", { name: "Refresh credential list", exact: true }).click();
  await expect(page.getByLabel("One-time Git credential")).toHaveCount(0);
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByRole("button", { name: "Revoke", exact: true }).click();
  await expect(page.getByText("Credential revoked.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Revoke", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
  await context.close();
  console.log(`PASS empty/issue/one-time reveal/refresh/revoke/sign-out. Evidence: ${evidence}`);
} finally {
  await browser.close();
  const values = users.map((user) => `'${user}'`).join(",");
  try {
    await sql(
      `DELETE FROM tokens WHERE user_id IN (${values}); DELETE FROM sessions WHERE user_id IN (${values}); DELETE FROM quota_windows WHERE scope IN (${values}); DELETE FROM users WHERE id IN (${values});`,
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
