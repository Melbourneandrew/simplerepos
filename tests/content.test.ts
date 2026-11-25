import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import {
  ContentError,
  type ContentRepo,
  type HistoryRepo,
  type ReadCall,
  readCommitDetails,
  readContent,
  readHistory,
  readRaw,
} from "../src/modules/repositories/server/content";

const sha = (n: number) => n.toString(16).padStart(40, "0");
const pinned = sha(1);
const root = sha(2);
const file = sha(3);
const commit = (hash = pinned, parents: string[] = []): ArtifactsCommitMetadata => ({
  hash,
  treeHash: root,
  message: "commit message",
  author: { name: "A", email: "a@example.com" },
  committer: { name: "C", email: "c@example.com" },
  parents,
  authoredAt: 1,
  committedAt: 2,
});
const entry = (
  name: string,
  type: ArtifactsTreeEntryType = "blob",
  hash = file,
): ArtifactsTreeEntry => ({
  name,
  type,
  hash,
  mode: { tree: "40000", blob: "100644", exec: "100755", symlink: "120000", gitlink: "160000" }[
    type
  ],
});
const call: ReadCall = (operation) =>
  Effect.tryPromise({
    try: operation,
    catch: () => new ContentError({ reason: "unavailable" }),
  });
function fake(overrides: Partial<ContentRepo & HistoryRepo> = {}) {
  const calls: Array<[string, unknown]> = [];
  const implementations: ContentRepo & HistoryRepo = {
    readCommit: async () => commit(),
    readTree: async () => [entry("file.txt")],
    readBlob: async () => new Blob(["hello"]),
    log: async () => [commit()],
    ...overrides,
  };
  const repo: ContentRepo & HistoryRepo = {
    readCommit: (hash) => {
      calls.push(["commit", hash]);
      return implementations.readCommit(hash);
    },
    readTree: (hash) => {
      calls.push(["tree", hash]);
      return implementations.readTree(hash);
    },
    readBlob: (hash) => {
      calls.push(["blob", hash]);
      return implementations.readBlob(hash);
    },
    log: (opts) => {
      calls.push(["log", opts]);
      return implementations.log(opts);
    },
  };
  return { repo, calls };
}
async function fails<A>(effect: Effect.Effect<A, ContentError>, reason: ContentError["reason"]) {
  const error = await Effect.runPromise(Effect.flip(effect));
  assert.ok(error instanceof ContentError);
  assert.equal(error.reason, reason);
  return error;
}
const malformedCommit = (value: unknown) => value as ArtifactsCommitMetadata;
const malformedEntries = (value: unknown) => value as ArtifactsTreeEntry[];

test("exact immutable traversal passes every provider operation through ReadCall", async () => {
  const nested = sha(4);
  const { repo, calls } = fake({
    readTree: async (hash) =>
      hash === root ? [entry("src", "tree", nested)] : [entry("a%2Fb.txt", "exec")],
  });
  let wrapped = 0;
  const instrumented: ReadCall = (operation) => {
    wrapped++;
    return call(operation);
  };
  const result = await Effect.runPromise(
    readContent(repo, instrumented, pinned, ["src", "a%2Fb.txt"]),
  );
  assert.deepEqual(result.content, {
    kind: "file",
    name: "a%2Fb.txt",
    hash: file,
    executable: true,
    text: "hello",
  });
  assert.equal(result.commit.hash, pinned);
  assert.deepEqual(calls, [
    ["commit", pinned],
    ["tree", root],
    ["tree", nested],
    ["blob", file],
  ]);
  assert.equal(wrapped, calls.length);
});

test("already-decoded percent names are not decoded or normalized again", async () => {
  for (const name of ["%", "%00", "%2F", "%2e%2e", "日本語", "cafe\u0301", "README%2emd"]) {
    const { repo } = fake({ readTree: async () => [entry(name)] });
    const result = await Effect.runPromise(readRaw(repo, call, pinned, [name]));
    assert.equal(result.name, name);
  }
});

