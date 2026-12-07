import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { makeRepositoryMetadata } from "../../src/modules/database/repository-metadata";
import { historyCursor } from "../../src/modules/repositories/domain/cursors";
import { ArtifactBudget } from "../../src/modules/repositories/server/artifacts";
import { PublicObjectCache } from "../../src/modules/repositories/server/object-cache";
import { makeRepositoryReads, SnapshotError } from "../../src/modules/repositories/server/reads";
import { localD1 } from "./local-d1";

const run = Effect.runPromise;
const reason = <A, E extends { reason: string }>(effect: Effect.Effect<A, E>) =>
  run(effect.pipe(Effect.match({ onSuccess: () => "ok", onFailure: (e) => e.reason })));
const a = "a".repeat(40),
  b = "b".repeat(40),
  tree = "c".repeat(40),
  blob = "d".repeat(40);
const configuration = { accountId: "a".repeat(32), namespace: "simplerepos" };
const pkt = (line: string) =>
  (new TextEncoder().encode(line).length + 4).toString(16).padStart(4, "0") + line;
async function fixture(cache: PublicObjectCache | false = false) {
  const f = await localD1();
  await f.migrate();
  await f.db
    .prepare(
      "INSERT INTO users(id,access_issuer,access_sub,username,email) VALUES('alice','https://issuer.invalid','alice','alice','alice@example.invalid')",
    )
    .run();
  for (const [name, visibility, status] of [
    ["public", "public", "ready"],
    ["private", "private", "ready"],
    ["pending", "public", "creating"],
  ])
    await f.db
      .prepare(
        "INSERT INTO repos(id,owner_id,name,artifact_name,request_key,visibility,status,default_branch) VALUES(?,'alice',?,?,?,?,?,'main')",
      )
      .bind(name, name, `opaque-${name}`, `request-${name}`, visibility, status)
      .run();
  const metadata = makeRepositoryMetadata(f.db),
    calls: string[] = [];
  const commit: ArtifactsCommitMetadata = {
    hash: a,
    treeHash: tree,
    message: "Full message\n\nDetails",
    parents: [],
    author: { name: "Author", email: "author@example.invalid" },
    committer: { name: "Committer", email: "committer@example.invalid" },
    authoredAt: 1,
    committedAt: 2,
  };
  let refs = [{ name: "main", hash: a }];
  let tags: { name: string; hash: string }[] = [];
  let advertisementFailure: (() => Promise<Response>) | undefined;
  let infoOverride: Partial<ArtifactsRepoInfo> = {};
  let missingProvider = false;
  let milliseconds = 15000;
  let limit = 64;
  const repo = {
    info: async () => {
      throw new Error("get assigns info");
    },
    createToken: async (scope: string, ttl: number) => {
      calls.push(`token:${scope}:${ttl}`);
      const seconds = Math.floor(Date.now() / 1000) + 60;
      return {
        id: "read-token",
        scope,
        plaintext: `secret?expires=${seconds}`,
        expiresAt: new Date(seconds * 1000).toISOString(),
      };
    },
    revokeToken: async () => {
      calls.push("revoke");
      return true;
    },
    readCommit: async (hash: string) => {
      calls.push(`commit:${hash}`);
      return hash === a ? commit : hash === b ? { ...commit, hash: b } : null;
    },
    readTree: async (hash: string) => {
      calls.push(`tree:${hash}`);
      return [
        { name: "README.md", type: "blob", mode: "100644", hash: blob },
        { name: "literal%2f", type: "blob", mode: "100644", hash: blob },
      ];
    },
    readBlob: async (hash: string) => {
      calls.push(`blob:${hash}`);
      return new Blob(["contents"]);
    },
    log: async (options?: { ref?: string; limit?: number }) => {
      calls.push(`log:${options?.ref}:${options?.limit}`);
      // Confirmed remote behavior: short branches and full hashes work; full refs
      // and HEAD do not. Tag-first is an adversarial ambiguity, not a claimed
      // provider precedence guarantee; production must never depend on it.
      const ref = options?.ref;
      const hash =
        !ref || ref === "HEAD" || ref.startsWith("refs/")
          ? undefined
          : /^[a-f0-9]{40}$/.test(ref)
            ? ref
            : (tags.find((tag) => tag.name === ref)?.hash ??
              refs.find((branch) => branch.name === ref)?.hash);
      return hash === a ? [commit] : hash === b ? [{ ...commit, hash: b }] : [];
    },
    [Symbol.dispose]: () => {
      calls.push("dispose");
    },
  } as unknown as ArtifactsRepo;
  const artifacts = {
    get: async (name: string) => {
      calls.push(`get:${name}`);
      if (missingProvider) throw { code: "NOT_FOUND" };
      return {
        ...repo,
        info: async () => {
          calls.push(`info:${name}`);
          return {
            id: name,
            name,
            remote: `https://${configuration.accountId}.artifacts.cloudflare.net/git/simplerepos/${name}.git`,
            readOnly: false,
            ...infoOverride,
          } as ArtifactsRepoInfo;
        },
      };
    },
  };
  const fetcher: typeof fetch = async () => {
    calls.push("refs");
    if (advertisementFailure) return advertisementFailure();
    const all = [
      ...refs.map((ref) => ({ ...ref, name: `refs/heads/${ref.name}` })),
      ...tags.map((tag) => ({ ...tag, name: `refs/tags/${tag.name}` })),
    ];
    const advertisement = all.length
      ? `${all
          .map((ref, i) => pkt(`${ref.hash} ${ref.name}${i === 0 ? "\0multi_ack" : ""}\n`))
          .join("")}0000`
      : "0000";
    return new Response(advertisement, {
      headers: { "content-type": "application/x-git-upload-pack-advertisement" },
    });
  };
  const service = makeRepositoryReads(metadata, artifacts, configuration, {
    fetcher,
    cache,
    budget: () => new ArtifactBudget(milliseconds, limit),
  });
  return {
    ...f,
    metadata,
    calls,
    repo,
    artifacts,
    overrideInfo: (value: Partial<ArtifactsRepoInfo>) => {
      infoOverride = value;
    },
    missingProvider: (value: boolean) => {
      missingProvider = value;
    },
    commit,
    service,
    tags: (value: typeof tags) => {
      tags = value;
    },
    failAdvertisement: (value?: () => Promise<Response>) => {
      advertisementFailure = value;
    },
    refs: (value: typeof refs) => {
      refs = value;
    },
    budget: (ms: number, max = 64) => {
      milliseconds = ms;
      limit = max;
    },
  };
}
test("every read boundary denies unknown/private/pending before any Artifacts operation", async () => {
  const f = await fixture();
  try {
    for (const name of ["private", "unknown", "pending"]) {
      const request = { owner: "alice", name };
      const reads: Effect.Effect<unknown, { reason: string }>[] = [
        f.service.resolve(request),
        f.service.browse(request),
        f.service.branches(request),
        f.service.raw(request, a, ["README.md"]),
        f.service.commit(request, a),
        f.service.history(request, a),
      ];
      for (const read of reads) assert.equal(await reason(read), "not_found");
    }
    assert.deepEqual(f.calls, []);
    assert.equal(
      (await run(f.service.commit({ owner: "alice", name: "private", viewerId: "alice" }, a)))
        .result.hash,
      a,
    );
    assert.equal(
      await reason(f.service.commit({ owner: "alice", name: "private", viewerId: "bob" }, a)),
      "not_found",
    );
  } finally {
    await f.dispose();
  }
});
test("branch selection resolves once; all content/raw/commit reads stay pinned and public output omits mapping", async () => {
  const f = await fixture();
  try {
    const request = { owner: "alice", name: "public" };
    const result = await run(f.service.browse(request));
    assert.equal(result.kind, "content");
    if (result.kind !== "content") throw new Error("expected content");
    assert.equal(result.revision, a);
    assert.equal(f.calls.filter((c) => c === "refs").length, 1);
    assert.ok(f.calls.includes(`tree:${tree}`));
    assert.equal("artifactName" in result.repository, false);
    assert.equal("requestKey" in result.repository, false);
    f.refs([{ name: "main", hash: b }]);
    const raw = await run(f.service.raw(request, result.revision, ["literal%2f"]));
    assert.equal(await raw.result.blob.text(), "contents");
    assert.equal(raw.revision, a);
    const detail = await run(f.service.commit(request, result.revision));
    assert.equal(detail.result.hash, a);
    assert.equal(detail.result.message, "Full message\n\nDetails");
    assert.equal(f.calls.filter((c) => c === "refs").length, 1);
  } finally {
    await f.dispose();
  }
});
test("deleted default never falls back; empty and uncertain initialization remain distinct", async () => {
  const f = await fixture();
  try {
    const request = { owner: "alice", name: "public" };
    f.refs([{ name: "other", hash: b }]);
    assert.equal(await reason(f.service.browse(request)), "default_missing");
    const explicit = await run(f.service.browse(request, { kind: "branch", name: "other" }));
    assert.equal(explicit.kind, "content");
    await f.db.prepare("UPDATE repos SET default_branch=NULL WHERE id='public'").run();
    assert.equal(await reason(f.service.browse(request)), "initializing");
    f.refs([]);
    f.overrideInfo({ lastPushAt: null });
    assert.equal((await run(f.service.browse(request))).kind, "empty");
    await f.db
      .prepare(
        "INSERT INTO repository_initializations(repo_id,operation_id,candidates,status,started_at) VALUES('public','operation','[]','uncertain',0)",
      )
      .run();
    const before = f.calls.length;
    assert.equal(await reason(f.service.browse(request)), "initializing");
    assert.equal(await reason(f.service.raw(request, a, ["README.md"])), "initializing");
    assert.equal(f.calls.length, before);
  } finally {
    await f.dispose();
  }
});
test("missing paths and failed reads retain the selected immutable revision", async () => {
  const f = await fixture();
  try {
    const request = { owner: "alice", name: "public" };
    const error = await run(
      f.service.browse(request, { kind: "branch", name: "main" }, ["missing"]).pipe(Effect.flip),
    );
    assert.ok(error instanceof SnapshotError);
    assert.equal(error.reason, "missing_path");
    assert.equal(error.revision, a);
    f.repo.readBlob = async () => {
      throw { code: "MEMORY_LIMIT" };
    };
    assert.equal(await reason(f.service.raw(request, a, ["README.md"])), "oversized");
    assert.equal(await reason(f.service.commit(request, "e".repeat(40))), "missing_commit");
  } finally {
    await f.dispose();
  }
});
test("history cursors are reauthorized and cannot switch repository or commit", async () => {
  const f = await fixture();
  try {
    const request = { owner: "alice", name: "public" };
    assert.equal((await run(f.service.history(request, a))).result.commits.length, 1);
    assert.equal(
      await reason(f.service.history(request, a, historyCursor("private", a, 50))),
      "request",
    );
    assert.equal(
      await reason(f.service.history(request, a, historyCursor("public", b, 50))),
      "request",
    );
    assert.equal(
      await reason(
        f.service.history({ owner: "alice", name: "private" }, a, historyCursor("private", a, 50)),
      ),
      "not_found",
    );
  } finally {
    await f.dispose();
  }
});
test("optional README timeout preserves its available listing within the shared deadline", async () => {
  const f = await fixture();
  try {
    f.budget(200);
    f.repo.readBlob = () => new Promise(() => {});
    const result = await run(f.service.browse({ owner: "alice", name: "public" }));
    assert.equal(result.kind, "content");
    if (result.kind !== "content" || result.content.kind !== "directory")
      throw new Error("expected directory");
    assert.equal(result.content.entries.length, 2);
    assert.equal(result.content.readme.kind, "failed");
    if (result.content.readme.kind === "failed")
      assert.equal(result.content.readme.error.reason, "timeout");
    assert.equal(f.calls.at(-1), "dispose");
  } finally {
    await f.dispose();
  }
});
test("shared call budget and stalled primary metadata cannot become successful content", async () => {
  const f = await fixture();
  try {
    f.budget(1000, 2);
    assert.equal(await reason(f.service.browse({ owner: "alice", name: "public" })), "budget");
    f.budget(30);
    f.metadata.findAuthorized = () => Effect.never;
    const before = f.calls.length;
    assert.equal(await reason(f.service.commit({ owner: "alice", name: "public" }, a)), "timeout");
    assert.equal(f.calls.length, before);
  } finally {
    await f.dispose();
  }
});

