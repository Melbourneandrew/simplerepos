import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as upper from "../src/app/(guidance-alias)/SKILL.md/route";
import * as llms from "../src/app/llms.txt/route";
import * as skill from "../src/app/skill.md/route";
import { guidanceMarkdown } from "../src/modules/guidance/document.generated";

const source = readFileSync(
  new URL("../src/modules/guidance/simplerepos/SKILL.md", import.meta.url),
);
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const routes = { "/llms.txt": llms, "/skill.md": skill, "/SKILL.md": upper };

test("generated guidance has no drift from the single authored UTF-8 Markdown source", () => {
  execFileSync(process.execPath, [
    "--import",
    "tsx",
    "src/modules/guidance/generate.ts",
    "--check",
  ]);
  assert.equal(new TextDecoder("utf-8", { fatal: true }).decode(source), guidanceMarkdown);
  assert.deepEqual(Buffer.from(guidanceMarkdown, "utf8"), source);
  assert.ok(!source.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])));
});

for (const [path, route] of Object.entries(routes)) {
  test(`${path} GET returns exact source bytes and SHA-256, including on repeated reads`, async () => {
    assert.equal(route.dynamic, "force-static");
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = route.GET();
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), "text/markdown; charset=utf-8");
      assert.equal(response.headers.get("cache-control"), "public, max-age=3600");
      assert.equal(response.headers.get("x-content-type-options"), "nosniff");
      assert.equal(response.headers.get("set-cookie"), null);
      assert.equal(response.headers.get("www-authenticate"), null);
      assert.equal(response.headers.get("location"), null);
      assert.equal(response.headers.get("vary"), null);
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.deepEqual(bytes, source);
      assert.equal(sha256(bytes), sha256(source));
    }
  });

  test(`${path} HEAD is empty with identical GET headers`, async () => {
    const get = route.GET();
    const head = route.HEAD();
    assert.equal(head.status, 200);
    assert.equal(head.body, null);
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    assert.deepEqual([...head.headers], [...get.headers]);
  });
}

test("Skill frontmatter has a valid folder-matching name and useful description", () => {
  const frontmatter =
    /^---\n\s*name: ([^\n]+)\ndescription: ([^\n]+)\n---\n\s*# SimpleRepos\n/.exec(
      guidanceMarkdown,
    );
  assert.ok(frontmatter);
  const [, name, description] = frontmatter;
  assert.equal(name, "simplerepos");
  assert.match(name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.ok(name.length <= 64);
  assert.ok(description.length > 0 && description.length <= 1024);
  assert.match(description, /Use SimpleRepos/);
  assert.match(description, /Git/);
  assert.match(guidanceMarkdown, /-o simplerepos\/SKILL\.md/);
});

test("guidance links use the canonical host, with safe Git and installation instructions", () => {
  const links = [...guidanceMarkdown.matchAll(/\[[^\]]+\]\((https:\/\/[^)]+)\)/g)].map(
    (match) => new URL(match[1]),
  );
  const firstParty = links.filter((url) => url.hostname === "simplerepos.melbourneandrew.com");
  assert.deepEqual(
    firstParty.map((url) => url.pathname),
    ["/", "/login", "/new", "/account", "/about", "/llms.txt", "/SKILL.md"],
  );
  for (const url of links) {
    assert.equal(url.username, "");
    assert.equal(url.password, "");
    assert.equal(url.search, "");
  }
  assert.match(
    guidanceMarkdown,
    /git clone https:\/\/simplerepos\.melbourneandrew\.com\/OWNER\/REPOSITORY\.git/,
  );
  assert.match(guidanceMarkdown, /git fetch origin/);
  assert.match(guidanceMarkdown, /git push origin HEAD/);
  assert.match(guidanceMarkdown, /30 days/);
  assert.match(guidanceMarkdown, /10 MiB/);
  assert.match(guidanceMarkdown, /60-second/);
  assert.match(guidanceMarkdown, /Never blindly replay/);
  assert.match(guidanceMarkdown, /git ls-remote origin/);
  assert.doesNotMatch(guidanceMarkdown, /simplrepos\.com|git\.example\.com|sr_[a-f0-9]{64}|@/);
});

test("route runtime dependency boundary contains only public constants and native Response", () => {
  const http = readFileSync(new URL("../src/modules/guidance/http.ts", import.meta.url), "utf8");
  assert.deepEqual(
    [...http.matchAll(/^import .* from "([^"]+)"/gm)].map((m) => m[1]),
    ["./document.generated"],
  );
  assert.doesNotMatch(http, /cookies\(|headers\(|process\.env|fetch\(|readFile|cloudflare\//);
  for (const path of Object.keys(routes)) {
    const entry = readFileSync(
      new URL(
        `../src/app${path === "/SKILL.md" ? "/(guidance-alias)" : ""}${path}/route.ts`,
        import.meta.url,
      ),
      "utf8",
    );
    assert.deepEqual(
      [...entry.matchAll(/^import .* from "([^"]+)"/gm)].map((m) => m[1]),
      ["@/modules/guidance/http"],
    );
    assert.doesNotMatch(entry, /Request|cookies\(|headers\(|redirect\(/);
  }
});