test("invalid paths and mutable refs fail before provider access", async () => {
  for (const path of [[""], ["."], [".."], ["a/b"], ["a\\b"], ["a\0b"]]) {
    const { repo, calls } = fake();
    await fails(readContent(repo, call, pinned, path), "unsupported");
    assert.deepEqual(calls, []);
  }
  for (const hash of ["main", "HEAD", "A".repeat(40), "a".repeat(39), `${pinned}\n`]) {
    const { repo, calls } = fake();
    await fails(readContent(repo, call, hash, []), "unsupported");
    assert.deepEqual(calls, []);
  }
});

test("path depth and UTF-8 byte limits include separators without oversized encoding", async () => {
  for (const [path, resource] of [
    [Array(33).fill("a"), "path_segments"],
    [["a".repeat(2049)], "path_bytes"],
    [["界".repeat(683)], "path_bytes"],
    [["a".repeat(1024), "b".repeat(1024)], "path_bytes"],
  ] as const) {
    const { repo, calls } = fake();
    const error = await fails(readContent(repo, call, pinned, path), "oversized");
    assert.equal(error.limit?.resource, resource);
    assert.deepEqual(calls, []);
  }
  const name = "a".repeat(2048);
  await Effect.runPromise(
    readRaw(fake({ readTree: async () => [entry(name)] }).repo, call, pinned, [name]),
  );
  const deep = fake({ readTree: async () => [entry("d", "tree", root), entry("file")] });
  await Effect.runPromise(readRaw(deep.repo, call, pinned, [...Array(31).fill("d"), "file"]));
});

test("missing commit/path/object and provider failure remain distinct", async () => {
  await fails(
    readContent(fake({ readCommit: async () => null }).repo, call, pinned, []),
    "missing_commit",
  );
  await fails(readContent(fake().repo, call, pinned, ["absent"]), "missing_path");
  await fails(
    readContent(fake({ readTree: async () => null }).repo, call, pinned, []),
    "missing_path",
  );
  await fails(
    readRaw(fake({ readBlob: async () => null }).repo, call, pinned, ["file.txt"]),
    "missing_path",
  );
  for (const overrides of [
    {
      readCommit: async () => {
        throw new Error("provider");
      },
    },
    {
      readTree: async () => {
        throw new Error("provider");
      },
    },
    {
      readBlob: async () => {
        throw new Error("provider");
      },
    },
  ])
    await fails(readContent(fake(overrides).repo, call, pinned, ["file.txt"]), "unavailable");
});

test("injected timeout/budget/oversized classification is retained without invoking provider", async () => {
  for (const reason of ["timeout", "budget", "oversized"] as const) {
    const { repo, calls } = fake();
    const stopped: ReadCall = () => Effect.fail(new ContentError({ reason }));
    await fails(readContent(repo, stopped, pinned, []), reason);
    assert.deepEqual(calls, []);
  }
});

test("commit metadata verifies exact pinned identity, fields and every parent ID", async () => {
  for (const input of [
    { ...commit(), hash: sha(9) },
    { ...commit(), treeHash: "main" },
    { ...commit(), treeHash: `${root}\n` },
    { ...commit(), parents: [pinned, "invalid"] },
    { ...commit(), parents: ["A".repeat(40)] },
    { ...commit(), committedAt: Infinity },
    { ...commit(), authoredAt: 1.1 },
    { ...commit(), author: { name: "A" } },
    { ...commit(), extra: "untrusted" },
    null,
    "commit",
  ]) {
    const { repo, calls } = fake({ readCommit: async () => malformedCommit(input) });
    await fails(
      readContent(repo, call, pinned, []),
      input === null ? "missing_commit" : "unsupported",
    );
    assert.equal(calls.length, 1);
  }
});