test("lightweight resolution verifies branch/default commits without reading an oversized root or README", async () => {
  const f = await fixture();
  try {
    const request = { owner: "alice", name: "public" };
    f.repo.readTree = async (hash) => {
      f.calls.push(`tree:${hash}`);
      return Array.from({ length: 1001 }, (_, i) => ({
        name: `entry-${i}`,
        type: "blob",
        mode: "100644",
        hash: blob,
      }));
    };
    assert.equal(await reason(f.service.browse(request)), "oversized");
    const find = f.metadata.findAuthorized;
    let authorizations = 0;
    f.metadata.findAuthorized = (...args) => {
      authorizations++;
      return find(...args);
    };
    for (const selection of [{ kind: "default" }, { kind: "branch", name: "main" }] as const) {
      f.calls.length = 0;
      authorizations = 0;
      const snapshot = await run(f.service.resolve(request, selection));
      assert.equal(authorizations, 1);
      assert.equal(snapshot.kind, "resolved");
      if (snapshot.kind !== "resolved") throw new Error("expected snapshot");
      assert.equal(snapshot.revision, a);
      assert.equal(snapshot.selectedBranch, "main");
      assert.equal(snapshot.repository.name, "public");
      assert.equal("artifactName" in snapshot.repository, false);
      assert.equal(f.calls.filter((c) => c === "refs").length, 1);
      assert.ok(f.calls.includes(`commit:${a}`));
      assert.equal(
        (await run(f.service.history(request, snapshot.revision))).result.commits.length,
        1,
      );
      assert.equal(
        f.calls.filter((c) => c === "refs").length,
        1,
        "pinned history adds no discovery",
      );
      assert.equal(
        f.calls.some((c) => /^(tree|blob):/.test(c)),
        false,
      );
    }
    f.repo.readTree = async () => {
      throw new Error("unhealthy tree must not affect resolution");
    };
    f.repo.readBlob = async () => {
      throw new Error("unhealthy README must not affect resolution");
    };
    assert.equal((await run(f.service.resolve(request))).kind, "resolved");
  } finally {
    await f.dispose();
  }
});
test("resolution preserves missing default, explicit branch, empty and uncertain semantics without content reads", async () => {
  const f = await fixture();
  try {
    const request = { owner: "alice", name: "public" };
    f.refs([{ name: "other", hash: b }]);
    assert.equal(await reason(f.service.resolve(request)), "default_missing");
    assert.equal(
      await reason(f.service.resolve(request, { kind: "branch", name: "missing" })),
      "revision_missing",
    );
    const explicit = await run(f.service.resolve(request, { kind: "branch", name: "other" }));
    assert.equal(explicit.kind, "resolved");
    if (explicit.kind === "resolved") assert.equal(explicit.revision, b);
    await f.db.prepare("UPDATE repos SET default_branch=NULL WHERE id='public'").run();
    assert.equal(await reason(f.service.resolve(request)), "initializing");
    f.refs([]);
    f.overrideInfo({ lastPushAt: null });
    assert.equal((await run(f.service.resolve(request))).kind, "empty");
    assert.equal(
      await reason(f.service.browse(request, { kind: "default" }, ["missing"])),
      "revision_missing",
    );
    await f.db
      .prepare(
        "INSERT INTO repository_initializations(repo_id,operation_id,candidates,status,started_at) VALUES('public','operation','[]','uncertain',0)",
      )
      .run();
    const before = f.calls.length;
    assert.equal(await reason(f.service.resolve(request)), "initializing");
    assert.equal(f.calls.length, before);
    assert.equal(
      f.calls.some((c) => /^(tree|blob):/.test(c)),
      false,
    );
  } finally {
    await f.dispose();
  }
});

