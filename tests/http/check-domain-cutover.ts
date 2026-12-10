/** Local-only built-Worker host/auth/isolation probes. Never makes a production request. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request as https } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { LEGACY_ORIGIN, PRODUCTION_ORIGIN } from "../../src/modules/deployment/routing";

const state = process.argv[2],
  port = Number(process.argv[3] ?? 8810);
if (
  !state?.startsWith("/tmp/simplerepos-local-") ||
  !Number.isInteger(port) ||
  port < 1024 ||
  port > 65535
)
  throw Error("Pass disposable local persistence and a local port");
const canonical = new URL(PRODUCTION_ORIGIN).host,
  legacy = new URL(LEGACY_ORIGIN).host;
const suffix = randomBytes(6).toString("hex"),
  owner = `cutover-${suffix}`,
  other = `other-${suffix}`;
const session = randomBytes(32).toString("hex"),
  otherSession = randomBytes(32).toString("hex");
const secrets = Array.from({ length: 3 }, () => `sr_${randomBytes(32).toString("hex")}`);
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const temp = await mkdtemp(join(tmpdir(), "simplerepos-cutover-"));
async function sql(text: string) {
  const file = join(temp, "fixture.sql");
  await writeFile(file, text, { mode: 0o600 });
  execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "DB", "--local", "--persist-to", state, "--file", file],
    { stdio: "pipe" },
  );
}
async function http(
  host: string,
  path: string,
  method = "GET",
  headers: Record<string, string> = {},
) {
  return new Promise<{
    status: number;
    headers: import("node:http").IncomingHttpHeaders;
    body: Buffer;
  }>((resolve, reject) => {
    const req = https(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method,
        rejectUnauthorized: false,
        headers: { host, ...headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.setTimeout(15000, () => req.destroy(Error("Local HTTP timeout")));
    req.on("error", reject);
    req.end();
  });
}
const browser = await chromium.launch({
  args: [
    "--no-proxy-server",
    `--host-resolver-rules=MAP ${canonical} 127.0.0.1:${port}, MAP ${legacy} 127.0.0.1:${port}, MAP * ~NOTFOUND`,
  ],
});
try {
  await sql(`INSERT INTO users(id,access_issuer,access_sub,username,email) VALUES('${owner}','https://fixture.invalid','${owner}','${owner}','owner@example.invalid'),('${other}','https://fixture.invalid','${other}','${other}','other@example.invalid');
INSERT INTO sessions(token_hash,user_id,access_sub,email,expires_at) VALUES('${hash(session)}','${owner}','${owner}','owner@example.invalid',${Date.now() + 600000}),('${hash(otherSession)}','${other}','${other}','other@example.invalid',${Date.now() + 600000});
INSERT INTO repos(id,owner_id,name,artifact_name,request_key,visibility,status) VALUES('${owner}-public','${owner}','public','${owner}-public','public','public','ready'),('${owner}-private','${owner}','private','${owner}-private','private','private','ready');
INSERT INTO tokens(id,user_id,name,token_hash,expires_at,revoked_at) VALUES('${other}-valid','${other}','Fixture','${hash(secrets[0])}',${Date.now() + 600000},NULL),('${owner}-expired','${owner}','Fixture','${hash(secrets[1])}',${Date.now() - 60000},NULL),('${owner}-revoked','${owner}','Fixture','${hash(secrets[2])}',${Date.now() + 600000},${Date.now()});`);
  const guidance = await readFile("src/modules/guidance/simplerepos/SKILL.md");
  for (const path of ["/skill.md", "/SKILL.md", "/llms.txt"]) {
    const r = await http(canonical, path);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, guidance);
    assert.equal((await http(canonical, path, "HEAD")).body.length, 0);
  }
  assert.deepEqual(
    (await http(canonical, "/remote-origin.png")).body,
    await readFile("public/remote-origin.png"),
  );
  assert.match(
    (await http(canonical, "/")).body.toString(),
    /https:\/\/simplrepos.com\/remote-origin.png/,
  );
  const ownAccount = await http(canonical, "/account", "GET", {
    cookie: `__Host-sr-session=${session}`,
  });
  assert.equal(ownAccount.status, 200);
  assert.match(
    ownAccount.body.toString(),
    /Follow https:\/\/simplrepos.com\/skill.md to connect to Simple Repos\./,
  );
  for (const path of [
    "/",
    "/about",
    "/account",
    "/skill.md",
    `/${owner}/private/raw?rev=${"a".repeat(40)}&path=secret.md`,
  ]) {
    const r = await http(legacy, path, "GET", { cookie: `__Host-sr-session=${session}` });
    assert.equal(r.status, 308);
    assert.equal(r.headers.location, PRODUCTION_ORIGIN + path);
    assert.equal(r.headers["set-cookie"], undefined);
    assert.equal(r.body.length, 0);
    assert.equal(r.headers["referrer-policy"], "no-referrer");
    assert.match(r.headers["cache-control"] ?? "", /private.*no-store/);
  }
  for (const method of ["GET", "POST"]) {
    const r = await http(legacy, "/auth/callback?state=secret", method);
    assert.equal(r.status, 421);
    assert.equal(r.headers.location, undefined);
  }
  for (const path of ["/account", "/new", "/auth/start", "/auth/complete", "/auth/logout"])
    assert.equal((await http(legacy, path, "POST", { origin: PRODUCTION_ORIGIN })).status, 421);
  for (const path of ["/auth/start", "/auth/complete", "/auth/logout"])
    assert.equal((await http(canonical, path, "POST", { origin: LEGACY_ORIGIN })).status, 403);
  for (const host of [
    "unknown.example",
    `${canonical}.evil.invalid`,
    `www.${canonical}`,
    "unknown.workers.dev",
  ])
    for (const path of [
      "/account",
      "/skill.md",
      `/${owner}/private.git/info/refs?service=git-upload-pack`,
    ])
      assert.equal((await http(host, path)).status, 421);
  const nonowner = `Basic ${btoa(`${other}:${secrets[0]}`)}`;
  for (const host of [canonical, legacy]) {
    for (const suffix of [
      "git-upload-pack?",
      "git-receive-pack?",
      "info/refs?%73ervice=git-upload-pack",
      "info/refs?service=git-upload-pack&",
      "info/refs?service=git-upload-pack&service=git-upload-pack",
    ]) {
      const r = await http(
        host,
        `/${owner}/public.git/${suffix}`,
        suffix.startsWith("info") ? "GET" : "POST",
      );
      assert.equal(r.status, 400, `${host}: malformed Git query`);
      assert.equal(r.headers.location, undefined);
    }
    for (const service of ["git-upload-pack", "git-receive-pack"]) {
      for (const discovery of [true, false]) {
        const suffix = discovery ? `info/refs?service=${service}` : service;
        const method = discovery ? "GET" : "POST";
        const headers: Record<string, string> = discovery
          ? {}
          : { "content-type": `application/x-${service}-request` };
        for (const name of ["private", "missing"])
          for (const [extra, expected] of [
            [{}, 401],
            [
              {
                cookie: `__Host-sr-session=${session}`,
                "cf-access-jwt-assertion": "not-a-git-credential",
              },
              401,
            ],
            [{ authorization: nonowner }, 404],
          ] as const) {
            const r = await http(host, `/${owner}/${name}.git/${suffix}`, method, {
              ...headers,
              ...extra,
            });
            assert.equal(r.status, expected);
            assert.equal(r.headers.location, undefined);
            assert.doesNotMatch(r.body.toString(), /artifact|secret|fixture|cutover-/);
          }
        for (const auth of [
          "invalid",
          `Basic ${btoa(`${owner}:${secrets[1]}`)}`,
          `Basic ${btoa(`${owner}:${secrets[2]}`)}`,
        ])
          assert.equal(
            (
              await http(host, `/${owner}/public.git/${suffix}`, method, {
                ...headers,
                authorization: auth,
              })
            ).status,
            401,
          );
        if (service === "git-receive-pack")
          assert.equal(
            (
              await http(host, `/${owner}/public.git/${suffix}`, method, {
                ...headers,
                authorization: nonowner,
              })
            ).status,
            404,
          );
      }
    }
  }
  for (const cookie of [undefined, `__Host-sr-session=${otherSession}`])
    assert.equal(
      (
        await http(
          canonical,
          `/${owner}/private/raw?rev=${"a".repeat(40)}&path=secret.md`,
          "GET",
          cookie ? { cookie } : {},
        )
      ).status,
      404,
    );
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await context.route("**/*", (route) =>
    [PRODUCTION_ORIGIN, LEGACY_ORIGIN].includes(new URL(route.request().url()).origin)
      ? route.continue()
      : route.abort(),
  );
  await context.addCookies([
    {
      name: "__Host-sr-session",
      value: session,
      url: LEGACY_ORIGIN,
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const page = await context.newPage();
  const initialRequest = page.waitForRequest(`${LEGACY_ORIGIN}/account`);
  await page.goto(`${LEGACY_ORIGIN}/account`);
  assert.ok(
    (await (await initialRequest).allHeaders()).cookie?.includes(`__Host-sr-session=${session}`),
    "the initial legacy request must actually carry its host-only session cookie",
  );
  assert.equal(page.url(), `${PRODUCTION_ORIGIN}/login`);
  await expect(page.getByRole("heading", { name: "Sign In", exact: true })).toBeVisible();
  assert.equal(
    (await context.cookies(PRODUCTION_ORIGIN)).some((c) => c.name === "__Host-sr-session"),
    false,
  );
  console.log(
    "PASS built Worker: canonical guidance/metadata/image/prompt; safe legacy redirects; host-only cookie isolation; callback/CSRF/mutation/unknown-host rejection; both-host Git invalid/expired/revoked/nonowner/private denial matrix. Local only.",
  );
} finally {
  await browser.close();
  try {
    await sql(
      `DELETE FROM tokens WHERE user_id IN ('${owner}','${other}'); DELETE FROM sessions WHERE user_id IN ('${owner}','${other}'); DELETE FROM repos WHERE owner_id IN ('${owner}','${other}'); DELETE FROM users WHERE id IN ('${owner}','${other}');`,
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