test("commit metadata budget counts exact UTF-8 JSON bytes, escapes and all parents", async () => {
  const base = commit();
  const overhead = Buffer.byteLength(JSON.stringify({ ...base, message: "" }));
  for (const fill of ["a", "界", "\0", "\ud800", "🚀", "\n", '"', "\\"]) {
    const cost = Buffer.byteLength(JSON.stringify(fill)) - 2;
    const count = Math.floor((256 * 1024 - overhead) / cost);
    await Effect.runPromise(
      readContent(
        fake({ readCommit: async () => ({ ...base, message: fill.repeat(count) }) }).repo,
        call,
        pinned,
        [],
      ),
    );
    await fails(
      readContent(
        fake({ readCommit: async () => ({ ...base, message: fill.repeat(count + 1) }) }).repo,
        call,
        pinned,
        [],
      ),
      "oversized",
    );
  }
  for (const input of [
    { ...base, message: "a".repeat(256 * 1024 + 1) },
    { ...base, author: { ...base.author, name: "a".repeat(256 * 1024 + 1) } },
    { ...base, parents: Array(6100).fill(pinned) },
    { ...base, message: "a".repeat(130000), committer: { name: "b".repeat(140000), email: "" } },
  ])
    await fails(
      readContent(fake({ readCommit: async () => input }).repo, call, pinned, []),
      "oversized",
    );
});

test("directory entries are complete, bounded and all validated even off the requested path", async () => {
  const entries = Array.from({ length: 1000 }, (_, n) => entry(`f${n}`));
  const result = await Effect.runPromise(
    readContent(fake({ readTree: async () => entries }).repo, call, pinned, []),
  );
  assert.equal(result.content.kind, "directory");
  if (result.content.kind === "directory") assert.equal(result.content.entries.length, 1000);
  const { repo, calls } = fake({ readTree: async () => [...entries, entry("extra")] });
  await fails(readContent(repo, call, pinned, ["f0"]), "oversized");
  assert.equal(calls.length, 2);
  for (const bad of [
    entry("."),
    entry("a/b"),
    entry("a\0b"),
    { ...entry("x"), hash: "A".repeat(40) },
    { ...entry("x"), type: "file" },
    { ...entry("x"), mode: "100755" },
    { ...entry("x", "tree"), mode: "040000" },
    { ...entry("x"), extra: "field" },
  ])
    await fails(
      readRaw(
        fake({ readTree: async () => malformedEntries([entry("file.txt"), bad]) }).repo,
        call,
        pinned,
        ["file.txt"],
      ),
      "unsupported",
    );
  await fails(
    readContent(
      fake({ readTree: async () => [entry("duplicate"), entry("duplicate")] }).repo,
      call,
      pinned,
      [],
    ),
    "unsupported",
  );
  await fails(
    readContent(fake({ readTree: async () => malformedEntries("tree") }).repo, call, pinned, []),
    "unsupported",
  );
  for (const name of ["a".repeat(2049), "界".repeat(683)])
    await fails(
      readContent(fake({ readTree: async () => [entry(name)] }).repo, call, pinned, []),
      "oversized",
    );
});

test("inline strict UTF-8 rejects invalid sequences and NUL, while raw preserves binary bytes", async () => {
  for (const bytes of [
    new Uint8Array([0xff]),
    new Uint8Array([0xc0, 0xaf]),
    new Uint8Array([0xe2, 0x82]),
    new Uint8Array([65, 0, 66]),
  ]) {
    const { repo } = fake({ readBlob: async () => new Blob([bytes]) });
    await fails(readContent(repo, call, pinned, ["file.txt"]), "unsupported");
    const raw = await Effect.runPromise(readRaw(repo, call, pinned, ["file.txt"]));
    assert.deepEqual(new Uint8Array(await raw.blob.arrayBuffer()), bytes);
  }
  for (const text of ["", "日本語\n🚀", "<script>not rendered</script>"]) {
    const result = await Effect.runPromise(
      readContent(fake({ readBlob: async () => new Blob([text]) }).repo, call, pinned, [
        "file.txt",
      ]),
    );
    assert.equal(result.content.kind, "file");
    if (result.content.kind === "file") assert.equal(result.content.text, text);
  }
});