const objectCalls = (calls: string[]) => calls.filter((c) => /^(commit|tree|blob):/.test(c));
test("public cold/warm pinned reads eliminate discoveries and repeated object reads, not authorization/mapping", async () => {
  const f = await fixture(new PublicObjectCache());
  try {
    const request = { owner: "alice", name: "public" };
    let authorized = 0;
    const find = f.metadata.findAuthorized;
    f.metadata.findAuthorized = (...args) => {
      authorized++;
      return find(...args);
    };
    await run(f.service.browse(request, { kind: "commit", hash: a }));
    assert.deepEqual(objectCalls(f.calls), [`commit:${a}`, `tree:${tree}`, `blob:${blob}`]);
    assert.equal(f.calls.filter((c) => c.startsWith("token:")).length, 0);
    assert.equal(f.calls.filter((c) => c === "refs").length, 0);
    f.calls.length = 0;
    authorized = 0;
    const warm = await run(f.service.browse(request, { kind: "commit", hash: a }));
    assert.equal(warm.kind, "content");
    assert.deepEqual(objectCalls(f.calls), []);
    assert.equal(authorized, 1);
    assert.deepEqual(f.calls, ["get:opaque-public", "info:opaque-public", "dispose"]);
    f.calls.length = 0;
    await run(f.service.history(request, a));
    assert.deepEqual(objectCalls(f.calls), []);
    assert.equal(f.calls.filter((c) => c.startsWith("log:")).length, 1);
    assert.equal(f.calls.filter((c) => /^(token|refs)/.test(c)).length, 0);
  } finally {
    await f.dispose();
  }
});
test("exact branch discovery observes pushes/deletions once per operation; pinned content stays token-free", async () => {
  const f = await fixture(new PublicObjectCache());
  try {
    const request = { owner: "alice", name: "public" };
    assert.equal((await run(f.service.browse(request))).kind, "content");
    assert.equal(f.calls.filter((c) => c === "refs").length, 1);
    assert.equal(f.calls.filter((c) => c.startsWith("commit:")).length, 1);
    f.calls.length = 0;
    f.refs([{ name: "main", hash: b }]);
    const fresh = await run(f.service.browse(request));
    assert.ok(fresh.kind === "content" && fresh.revision === b);
    assert.deepEqual(objectCalls(f.calls), [`commit:${b}`]);
    assert.equal(f.calls.filter((c) => c === "refs").length, 1);
    const pinned = await run(f.service.browse(request, { kind: "commit", hash: a }));
    assert.ok(pinned.kind === "content" && pinned.revision === a);
    f.refs([]);
    assert.equal(await reason(f.service.browse(request)), "default_missing");
    for (const name of ["main~1", "main^{commit}", "../main", "main:README.md", a]) {
      assert.equal(
        await reason(f.service.browse(request, { kind: "branch", name })),
        "revision_missing",
      );
    }
    assert.equal(f.calls.filter((c) => c.startsWith("log:")).length, 0);
    f.refs([{ name: "feature/new", hash: b }]);
    f.calls.length = 0;
    assert.deepEqual((await run(f.service.branches(request))).branches, [
      { name: "feature/new", hash: b },
    ]);
    assert.equal(f.calls.filter((c) => c === "refs").length, 1);
    assert.equal(f.calls.filter((c) => c.startsWith("token:")).length, 1);
    assert.equal(f.calls.filter((c) => c === "revoke").length, 1);
  } finally {
    await f.dispose();
  }
});
test("warm public data cannot bypass private/nonowner, pending, deleted or mismatched mappings", async () => {
  const f = await fixture(new PublicObjectCache());
  try {
    const request = { owner: "alice", name: "public" };
    await run(f.service.browse(request, { kind: "commit", hash: a }));
    await run(f.service.raw(request, a, ["README.md"]));
    await f.db.prepare("UPDATE repos SET visibility='private' WHERE id='public'").run();
    for (const viewerId of [undefined, "bob"]) {
      f.calls.length = 0;
      assert.equal(
        await reason(f.service.browse({ ...request, viewerId }, { kind: "commit", hash: a })),
        "not_found",
      );
      for (const operation of [
        f.service.raw({ ...request, viewerId }, a, ["README.md"]),
        f.service.commit({ ...request, viewerId }, a),
        f.service.history({ ...request, viewerId }, a),
      ])
        assert.equal(await reason<unknown, { reason: string }>(operation), "not_found");
      assert.deepEqual(f.calls, []);
    }
    for (let i = 0; i < 2; i++) {
      f.calls.length = 0;
      await run(f.service.browse({ ...request, viewerId: "alice" }, { kind: "commit", hash: a }));
      assert.equal(objectCalls(f.calls).length, 3, "private owner always reads native objects");
    }
    await f.db.prepare("UPDATE repos SET visibility='public' WHERE id='public'").run();
    f.overrideInfo({ remote: "https://wrong.invalid/repo.git" });
    assert.equal(
      await reason(f.service.browse(request, { kind: "commit", hash: a })),
      "unavailable",
    );
    f.overrideInfo({});
    f.missingProvider(true);
    assert.equal(
      await reason(f.service.browse(request, { kind: "commit", hash: a })),
      "unavailable",
    );
    f.missingProvider(false);
    await f.db
      .prepare(
        "INSERT INTO repository_initializations(repo_id,operation_id,candidates,status,started_at) VALUES('public','cache-uncertain','[]','uncertain',0)",
      )
      .run();
    f.calls.length = 0;
    assert.equal(await reason(f.service.raw(request, a, ["README.md"])), "initializing");
    assert.deepEqual(f.calls, []);
    await f.db.prepare("DELETE FROM repository_initializations WHERE repo_id='public'").run();
    await f.db.prepare("UPDATE repos SET status='creating' WHERE id='public'").run();
    f.calls.length = 0;
    assert.equal(await reason(f.service.browse(request, { kind: "commit", hash: a })), "not_found");
    assert.deepEqual(f.calls, []);
    await f.db.prepare("DELETE FROM repos WHERE id='public'").run();
    assert.equal(await reason(f.service.commit(request, a)), "not_found");
  } finally {
    await f.dispose();
  }
});
test("cache keys isolate repositories, provider incarnations, D1 identities and installations", async () => {
  const cache = new PublicObjectCache();
  const f = await fixture(cache);
  try {
    const request = { owner: "alice", name: "public" };
    await run(f.service.browse(request, { kind: "commit", hash: a }));
    await f.db.prepare("UPDATE repos SET visibility='public' WHERE id='private'").run();
    f.calls.length = 0;
    await run(f.service.browse({ ...request, name: "private" }, { kind: "commit", hash: a }));
    assert.equal(objectCalls(f.calls).length, 3);
    f.overrideInfo({ id: "new-provider-incarnation" });
    f.calls.length = 0;
    await run(f.service.browse(request, { kind: "commit", hash: a }));
    assert.equal(objectCalls(f.calls).length, 3);
    await f.db.prepare("UPDATE repos SET id='recreated' WHERE id='public'").run();
    f.calls.length = 0;
    await run(f.service.browse(request, { kind: "commit", hash: a }));
    assert.equal(objectCalls(f.calls).length, 3);
    const installation = { accountId: "b".repeat(32), namespace: "other" };
    f.overrideInfo({
      id: "new-provider-incarnation",
      remote: `https://${installation.accountId}.artifacts.cloudflare.net/git/other/opaque-public.git`,
    });
    f.calls.length = 0;
    await run(
      makeRepositoryReads(f.metadata, f.artifacts, installation, { cache }).browse(request, {
        kind: "commit",
        hash: a,
      }),
    );
    assert.equal(objectCalls(f.calls).length, 3);
  } finally {
    await f.dispose();
  }
});
test("visibility or incarnation changes during IO prevent cache publication", async () => {
  for (const change of ["visibility", "incarnation"] as const) {
    const f = await fixture(new PublicObjectCache());
    try {
      const request = { owner: "alice", name: "public" };
      const native = f.repo.readBlob;
      f.repo.readBlob = async (hash) => {
        if (change === "visibility")
          await f.db.prepare("UPDATE repos SET visibility='private' WHERE id='public'").run();
        else f.overrideInfo({ id: "changed-during-read" });
        return native(hash);
      };
      await run(f.service.browse(request, { kind: "commit", hash: a }));
      f.repo.readBlob = native;
      f.overrideInfo({});
      await f.db.prepare("UPDATE repos SET visibility='public' WHERE id='public'").run();
      f.calls.length = 0;
      await run(f.service.browse(request, { kind: "commit", hash: a }));
      assert.equal(objectCalls(f.calls).length, 3, change);
    } finally {
      await f.dispose();
    }
  }
});
test("large/raw variants and invalid content cannot seed an inline cache or cross validation bounds", async () => {
  const f = await fixture(new PublicObjectCache());
  try {
    const request = { owner: "alice", name: "public" };
    f.repo.readBlob = async (hash) => {
      f.calls.push(`blob:${hash}`);
      return new Blob([new Uint8Array(512 * 1024 + 1)]);
    };
    for (let i = 0; i < 2; i++) {
      f.calls.length = 0;
      assert.equal(
        (await run(f.service.raw(request, a, ["README.md"]))).result.blob.size,
        512 * 1024 + 1,
      );
      assert.equal(f.calls.filter((c) => c.startsWith("blob:")).length, 1);
    }
    f.repo.readBlob = async (hash) => {
      f.calls.push(`blob:${hash}`);
      return new Blob(["valid text"]);
    };
    await run(f.service.raw(request, a, ["README.md"]));
    f.calls.length = 0;
    await run(f.service.browse(request, { kind: "commit", hash: a }, ["README.md"]));
    assert.equal(
      f.calls.filter((c) => c.startsWith("blob:")).length,
      1,
      "raw/inline variants are distinct",
    );
    f.calls.length = 0;
    await run(f.service.browse(request, { kind: "commit", hash: a }, ["README.md"]));
    assert.deepEqual(objectCalls(f.calls), []);
  } finally {
    await f.dispose();
  }
});

