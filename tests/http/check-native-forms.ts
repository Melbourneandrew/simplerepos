/** Local-only real Chromium submissions. No Origin injection, fetch shim, or hosted OTP. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { request as https } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, type Page } from "@playwright/test";

const state = process.argv[2];
if (!state?.startsWith("/tmp/simplerepos-local-"))
  throw Error("Pass explicit local-only persistence directory");
const port = Number(process.argv[3] ?? 8789);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Invalid local port");
const host = "simplrepos.com",
  origin = `https://${host}`;
const temp = await mkdtemp(join(tmpdir(), "simplerepos-native-"));
const suffix = randomBytes(6).toString("hex"),
  username = `native-${suffix}`;
const proof = randomBytes(32).toString("hex");
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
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
    `--host-resolver-rules=MAP ${host} 127.0.0.1:${port}, MAP * ~NOTFOUND`,
  ],
});
const context = await browser.newContext({ ignoreHTTPSErrors: true, javaScriptEnabled: false });
// Deny every external request, even if resolver behavior changes. No remote side effects.
await context.route("**/*", (route) =>
  new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
);
const page = await context.newPage();
async function open(path: string) {
  const response = await page.goto(origin + path);
  assert.equal(response?.status(), 200);
  assert.equal(response?.headers()["referrer-policy"], "same-origin");
}
async function submit(page: Page, button: string, path: string, status: number) {
  const pending = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname === path,
  );
  await page.getByRole("button", { name: button, exact: true }).click();
  const response = await pending;
  assert.equal((await response.request().allHeaders()).origin, origin, `${button}: browser Origin`);
  assert.equal(response.status(), status, button);
  await page.waitForLoadState();
  return response;
}
try {
  // Capture callback locally, never invoke Access or claim OTP verification.
  await context.route(`${origin}/auth/callback?*`, (route) => route.fulfill({ status: 204 }));
  // Negative control reproduces the original bug using the same real login document.
  await context.route(`${origin}/login`, async (route) => {
    const response = await new Promise<{ body: Buffer; headers: Record<string, string> }>(
      (resolve, reject) => {
        const req = https(
          {
            hostname: "127.0.0.1",
            port,
            path: "/login",
            rejectUnauthorized: false,
            headers: { host },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () =>
              resolve({
                body: Buffer.concat(chunks),
                headers: {
                  "content-type": "text/html; charset=utf-8",
                  "referrer-policy": "no-referrer",
                },
              }),
            );
          },
        );
        req.on("error", reject);
        req.end();
      },
    );
    await route.fulfill({ status: 200, ...response });
  });
  await page.goto(`${origin}/login`);
  const denied = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/auth/start",
  );
  await page.getByRole("button", { name: "Continue with Cloudflare Access" }).click();
  const blocked = await denied;
  assert.equal(blocked.status(), 403);
  assert.equal((await blocked.request().allHeaders()).origin, "null");
  await context.unroute(`${origin}/login`);
  await open("/login");
  const login = await submit(page, "Continue with Cloudflare Access", "/auth/start", 303);
  assert.match(login.headers().location, /^\/auth\/callback\?state=[a-f0-9]{64}$/);
  assert.equal(login.headers()["referrer-policy"], "no-referrer");
  assert.ok(
    (await context.cookies()).some((c) => c.name === "__Host-sr-intent" && c.secure && c.httpOnly),
  );

  // Seed verified proof ONLY in disposable local D1; exercise real signup completion.
  await sql(
    `INSERT INTO onboarding_proofs(token_hash,access_issuer,access_sub,email,expires_at) VALUES('${hash(proof)}','https://native.invalid','${username}','${username}@example.invalid',${Date.now() + 600000});`,
  );
  await context.addCookies([
    {
      name: "__Host-sr-onboarding",
      value: proof,
      url: origin,
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await open("/signup");
  await page.getByLabel("Username", { exact: true }).fill(username);
  await submit(page, "Create account", "/auth/complete", 303);
  await expect(page.getByText(username, { exact: true }).first()).toBeVisible();
  assert.ok((await context.cookies()).some((c) => c.name === "__Host-sr-session"));

  await open("/account");
  await submit(page, "Issue Git credential", "/account", 200);
  await expect(page.getByLabel("One-time Git credential")).toHaveValue(/^sr_[a-f0-9]{64}$/);
  await open("/account");
  await submit(page, "Revoke", "/account", 303);
  await expect(page.getByText("Credential revoked.", { exact: true })).toBeVisible();

  await open("/new");
  // Valid browser input, invalid domain name: proves server action runs without provider writes.
  await page.getByLabel("Repository name", { exact: true }).fill("invalid.git");
  await submit(page, "Create repository", "/new", 200);
  await expect(page.getByRole("alert")).toBeVisible();
  assert.doesNotMatch(
    (await page.getByRole("alert").textContent()) ?? "",
    /origin|session|unavailable/i,
  );

  await open("/account");
  await submit(page, "Sign out", "/auth/logout", 303);
  assert.ok(!(await context.cookies()).some((c) => c.name === "__Host-sr-session"));
  await expect(page.getByRole("heading", { name: "Sign In", exact: true })).toBeVisible();

  // Raw negative probes complement native clicks; no Origin is supplied to positive tests.
  for (const action of ["start", "complete", "logout"]) {
    for (const badOrigin of [
      undefined,
      "null",
      "https://evil.example",
      "https://simplerepos.melbourneandrew.com",
      `${origin}.evil.example`,
      `${origin}:444`,
    ]) {
      const status = await new Promise<number | undefined>((resolve, reject) => {
        const req = https(
          {
            hostname: "127.0.0.1",
            port,
            path: `/auth/${action}`,
            method: "POST",
            rejectUnauthorized: false,
            headers: { host, ...(badOrigin === undefined ? {} : { origin: badOrigin }) },
          },
          (res) => {
            res.resume();
            res.on("end", () => resolve(res.statusCode));
          },
        );
        req.on("error", reject);
        req.end();
      });
      assert.equal(status, 403, `${action}: ${badOrigin}`);
    }
  }
  console.log(
    "PASS native Chromium (JavaScript disabled): login, seeded signup, issue, revoke, repository validation, logout; exact-Origin negative matrix. Local only, not OTP evidence.",
  );
} finally {
  const cookies = await context.cookies();
  const intent = cookies.find((c) => c.name === "__Host-sr-intent")?.value;
  await browser.close();
  await sql(
    `DELETE FROM onboarding_proofs WHERE token_hash='${hash(proof)}'; DELETE FROM tokens WHERE user_id IN (SELECT id FROM users WHERE username='${username}'); DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE username='${username}'); DELETE FROM users WHERE username='${username}'; ${intent ? `DELETE FROM login_intents WHERE token_hash='${hash(intent)}';` : ""}`,
  );
  await rm(temp, { recursive: true, force: true });
}