test("blob limits are checked before arrayBuffer; raw never reads or returns partial bytes", async () => {
  class TrackedBlob extends Blob {
    decoded = 0;
    override arrayBuffer() {
      this.decoded++;
      return super.arrayBuffer();
    }
  }
  const tooBigInline = new TrackedBlob(["x".repeat(512 * 1024 + 1)]);
  await fails(
    readContent(fake({ readBlob: async () => tooBigInline }).repo, call, pinned, ["file.txt"]),
    "oversized",
  );
  assert.equal(tooBigInline.decoded, 0);
  const tooBigRaw = new TrackedBlob([new Uint8Array(10 * 1024 * 1024 + 1)]);
  await fails(
    readRaw(fake({ readBlob: async () => tooBigRaw }).repo, call, pinned, ["file.txt"]),
    "oversized",
  );
  assert.equal(tooBigRaw.decoded, 0);
  const raw = new TrackedBlob([new Uint8Array(10 * 1024 * 1024)]);
  const result = await Effect.runPromise(
    readRaw(fake({ readBlob: async () => raw }).repo, call, pinned, ["file.txt"]),
  );
  assert.equal(result.blob, raw);
  assert.equal(raw.decoded, 0);
  const inline = new TrackedBlob(["x".repeat(512 * 1024)]);
  await Effect.runPromise(
    readContent(fake({ readBlob: async () => inline }).repo, call, pinned, ["file.txt"]),
  );
  assert.equal(inline.decoded, 1);
});

test("blob decoding rejection or malformed provider value fails explicitly", async () => {
  class BrokenBlob extends Blob {
    override arrayBuffer(): Promise<ArrayBuffer> {
      return Promise.reject(new Error("decode failed"));
    }
  }
  class InconsistentBlob extends Blob {
    override arrayBuffer(): Promise<ArrayBuffer> {
      return Promise.resolve(new ArrayBuffer(0));
    }
  }
  await fails(
    readContent(fake({ readBlob: async () => new BrokenBlob(["x"]) }).repo, call, pinned, [
      "file.txt",
    ]),
    "unavailable",
  );
  await fails(
    readContent(fake({ readBlob: async () => new InconsistentBlob(["x"]) }).repo, call, pinned, [
      "file.txt",
    ]),
    "unsupported",
  );
  await fails(
    readRaw(fake({ readBlob: async () => "blob" as unknown as Blob }).repo, call, pinned, [
      "file.txt",
    ]),
    "unsupported",
  );
});

test("symlink shows bounded link text; gitlink shows pinned hash; neither follows targets", async () => {
  const { repo, calls } = fake({
    readTree: async () => [entry("link", "symlink"), entry("module", "gitlink", sha(8))],
    readBlob: async () => new Blob(["../outside"]),
  });
  assert.deepEqual((await Effect.runPromise(readContent(repo, call, pinned, ["link"]))).content, {
    kind: "symlink",
    name: "link",
    hash: file,
    target: "../outside",
  });
  assert.deepEqual(calls, [
    ["commit", pinned],
    ["tree", root],
    ["blob", file],
  ]);
  calls.length = 0;
  assert.deepEqual((await Effect.runPromise(readContent(repo, call, pinned, ["module"]))).content, {
    kind: "submodule",
    name: "module",
    hash: sha(8),
  });
  assert.deepEqual(calls, [
    ["commit", pinned],
    ["tree", root],
  ]);
  for (const path of [
    ["link", "target"],
    ["module", "target"],
    ["file.txt", "target"],
  ]) {
    const fixture =
      path[0] === "file.txt"
        ? fake()
        : fake({ readTree: async () => [entry("link", "symlink"), entry("module", "gitlink")] });
    await fails(readContent(fixture.repo, call, pinned, path), "unsupported");
    assert.equal(fixture.calls.length, 2);
  }
  for (const name of ["link", "module"]) {
    calls.length = 0;
    await fails(readRaw(repo, call, pinned, [name]), "unsupported");
    assert.equal(calls.length, 2);
  }
  await fails(readRaw(repo, call, pinned, []), "unsupported");
  await fails(
    readContent(
      fake({
        readTree: async () => [entry("link", "symlink")],
        readBlob: async () => new Blob(["x".repeat(512 * 1024 + 1)]),
      }).repo,
      call,
      pinned,
      ["link"],
    ),
    "oversized",
  );
});