test("exact branch resolution still requires a valid canonical commit", async () => {
  for (const cache of [false, new PublicObjectCache()] as const) {
    const f = await fixture(cache);
    try {
      const request = { owner: "alice", name: "public" };
      const native = f.repo.readCommit;
      f.repo.readCommit = async () => null;
      assert.equal(await reason(f.service.browse(request)), "missing_commit");
      f.repo.readCommit = async () => {
        const commit = await native(a);
        assert.ok(commit);
        return { ...commit, hash: b };
      };
      assert.equal(await reason(f.service.browse(request)), "unsupported");
      f.repo.readCommit = native;
      assert.equal((await run(f.service.browse(request))).kind, "content");
    } finally {
      await f.dispose();
    }
  }
});
test("empty and ambiguous default states never create tokens", async () => {
  const f = await fixture(new PublicObjectCache());
  try {
    await f.db.prepare("UPDATE repos SET default_branch=NULL WHERE id='public'").run();
    const request = { owner: "alice", name: "public" };
    assert.equal(await reason(f.service.browse(request)), "initializing");
    f.overrideInfo({ lastPushAt: null });
    assert.equal((await run(f.service.browse(request))).kind, "empty");
    assert.equal(f.calls.filter((c) => /^(token|refs)/.test(c)).length, 0);
  } finally {
    await f.dispose();
  }
});
test("invalid trees and text are not published or negatively cached", async () => {
  const f = await fixture(new PublicObjectCache());
  try {
    const request = { owner: "alice", name: "public" };
    const nativeTree = f.repo.readTree;
    f.repo.readTree = async () => [{ name: "..", type: "blob", mode: "100644", hash: blob }];
    assert.equal(await reason(f.service.browse(request)), "unsupported");
    f.repo.readTree = nativeTree;
    f.repo.readBlob = async (hash) => {
      f.calls.push(`blob:${hash}`);
      return new Blob(["bad\0text"]);
    };
    for (let i = 0; i < 2; i++) {
      f.calls.length = 0;
      const result = await run(f.service.browse(request));
      assert.ok(
        result.kind === "content" &&
          result.content.kind === "directory" &&
          result.content.readme.kind === "failed",
      );
      assert.equal(f.calls.filter((c) => c.startsWith("blob:")).length, 1);
      if (i === 0) assert.equal(f.calls.filter((c) => c.startsWith("commit:")).length, 1);
    }
    f.repo.readBlob = async () => new Blob(["fixed"]);
    assert.equal(
      (await run(f.service.browse(request, { kind: "commit", hash: a }, ["README.md"]))).kind,
      "content",
    );
  } finally {
    await f.dispose();
  }
});
test("failed publication and low-budget optional README do not fail healthy listings", async () => {
  const f = await fixture(new PublicObjectCache());
  try {
    const request = { owner: "alice", name: "public" };
    const find = f.metadata.findAuthorized;
    let count = 0;
    f.metadata.findAuthorized = (...args) => (++count === 2 ? Effect.never : find(...args));
    f.budget(500);
    assert.equal((await run(f.service.browse(request))).kind, "content");
    f.metadata.findAuthorized = find;
    f.calls.length = 0;
    f.budget(200);
    f.repo.readBlob = () => new Promise(() => {});
    const result = await run(f.service.browse(request));
    assert.ok(
      result.kind === "content" &&
        result.content.kind === "directory" &&
        result.content.readme.kind === "failed",
    );
    assert.equal(
      f.calls.filter((c) => c.startsWith("commit:")).length,
      1,
      "timed-out publication admitted nothing",
    );
  } finally {
    await f.dispose();
  }
});

