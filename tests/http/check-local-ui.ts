/** Explicit local-only Worker HTTP smoke test. Never targets remote D1 or a hosted origin. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request as https } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

const state = process.argv[2];
if (!state?.startsWith("/tmp/simplerepos-local-"))
  throw Error("Pass the explicit /tmp/simplerepos-local-* persistence directory");
const host = "simplerepos.melbourneandrew.com",
  port = Number(process.argv[3] ?? 8787);
const token = randomBytes(32).toString("hex"),
  otherToken = randomBytes(32).toString("hex"),
  suffix = randomBytes(4).toString("hex"),
  owner = `test-${suffix}`,
  other = `other-${suffix}`,
  privateName = `private-${suffix}`,
  publicName = `public-${suffix}`;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const temp = await mkdtemp(join(tmpdir(), "simplerepos-http-fixture-"));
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
  path: string,
  {
    cookie,
    method = "GET",
    headers = {},
    body,
  }: { cookie?: string; method?: string; headers?: Record<string, string>; body?: Buffer } = {},
) {
  return await new Promise<{
    status: number;
    headers: import("node:http").IncomingHttpHeaders;
    bytes: Buffer;
  }>((resolve, reject) => {
    const req = https(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method,
        rejectUnauthorized: false,
        headers: { host, ...(cookie ? { cookie } : {}), ...headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            bytes: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
const ownerCookie = `__Host-sr-session=${token}`,
  otherCookie = `__Host-sr-session=${otherToken}`;
try {
  await sql(`INSERT INTO users(id,access_issuer,access_sub,username,email) VALUES('${owner}','https://local-test.invalid','${owner}','${owner}','owner@example.invalid'),('${other}','https://local-test.invalid','${other}','${other}','other@example.invalid');
 INSERT INTO sessions(token_hash,user_id,access_sub,email,expires_at) VALUES('${hash(token)}','${owner}','${owner}','owner@example.invalid',${Date.now() + 600000}),('${hash(otherToken)}','${other}','${other}','other@example.invalid',${Date.now() + 600000});
 INSERT INTO repos(id,owner_id,name,artifact_name,request_key,visibility,status) VALUES('${publicName}','${owner}','${publicName}','local-${publicName}','${randomBytes(32).toString("hex")}','public','ready'),('${privateName}','${owner}','${privateName}','local-${privateName}','${randomBytes(32).toString("hex")}','private','ready');`);
  const home = await http("/");
  assert.equal(home.status, 200);
  assert.match(home.bytes.toString(), new RegExp(publicName));
  assert.doesNotMatch(home.bytes.toString(), new RegExp(privateName));
  assert.match(home.headers["cache-control"] ?? "", /private.*no-store/);
  const mine = await http("/?scope=mine", { cookie: ownerCookie });
  assert.match(mine.bytes.toString(), new RegExp(privateName));
  assert.match(mine.bytes.toString(), /Account/);
  const nonowner = await http(`/${owner}`, { cookie: otherCookie });
  assert.doesNotMatch(nonowner.bytes.toString(), new RegExp(privateName));
  const ownPublic = await http("/", { cookie: ownerCookie });
  assert.doesNotMatch(ownPublic.bytes.toString(), new RegExp(privateName));
  const anonAccount = await http("/account");
  assert.equal(anonAccount.status, 307);
  assert.equal(anonAccount.headers.location, "/login");
  const account = await http("/account", { cookie: ownerCookie });
  assert.equal(account.status, 200);
  assert.match(account.bytes.toString(), /Issue Git credential/);
  assert.match(account.bytes.toString(), new RegExp(owner));
  assert.doesNotMatch(account.bytes.toString(), /owner@example.invalid|local-test.invalid/);

  const forms = account.bytes.toString().match(/<form\b[\s\S]*?<\/form>/g) ?? [];
  const issuance = forms.find((f) => f.includes("Issue Git credential"));
  assert.ok(issuance);
  const decodeHtml = (s: string) =>
    s
      .replaceAll("&quot;", '"')
      .replaceAll("&#x27;", "'")
      .replaceAll("&amp;", "&")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">");
  async function submit(formHtml: string, origin = `https://${host}`) {
    const data = new FormData();
    for (const field of formHtml.matchAll(/<input\b[^>]*>/g)) {
      const name = /name="([^"]*)"/.exec(field[0])?.[1],
        value = /value="([^"]*)"/.exec(field[0])?.[1] ?? "";
      if (name) data.append(decodeHtml(name), decodeHtml(value));
    }
    const encoded = new Request(`https://${host}/account`, { method: "POST", body: data });
    return http("/account", {
      cookie: ownerCookie,
      method: "POST",
      headers: { origin, "content-type": encoded.headers.get("content-type") ?? "" },
      body: Buffer.from(await encoded.arrayBuffer()),
    });
  }
  const issued = await submit(issuance);
  assert.equal(issued.status, 200);
  assert.match(issued.bytes.toString(), /sr_[a-f0-9]{64}/);
  assert.match(issued.headers["cache-control"] ?? "", /private.*no-store/);
  const replay = await submit(issuance);
  assert.equal(replay.status, 200);
  assert.doesNotMatch(replay.bytes.toString(), /sr_[a-f0-9]{64}/);
  assert.match(replay.bytes.toString(), /already issued/);
  const refreshed = await http("/account", { cookie: ownerCookie });
  assert.doesNotMatch(refreshed.bytes.toString(), /sr_[a-f0-9]{64}/);
  const revocation = (refreshed.bytes.toString().match(/<form\b[\s\S]*?<\/form>/g) ?? []).find(
    (f) => f.includes('name="credentialId"'),
  );
  assert.ok(revocation);
  const revoked = await submit(revocation);
  assert.equal(revoked.status, 303);
  assert.equal(revoked.headers.location, "/account?revoked=1");
  const finalAccount = await http("/account", { cookie: ownerCookie });
  assert.match(finalAccount.bytes.toString(), /Revoked/);
  const create = await http("/new", { cookie: ownerCookie });
  assert.match(create.bytes.toString(), /value="private" checked=""|checked="" value="private"/);
  assert.match(create.bytes.toString(), /maxLength="100"/i);
  assert.doesNotMatch(create.bytes.toString(), /preview_repos|sample data/);
  const source = await readFile("src/modules/guidance/simplerepos/SKILL.md");
  for (const path of ["/llms.txt", "/skill.md", "/SKILL.md"]) {
    for (const cookie of [undefined, ownerCookie]) {
      const r = await http(path, { cookie, headers: { authorization: "invalid" } });
      assert.equal(r.status, 200);
      assert.deepEqual(r.bytes, source);
      assert.match(r.headers["content-type"] ?? "", /^text\/markdown; charset=utf-8$/);
      assert.equal(r.headers["set-cookie"], undefined);
      assert.equal(r.headers.location, undefined);
    }
    const h = await http(path, { method: "HEAD" });
    assert.equal(h.status, 200);
    assert.equal(h.bytes.length, 0);
  }
  const about = await http("/about");
  assert.match(about.bytes.toString(), /id="system-design"/);
  assert.match(about.bytes.toString(), /Cloudflare Workers/);
  assert.doesNotMatch(about.bytes.toString(), /class="eyebrow"/);
  const design = await http("/design");
  assert.equal(design.status, 307);
  assert.equal(design.headers.location, "/about#system-design");
  const image = await http("/remote-origin.png");
  assert.equal(image.status, 200);
  assert.equal(image.headers["content-type"], "image/png");
  assert.deepEqual(image.bytes, await readFile("public/remote-origin.png"));
  assert.match(
    home.bytes.toString(),
    /property="og:image" content="https:\/\/simplerepos.melbourneandrew.com\/remote-origin.png"/,
  );
  assert.match(home.bytes.toString(), /name="twitter:card" content="summary_large_image"/);
  const denied = await http(`/${owner}/${privateName}/raw?rev=${"a".repeat(40)}&path=README.md`);
  assert.equal(denied.status, 404);
  assert.doesNotMatch(denied.bytes.toString(), /local-/);
  console.log(
    JSON.stringify(
      {
        localOnly: true,
        checks: [
          "anonymous-public-directory",
          "owner-private-directory",
          "nonowner-owner-list-isolation",
          "public-excludes-own-private",
          "account-redirect-and-primary-session",
          "private-default-creation",
          "one-time-issuance-acknowledgement-replay-and-native-revoke",
          "guidance-three-path-byte-equality-anonymous-and-authenticated",
          "guidance-head-no-cookie-no-redirect",
          "combined-about-and-design-redirect",
          "social-png",
          "anonymous-private-raw-denial",
        ],
        guidanceSha256: hash(source.toString()),
        guidanceBytes: source.length,
      },
      null,
      2,
    ),
  );
} finally {
  await sql(
    `DELETE FROM tokens WHERE user_id IN ('${owner}','${other}'); DELETE FROM sessions WHERE user_id IN ('${owner}','${other}');DELETE FROM repos WHERE owner_id IN ('${owner}','${other}');DELETE FROM users WHERE id IN ('${owner}','${other}');`,
  );
  await rm(temp, { recursive: true, force: true });
}