test("root README selection uses case-insensitive priority then deterministic ASCII name order", async () => {
  const entries = [
    entry("README"),
    entry("README.markdown", "blob", sha(4)),
    entry("readme.md", "blob", sha(5)),
    entry("README.md", "exec", sha(6)),
  ];
  const { repo, calls } = fake({ readTree: async () => entries });
  const result = await Effect.runPromise(readContent(repo, call, pinned, []));
  assert.equal(result.content.kind, "directory");
  if (result.content.kind === "directory") {
    assert.deepEqual(result.content.entries, entries);
    assert.deepEqual(result.content.readme, {
      kind: "ready",
      name: "README.md",
      text: "hello",
      markdown: true,
    });
  }
  assert.deepEqual(calls, [
    ["commit", pinned],
    ["tree", root],
    ["blob", sha(6)],
  ]);
  for (const [name, markdown] of [
    ["README", false],
    ["ReadMe.MarkDown", true],
  ] as const) {
    const result = await Effect.runPromise(
      readContent(fake({ readTree: async () => [entry(name)] }).repo, call, pinned, []),
    );
    if (result.content.kind === "directory")
      assert.deepEqual(result.content.readme, { kind: "ready", name, markdown, text: "hello" });
  }
});

test("README failure is explicit and preserves listing; no fallback or symlink target fetch", async () => {
  for (const [blob, reason] of [
    [null, "missing_path"],
    [new Blob([new Uint8Array([255])]), "unsupported"],
    [new Blob(["a\0b"]), "unsupported"],
    [new Blob(["x".repeat(512 * 1024 + 1)]), "oversized"],
  ] as const) {
    const entries = [entry("README.md"), entry("README", "blob", sha(8))];
    const { repo, calls } = fake({ readTree: async () => entries, readBlob: async () => blob });
    const result = await Effect.runPromise(readContent(repo, call, pinned, []));
    assert.equal(result.content.kind, "directory");
    if (result.content.kind === "directory") {
      assert.deepEqual(result.content.entries, entries);
      assert.equal(result.content.readme.kind, "failed");
      if (result.content.readme.kind === "failed")
        assert.equal(result.content.readme.error.reason, reason);
    }
    assert.equal(calls.filter(([kind]) => kind === "blob").length, 1);
  }
  for (const type of ["symlink", "gitlink", "tree"] as const) {
    const { repo, calls } = fake({
      readTree: async () => [entry("README.md", type), entry("README")],
    });
    const result = await Effect.runPromise(readContent(repo, call, pinned, []));
    if (result.content.kind === "directory" && result.content.readme.kind === "failed")
      assert.equal(result.content.readme.error.reason, "unsupported");
    else assert.fail("expected explicit failed README");
    assert.equal(calls.length, 2);
  }
});

test("README provider failure/deadline/budget outcomes retain directory listing", async () => {
  for (const reason of ["unavailable", "timeout", "budget"] as const) {
    let count = 0;
    const limited: ReadCall = (operation) =>
      ++count === 3 ? Effect.fail(new ContentError({ reason })) : call(operation);
    const result = await Effect.runPromise(
      readContent(fake({ readTree: async () => [entry("README.md")] }).repo, limited, pinned, []),
    );
    if (result.content.kind === "directory" && result.content.readme.kind === "failed")
      assert.equal(result.content.readme.error.reason, reason);
    else assert.fail("expected explicit failed README");
  }
});

test("absent/root-only README does not read any blob", async () => {
  const { repo, calls } = fake({
    readTree: async (hash) =>
      hash === root ? [entry("nested", "tree", sha(4))] : [entry("README.md")],
  });
  for (const path of [[], ["nested"]]) {
    const result = await Effect.runPromise(readContent(repo, call, pinned, path));
    if (result.content.kind === "directory")
      assert.deepEqual(result.content.readme, { kind: "absent" });
  }
  assert.equal(calls.filter(([kind]) => kind === "blob").length, 0);
});

