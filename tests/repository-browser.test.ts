import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { failureMessage, readOutcome } from "../src/modules/repositories/browser/outcome";
import {
  authorTimestamp,
  browserUrl,
  exactPath,
  markdownUrl,
  parseView,
  queryPath,
  rawUrl,
  repositoryBase,
} from "../src/modules/repositories/browser/urls";
import { Branches, Content, Notice } from "../src/modules/repositories/components/repository-views";
import { SafeMarkdown } from "../src/modules/repositories/components/safe-markdown";
import { ContentError } from "../src/modules/repositories/server/content";

const sha = "a".repeat(40);
const base = "/alice/project";
const html = (element: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(element);

test("path segments round trip independently, including literal percent escapes", () => {
  const path = ["space #?.md", "%2f", "日本語", "a+b"];
  const url = new URL(rawUrl(base, sha, path), "https://firstparty.test");
  assert.deepEqual(exactPath(url.searchParams.getAll("path")), path);
  assert.equal(url.searchParams.get("rev"), sha);
  assert.deepEqual(queryPath({ path }), path);
  assert.match(browserUrl(base, "tree", path, sha), /space%20%23%3F.md\/%252f\//);
  assert.equal(repositoryBase("alice", "a b"), "/alice/a%20b");
});
test("decoded traversal, separators, oversized paths and ambiguous scalar queries fail closed", () => {
  for (const path of [[".."], ["."], ["a/b"], ["a\\b"], ["\0"], [""]])
    assert.throws(() => exactPath(path));
  assert.throws(() => exactPath(Array(33).fill("a")));
  assert.throws(() => exactPath(["é".repeat(1025)]));
  for (const query of [
    { ref: ["main", "dev"] },
    { rev: [sha, sha] },
    { rev: sha, ref: "main" },
    { cursor: ["a", "b"] },
  ])
    assert.throws(() => parseView([], query));
  assert.throws(() => parseView(["commit", "short"], {}));
  assert.throws(() => parseView(["branches", "extra"], {}));
});
test("branch switching preserves exact path but deliberately opens a new snapshot", () => {
  const url = new URL(
    browserUrl(base, "tree", ["src", "hello world.ts"], undefined, { branch: "feat/a+b" }),
    "https://firstparty.test",
  );
  assert.equal(url.pathname, `${base}/tree/src/hello%20world.ts`);
  assert.equal(url.searchParams.get("ref"), "feat/a+b");
  assert.equal(url.searchParams.has("rev"), false);
  assert.deepEqual(parseView(["tree", "src", "hello world.ts"], { ref: "feat/a+b" }).selection, {
    kind: "branch",
    name: "feat/a+b",
  });
});
test("history pagination, breadcrumbs and all parent URLs retain immutable revisions", () => {
  const url = new URL(
    browserUrl(base, "commits", ["src", "%25"], sha, { cursor: "bound+cursor/=" }),
    "https://firstparty.test",
  );
  assert.equal(url.searchParams.get("rev"), sha);
  assert.equal(url.searchParams.get("cursor"), "bound+cursor/=");
  assert.deepEqual(url.searchParams.getAll("path"), ["src", "%25"]);
  assert.equal(
    browserUrl(base, "commit", [], sha, { commit: sha }),
    `${base}/commit/${sha}?rev=${sha}`,
  );
});
test("Markdown relative links are pinned and encoded without URL normalization", () => {
  assert.equal(
    markdownUrl("../docs/a%20b.md#topic", base, sha, ["src"]),
    `${base}/tree/docs/a%20b.md?rev=${sha}#topic`,
  );
  assert.equal(markdownUrl("./%252f", base, sha, []), `${base}/tree/%252f?rev=${sha}`);
  for (const url of [
    "../../escape",
    "%2foutside",
    "%5coutside",
    "javascript:alert(1)",
    "data:text/html,x",
    "//remote.test/a",
    "java\nscript:x",
    "%00",
    "%ZZ",
  ])
    assert.equal(markdownUrl(url, base, sha, []), undefined, url);
  assert.equal(markdownUrl("https://example.org/help", base, sha, []), "https://example.org/help");
});
test("safe Markdown never executes HTML, unsafe links or loads local/remote images", () => {
  const output = html(
    createElement(SafeMarkdown, {
      base,
      revision: sha,
      text: '<script>alert(1)</script>\n\n[bad](javascript:alert%281%29)\n\n[local](docs/a%20b.md)\n\n![remote](https://tracking.invalid/x.png)\n\n![local](image.png)\n\n<iframe src="https://tracking.invalid"></iframe>',
    }),
  );
  assert.doesNotMatch(output, /<script|<iframe|<img|javascript:|src=/);
  assert.match(output, /Image omitted: remote/);
  assert.match(output, new RegExp(`href="${base}/tree/docs/a%20b.md\\?rev=${sha}"`));
});
test("source is escaped and raw/breadcrumb links retain SHA", () => {
  const output = html(
    createElement(Content, {
      repositoryName: "project",
      base,
      revision: sha,
      path: ["src", "<file>.tsx"],
      retry: base,
      content: {
        kind: "file",
        name: "<file>.tsx",
        hash: sha,
        executable: false,
        text: '<script>alert("x")</script>',
      },
    }),
  );
  assert.doesNotMatch(output, /<script>/);
  assert.match(output, /&lt;script&gt;/);
  assert.match(output, new RegExp(`raw\\?rev=${sha}&amp;path=src&amp;path=%3Cfile%3E.tsx`));
  assert.match(output, new RegExp(`/tree/src\\?rev=${sha}`));
});
test("README failure leaves successful directory listing intact and offers pinned retry", () => {
  const retry = browserUrl(base, "code", [], sha);
  const output = html(
    createElement(Content, {
      repositoryName: "project",
      base,
      revision: sha,
      path: [],
      retry,
      content: {
        kind: "directory",
        entries: [{ name: "live.ts", type: "blob", mode: "100644", hash: sha }],
        readme: {
          kind: "failed",
          name: "README.md",
          error: new ContentError({ reason: "timeout" }),
        },
      },
    }),
  );
  assert.match(output, /live.ts/);
  assert.match(output, /README.md/);
  assert.match(output, /Retry this view/);
  assert.match(output, new RegExp(`href="${base}\\?rev=${sha}"`));
});
test("absent README is omitted; plain README stays escaped, not Markdown", () => {
  const absent = html(
    createElement(Content, {
      repositoryName: "project",
      base,
      revision: sha,
      path: [],
      retry: base,
      content: { kind: "directory", entries: [], readme: { kind: "absent" } },
    }),
  );
  assert.doesNotMatch(absent, /readme-panel/);
  const plain = html(
    createElement(Content, {
      repositoryName: "project",
      base,
      revision: sha,
      path: [],
      retry: base,
      content: {
        kind: "directory",
        entries: [],
        readme: { kind: "ready", name: "README", text: "# title <script>", markdown: false },
      },
    }),
  );
  assert.match(plain, /<pre># title &lt;script&gt;<\/pre>/);
});
test("symlinks and submodules display data only without raw or remote navigation", () => {
  for (const content of [
    { kind: "symlink" as const, name: "link", hash: sha, target: "https://evil.test" },
    { kind: "submodule" as const, name: "sub", hash: sha },
  ]) {
    const output = html(
      createElement(Content, {
        repositoryName: "project",
        base,
        revision: sha,
        path: [content.name],
        retry: base,
        content,
      }),
    );
    assert.doesNotMatch(output, /href="https:|>Raw</);
    assert.match(output, content.kind === "symlink" ? /not followed/ : /not fetched/);
  }
});
test("branch list links retain selected path without a fixture fallback", () => {
  const output = html(
    createElement(Branches, {
      base,
      section: "tree",
      path: ["src", "a b"],
      branches: [{ name: "dev/next", hash: sha }],
      selected: "main",
    }),
  );
  assert.match(output, /tree\/src\/a%20b\?ref=dev%2Fnext/);
  assert.doesNotMatch(output, /sample|preview/);
});
test("typed failures remain distinct, sanitized and pin their retry snapshot", async () => {
  const outcome = await readOutcome(
    Effect.fail({ reason: "missing_path", revision: sha, secret: "DO_NOT_RENDER" }),
  );
  assert.deepEqual(outcome, {
    ok: false,
    error: { reason: "missing_path", revision: sha, limit: undefined },
  });
  const defect = await readOutcome(Effect.die(new Error("SECRET")));
  assert.deepEqual(defect, { ok: false, error: { reason: "unavailable" } });
  const output = html(createElement(Notice, { error: { reason: "initializing" }, retry: base }));
  assert.match(output, /not known to be empty/);
  assert.doesNotMatch(output, /SECRET|DO_NOT_RENDER/);
  assert.notEqual(
    failureMessage({ reason: "not_found" }),
    failureMessage({ reason: "unavailable" }),
  );
  assert.match(failureMessage({ reason: "default_missing" }), /Select a remaining branch/);
  assert.match(failureMessage({ reason: "oversized" }), /512 KiB/);
});
test("author timestamps tolerate the full metadata integer domain", () => {
  assert.equal(authorTimestamp(0), "1970-01-01T00:00:00.000Z");
  assert.equal(authorTimestamp(-42), "1969-12-31T23:59:18.000Z");
  assert.match(authorTimestamp(Number.MAX_SAFE_INTEGER), /Unix seconds/);
});

test("top-level content omits the entire breadcrumb row", () => {
  const output = html(
    createElement(Content, {
      repositoryName: "actual-repository",
      base,
      revision: sha,
      path: [],
      retry: base,
      content: { kind: "directory", entries: [], readme: { kind: "absent" } },
    }),
  );
  assert.doesNotMatch(output, /file-breadcrumb|>Root</);
  assert.match(output, /^<div class="file-panel">/);
});
test("nested breadcrumbs use the actual repository name and preserve revision and parent links", () => {
  const output = html(
    createElement(Content, {
      repositoryName: "actual-repository",
      base,
      revision: sha,
      path: ["docs", "nested"],
      retry: base,
      content: { kind: "directory", entries: [], readme: { kind: "absent" } },
    }),
  );
  assert.ok(output.includes(`href="${base}?rev=${sha}">actual-repository</a>`));
  assert.ok(output.includes(`href="${base}/tree/docs?rev=${sha}">docs</a>`));
  assert.ok(output.includes(`href="${base}/tree/docs?rev=${sha}">..</a>`));
  assert.doesNotMatch(output, />Root</);
});

test("on-demand branch selection preserves history/path and validates its destination", () => {
  const url = browserUrl(base, "branches", ["src", "file.ts"], sha, { branchView: "commits" });
  assert.equal(url, `${base}/branches?rev=${sha}&branchView=commits&path=src&path=file.ts`);
  const parsed = parseView(["branches"], {
    rev: sha,
    branchView: "commits",
    path: ["src", "file.ts"],
  });
  assert.equal(parsed.branchView, "commits");
  const output = html(
    createElement(Branches, {
      base,
      section: "commits",
      path: parsed.path,
      branches: [{ name: "feature/new", hash: sha }],
    }),
  );
  assert.match(output, /commits\?ref=feature%2Fnew&amp;path=src&amp;path=file.ts/);
  for (const query of [
    { branchView: "https://outside.invalid" },
    { branchView: ["commits", "commits"] },
  ])
    assert.throws(() => parseView(["branches"], query));
  assert.throws(() => parseView([], { branchView: "commits" }));
});
