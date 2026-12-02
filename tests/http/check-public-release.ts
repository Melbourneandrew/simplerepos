/** Read-only hosted check. No fixture creation, login, billing, DNS or source publication. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const origin = "https://simplrepos.com";
const source = process.argv[2],
  version = process.argv[3];
if (!/^[a-f0-9]{40}$/.test(source ?? "") || !version)
  throw Error("Usage: tsx tests/http/check-public-release.ts <source-SHA> <Worker-version-ID>");
const expected = await readFile("src/modules/guidance/simplerepos/SKILL.md");
async function check(path: string, method = "GET") {
  const r = await fetch(`${origin}${path}`, {
    method,
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(r.status, 200, `${path}: HTTP ${r.status}`);
  assert.equal(r.headers.get("x-simplerepos-source"), source);
  assert.equal(r.headers.get("x-simplerepos-version"), version);
  assert.equal(r.headers.get("set-cookie"), null);
  assert.equal(r.headers.get("location"), null);
  return r;
}
for (const path of ["/llms.txt", "/skill.md", "/SKILL.md"]) {
  const r = await check(path);
  assert.equal(r.headers.get("content-type"), "text/markdown; charset=utf-8");
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), expected);
  assert.equal((await (await check(path, "HEAD")).arrayBuffer()).byteLength, 0);
}
const image = await check("/remote-origin.png");
assert.equal(image.headers.get("content-type"), "image/png");
assert.deepEqual(
  Buffer.from(await image.arrayBuffer()),
  await readFile("public/remote-origin.png"),
);
const home = await check("/");
assert.match(home.headers.get("cache-control") ?? "", /private.*no-store/);
const html = await home.text();
assert.match(html, /property="og:image" content="https:\/\/simplrepos.com\/remote-origin.png"/);
assert.doesNotMatch(html, /Account services are temporarily unavailable|Temporarily unavailable/);
const about = await check("/about");
assert.match(await about.text(), /id="system-design"/);
for (const path of ["/", "/about", "/skill.md", "/account"]) {
  const r = await fetch(`https://simplerepos.melbourneandrew.com${path}`, {
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(r.status, 308);
  assert.equal(r.headers.get("location"), origin + path);
  assert.equal(r.headers.get("set-cookie"), null);
  assert.equal(r.headers.get("referrer-policy"), "no-referrer");
  assert.match(r.headers.get("cache-control") ?? "", /private.*no-store/);
  assert.equal(r.headers.get("x-simplerepos-source"), source);
  assert.equal(r.headers.get("x-simplerepos-version"), version);
}
console.log(
  JSON.stringify(
    {
      origin,
      source,
      version,
      guidanceBytes: expected.length,
      guidanceSha256: createHash("sha256").update(expected).digest("hex"),
      checks: [
        "three-guidance-GET-HEAD-byte-equality",
        "approved-PNG-byte-equality",
        "canonical-OG-metadata",
        "exact-legacy-host-safe-GET-redirects",
        "public-home",
        "combined-about",
        "runtime-source-and-version-headers",
      ],
      notCovered: [
        "real-OTP-signup",
        "owner-and-nonowner-private-Git-isolation",
        "provider-allocation-envelope",
      ],
    },
    null,
    2,
  ),
);