function chain(length: number): ArtifactsCommitMetadata[] {
  return Array.from({ length }, (_, index) =>
    commit(sha(index + 1), index < length - 1 ? [sha(index + 2), sha(1000 + index)] : []),
  );
}

test("first-parent history pins commit, preserves provider order/all parents and uses 50+lookahead", async () => {
  const history = chain(51);
  const { repo, calls } = fake({ readCommit: async () => history[0], log: async () => history });
  let wrapped = 0;
  const instrumented: ReadCall = (operation) => {
    wrapped++;
    return call(operation);
  };
  const result = await Effect.runPromise(readHistory(repo, instrumented, pinned, 0));
  assert.deepEqual(result, { commits: history.slice(0, 50), hasMore: true });
  assert.deepEqual(result.commits[0].parents, [sha(2), sha(1000)]);
  assert.deepEqual(calls, [
    ["commit", pinned],
    ["log", { ref: pinned, limit: 51, offset: 0 }],
  ]);
  assert.equal(wrapped, 2);
  const fullHistory = chain(55);
  const later = fullHistory.slice(50);
  const next = await Effect.runPromise(
    readHistory(
      fake({ readCommit: async () => fullHistory[0], log: async () => later }).repo,
      call,
      pinned,
      50,
    ),
  );
  assert.deepEqual(next, { commits: later, hasMore: false });
  assert.deepEqual(
    await Effect.runPromise(readHistory(fake({ log: async () => [] }).repo, call, pinned, 100)),
    { commits: [], hasMore: false },
  );
  const fifty = chain(50);
  assert.deepEqual(
    await Effect.runPromise(
      readHistory(
        fake({ readCommit: async () => fifty[0], log: async () => fifty }).repo,
        call,
        pinned,
        0,
      ),
    ),
    { commits: fifty, hasMore: false },
  );
});