test("cache storage failure degrades to native reads without failing responses", async () => {
  const f = await fixture(
    new PublicObjectCache(undefined, () => {
      throw Error("cache storage unavailable");
    }),
  );
  try {
    for (let i = 0; i < 2; i++) {
      f.calls.length = 0;
      assert.equal(
        (
          await run(
            f.service.browse({ owner: "alice", name: "public" }, { kind: "commit", hash: a }),
          )
        ).kind,
        "content",
      );
      assert.equal(objectCalls(f.calls).length, 3);
    }
  } finally {
    await f.dispose();
  }
});

test("remote-observed native ref shapes cannot cause a false missing default", async () => {
  const f = await fixture(new PublicObjectCache());
  try {
    for (const ref of ["main", a]) assert.equal((await f.repo.log({ ref, limit: 1 }))[0]?.hash, a);
    for (const ref of ["refs/heads/main", "HEAD", "nonexistent"])
      assert.deepEqual(await f.repo.log({ ref, limit: 1 }), []);
    f.calls.length = 0;
    const result = await run(f.service.browse({ owner: "alice", name: "public" }));
    assert.ok(
      result.kind === "content" && result.revision === a && result.selectedBranch === "main",
    );
    assert.equal(f.calls.filter((c) => c === "refs").length, 1);
    assert.equal(f.calls.filter((c) => c.startsWith("token:")).length, 1);
    assert.equal(f.calls.filter((c) => c === "revoke").length, 1);
    assert.equal(f.calls.filter((c) => c.startsWith("log:")).length, 0);
  } finally {
    await f.dispose();
  }
});
test("exact branch identity wins over tag/hash aliases and never substitutes another branch", async () => {
  const f = await fixture(new PublicObjectCache());
  try {
    const request = { owner: "alice", name: "public" };
    for (const name of ["main", "topic/nested", a, "HEAD", "refs/heads/main", "café"]) {
      f.refs([{ name, hash: b }]);
      f.tags([{ name, hash: a }]);
      f.calls.length = 0;
      const result = await run(f.service.browse(request, { kind: "branch", name }));
      assert.ok(
        result.kind === "content" && result.revision === b && result.selectedBranch === name,
        name,
      );
      assert.equal(f.calls.filter((c) => c === "refs").length, 1);
      assert.equal(f.calls.filter((c) => c.startsWith("log:")).length, 0);
      f.refs([{ name: "remaining", hash: b }]);
      assert.equal(
        await reason(f.service.browse(request, { kind: "branch", name })),
        "revision_missing",
        name,
      );
    }
    f.tags([{ name: "main", hash: a }]);
    assert.equal(
      (await f.repo.log({ ref: "main", limit: 1 }))[0]?.hash,
      a,
      "a tag can still resolve after branch deletion",
    );
    assert.equal(await reason(f.service.browse(request)), "default_missing");
    assert.equal(
      (await run(f.service.browse(request, { kind: "commit", hash: a }))).kind,
      "content",
    );
  } finally {
    await f.dispose();
  }
});
test("discovery provider failures never become false missing; warmed pins bypass discovery", async () => {
  const f = await fixture(new PublicObjectCache());
  try {
    const request = { owner: "alice", name: "public" };
    await run(f.service.browse(request, { kind: "commit", hash: a }));
    for (const failure of [
      async () => {
        throw Error("provider unavailable");
      },
      async () => new Response("unavailable", { status: 503 }),
      async () =>
        new Response("0008bad", {
          headers: { "content-type": "application/x-git-upload-pack-advertisement" },
        }),
    ]) {
      f.failAdvertisement(failure);
      f.calls.length = 0;
      assert.equal(await reason(f.service.browse(request)), "unavailable");
      assert.equal(f.calls.filter((c) => c === "refs").length, 1);
      assert.equal(f.calls.filter((c) => c === "revoke").length, 1);
      f.calls.length = 0;
      await run(f.service.browse(request, { kind: "commit", hash: a }));
      await run(f.service.commit(request, a));
      await run(f.service.raw(request, a, ["README.md"]));
      await run(f.service.history(request, a));
      assert.equal(f.calls.filter((c) => /^(token|refs|revoke)/.test(c)).length, 0);
    }
    f.failAdvertisement(() => new Promise(() => {}));
    f.budget(200);
    assert.equal(await reason(f.service.browse(request)), "timeout");
    f.failAdvertisement();
    f.budget(15000);
    assert.equal(
      (await run(f.service.browse(request))).kind,
      "content",
      "failed discovery is not cached",
    );
    await f.db.prepare("UPDATE repos SET visibility='private' WHERE id='public'").run();
    f.calls.length = 0;
    assert.equal(await reason(f.service.browse(request)), "not_found");
    assert.equal(await reason(f.service.browse({ ...request, viewerId: "bob" })), "not_found");
    assert.deepEqual(f.calls, []);
    assert.equal((await run(f.service.browse({ ...request, viewerId: "alice" }))).kind, "content");
    assert.equal(f.calls.filter((c) => c === "refs").length, 1);
  } finally {
    await f.dispose();
  }
});