test("history validates offsets before provider calls and distinguishes missing commit from failed log", async () => {
  for (const offset of [-1, 1.1, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    const { repo, calls } = fake();
    await fails(readHistory(repo, call, pinned, offset), "unsupported");
    assert.deepEqual(calls, []);
  }
  const { repo, calls } = fake({ readCommit: async () => null });
  await fails(readHistory(repo, call, pinned, 0), "missing_commit");
  assert.equal(calls.length, 1);
  await fails(
    readHistory(
      fake({
        log: async () => {
          throw new Error("provider");
        },
      }).repo,
      call,
      pinned,
      0,
    ),
    "unavailable",
  );
  await Effect.runPromise(
    readHistory(fake({ log: async () => [] }).repo, call, pinned, Number.MAX_SAFE_INTEGER),
  );
});

test("history rejects broken order, root truncation, invalid parents, cycles and malformed lookahead", async () => {
  const history = chain(51);
  for (const items of [
    [],
    [commit(sha(9))],
    [commit(pinned, [sha(2)])],
    [commit(pinned, [sha(2)]), commit(sha(3))],
    [commit(pinned, [pinned]), commit()],
    [commit(pinned, [sha(2), "bad"]), commit(sha(2))],
    [...history.slice(0, 50), { ...history[50], parents: ["invalid"] }],
    [...history.slice(0, 50), { ...history[50], hash: sha(900) }],
  ])
    await fails(
      readHistory(
        fake({
          readCommit: async () => (items[0]?.hash === pinned ? items[0] : commit()),
          log: async () => items,
        }).repo,
        call,
        pinned,
        0,
      ),
      "unsupported",
    );
  await fails(readHistory(fake({ log: async () => chain(52) }).repo, call, pinned, 0), "oversized");
  await fails(
    readHistory(
      fake({ log: async () => malformedEntries("log") as unknown as ArtifactsCommitMetadata[] })
        .repo,
      call,
      pinned,
      0,
    ),
    "unsupported",
  );
  await fails(
    readHistory(
      fake({ log: async () => [{ ...commit(), message: "a".repeat(256 * 1024 + 1) }] }).repo,
      call,
      pinned,
      0,
    ),
    "oversized",
  );
});

test("history rejects lookahead closing edges and self-parent even with 51 unique commits", async () => {
  for (const offset of [0, 50]) {
    const fullHistory = chain(51 + offset);
    const page = fullHistory.slice(offset);
    for (const closingHash of [page[0].hash, page[24].hash, page[50].hash]) {
      const history = [...page.slice(0, 50), { ...page[50], parents: [closingHash] }];
      const { repo, calls } = fake({
        readCommit: async () => fullHistory[0],
        log: async () => history,
      });
      await fails(readHistory(repo, call, pinned, offset), "unsupported");
      assert.equal(calls.length, 2);
    }
  }
  // An unseen continuation is valid; a lookahead need not itself be a root.
  const history = chain(51);
  history[50] = { ...history[50], parents: [sha(52), sha(2000)] };
  assert.deepEqual(
    await Effect.runPromise(
      readHistory(
        fake({ readCommit: async () => history[0], log: async () => history }).repo,
        call,
        pinned,
        0,
      ),
    ),
    { commits: history.slice(0, 50), hasMore: true },
  );
});

test("history rejects a falsely reported pinned root even though its hash matches", async () => {
  const pinnedCommit = commit(pinned, [sha(2)]);
  const { repo, calls } = fake({
    readCommit: async () => pinnedCommit,
    log: async () => [commit()],
  });
  await fails(readHistory(repo, call, pinned, 0), "unsupported");
  assert.equal(calls.length, 2);
});

test("history requires every pinned metadata field and ordered parent to agree", async () => {
  const history = chain(2);
  const original = { ...history[0], parents: [...history[0].parents, sha(1001)] };
  history[0] = original;
  for (const changed of [
    { ...original, treeHash: sha(99) },
    { ...original, message: "different full message" },
    { ...original, author: { ...original.author, name: "other author" } },
    { ...original, author: { ...original.author, email: "other@example.com" } },
    { ...original, committer: { ...original.committer, name: "other committer" } },
    { ...original, committer: { ...original.committer, email: "other@example.com" } },
    { ...original, authoredAt: original.authoredAt + 1 },
    { ...original, committedAt: original.committedAt + 1 },
    { ...original, parents: [original.parents[0]] },
    { ...original, parents: [original.parents[0], sha(999)] },
    { ...original, parents: [...original.parents, sha(999)] },
    { ...original, parents: [...original.parents].reverse() },
    { ...original, parents: [original.parents[0], original.parents[2], original.parents[1]] },
  ]) {
    const { repo, calls } = fake({
      readCommit: async () => original,
      log: async () => [changed, history[1]],
    });
    await fails(readHistory(repo, call, pinned, 0), "unsupported");
    assert.equal(calls.length, 2);
  }
  // Equality is semantic, not provider object identity or property insertion order.
  const equivalent = {
    ...original,
    author: { email: original.author.email, name: original.author.name },
    committer: { ...original.committer },
    parents: [...original.parents],
  };
  assert.deepEqual(
    await Effect.runPromise(
      readHistory(
        fake({ readCommit: async () => original, log: async () => [equivalent, history[1]] }).repo,
        call,
        pinned,
        0,
      ),
    ),
    { commits: history, hasMore: false },
  );
});

test("commit details exports full metadata/all parents with exactly one wrapped provider call", async () => {
  const expected = {
    ...commit(pinned, [sha(10), sha(11), sha(12)]),
    message: "Full subject\n\nFull body\nsecond paragraph\n",
    authoredAt: -42,
    committedAt: 123,
  };
  const { repo, calls } = fake({ readCommit: async () => expected });
  let wrapped = 0;
  const instrumented: ReadCall = (operation) => {
    wrapped++;
    return call(operation);
  };
  // A readCommit-only capability suffices; trees, blobs and logs are not required.
  const detailsRepo: Pick<ArtifactsRepo, "readCommit"> = { readCommit: repo.readCommit };
  assert.deepEqual(
    await Effect.runPromise(readCommitDetails(detailsRepo, instrumented, pinned)),
    expected,
  );
  assert.deepEqual(calls, [["commit", pinned]]);
  assert.equal(wrapped, 1);
});

test("commit details retains missing/errors and enforces identity/schema/metadata limits", async () => {
  await fails(
    readCommitDetails(fake({ readCommit: async () => null }).repo, call, pinned),
    "missing_commit",
  );
  await fails(
    readCommitDetails(
      fake({
        readCommit: async () => {
          throw new Error("provider");
        },
      }).repo,
      call,
      pinned,
    ),
    "unavailable",
  );
  for (const reason of ["timeout", "budget", "oversized"] as const) {
    const { repo, calls } = fake();
    const stopped: ReadCall = () => Effect.fail(new ContentError({ reason }));
    await fails(readCommitDetails(repo, stopped, pinned), reason);
    assert.deepEqual(calls, []);
  }
  for (const value of [
    commit(sha(99)),
    { ...commit(), parents: ["invalid"] },
    { ...commit(), author: { name: "A" } },
  ])
    await fails(
      readCommitDetails(
        fake({ readCommit: async () => malformedCommit(value) }).repo,
        call,
        pinned,
      ),
      "unsupported",
    );
  await fails(
    readCommitDetails(
      fake({ readCommit: async () => ({ ...commit(), message: "a".repeat(256 * 1024 + 1) }) }).repo,
      call,
      pinned,
    ),
    "oversized",
  );
  const { repo, calls } = fake();
  await fails(readCommitDetails(repo, call, "main"), "unsupported");
  assert.deepEqual(calls, []);
});

test("oversized returned blobs are rejected before application byte copies or streams", async () => {
  // No large allocation: the provider boundary has already returned a Blob.
  // A synthetic size probes only what the application does AFTER that return.
  class OversizedBlob extends Blob {
    override get size() {
      return 32 * 1024 * 1024;
    }
    override arrayBuffer(): Promise<ArrayBuffer> {
      assert.fail("must not copy rejected blob bytes");
    }
    override text(): Promise<string> {
      assert.fail("must not decode rejected blob bytes");
    }
    override stream(): ReadableStream<Uint8Array<ArrayBuffer>> {
      assert.fail("must not stream rejected blob bytes");
    }
  }
  for (const read of [readContent, readRaw]) {
    const { repo, calls } = fake({ readBlob: async () => new OversizedBlob() });
    await fails<unknown>(read(repo, call, pinned, ["file.txt"]), "oversized");
    assert.deepEqual(
      calls.map(([kind]) => kind),
      ["commit", "tree", "blob"],
    );
  }
});

test("oversized returned arrays are rejected before entry access or schema copies", async () => {
  // Sparse arrays and throwing getters model an already-returned count without
  // allocating a provider-limit tree or triggering resource exhaustion.
  const trap = <A>(length: number): A[] => {
    const values = new Array<A>(length);
    Object.defineProperty(values, "0", {
      get: () => assert.fail("must not inspect rejected array"),
    });
    return values;
  };
  const tree = fake({ readTree: async () => trap<ArtifactsTreeEntry>(1001) });
  await fails(readContent(tree.repo, call, pinned, []), "oversized");
  assert.deepEqual(
    tree.calls.map(([kind]) => kind),
    ["commit", "tree"],
  );
  const history = fake({ log: async () => trap<ArtifactsCommitMetadata>(52) });
  await fails(readHistory(history.repo, call, pinned, 0), "oversized");
  assert.deepEqual(
    history.calls.map(([kind]) => kind),
    ["commit", "log"],
  );
  const metadata = fake({ readCommit: async () => ({ ...commit(), parents: trap<string>(6100) }) });
  await fails(readCommitDetails(metadata.repo, call, pinned), "oversized");
  assert.deepEqual(
    metadata.calls.map(([kind]) => kind),
    ["commit"],
  );
});
