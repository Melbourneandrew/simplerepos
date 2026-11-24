import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { makePersistence } from "../../src/modules/database/persistence";
import { makeRepositoryMetadata } from "../../src/modules/database/repository-metadata";
import { makeRepositoryCreation } from "../../src/modules/repositories/server/creation";
import { localD1 } from "./local-d1";

const run = Effect.runPromise;
const configuration = { accountId: "a".repeat(32), namespace: "simplerepos" };
const key = "a".repeat(64);
async function fixture() {
  const f = await localD1();
  await f.migrate();
  for (const owner of ["alice", "bob"])
    await f.db
      .prepare("INSERT INTO users(id,access_issuer,access_sub,username,email) VALUES(?,?,?,?,?)")
      .bind(owner, "https://issuer.invalid", owner, owner, `${owner}@example.invalid`)
      .run();
  const persistence = makePersistence(f.db);
  const metadata = makeRepositoryMetadata(f.db);
  const stored = new Map<string, { id: string; name: string; remote: string; token: string }>();
  const calls: string[] = [];
  let failGet = false,
    failCreate = false;
  const artifacts = {
    create: async (name: string) => {
      calls.push(`create:${name}`);
      if (stored.has(name)) throw { code: "ALREADY_EXISTS" };
      const result = {
        id: name,
        name,
        remote: `https://${configuration.accountId}.artifacts.cloudflare.net/git/simplerepos/${name}.git`,
        token: "bootstrap",
      };
      stored.set(name, result);
      if (failCreate) throw { code: "INTERNAL_ERROR" };
      return result as ArtifactsCreateRepoResult;
    },
    get: async (name: string) => {
      calls.push(`get:${name}`);
      if (failGet) throw { code: "INTERNAL_ERROR" };
      const info = stored.get(name);
      if (!info) throw { code: "NOT_FOUND" };
      return {
        info: async () => ({ ...info, readOnly: false }),
        listTokens: async () => ({ tokens: [{ id: "bootstrap", state: "active" }], total: 1 }),
        revokeToken: async (id: string) => {
          calls.push(`revoke:${id}`);
          return true;
        },
        [Symbol.dispose]: () => {
          calls.push("dispose");
        },
      } as unknown as ArtifactsRepo;
    },
  };
  return {
    ...f,
    stored,
    calls,
    persistence,
    metadata,
    service: makeRepositoryCreation(persistence, metadata, artifacts, configuration),
    failGet: (v: boolean) => {
      failGet = v;
    },
    failCreate: (v: boolean) => {
      failCreate = v;
    },
  };
}
test("concurrent creation and replay converge on one storage identity and one admission", async () => {
  const f = await fixture();
  try {
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        run(f.service.create("alice", { name: "Example", requestKey: key })),
      ),
    );
    assert.ok(results.every((r) => r.kind === "ready"));
    assert.equal(new Set(results.map((r) => r.repository.id)).size, 1);
    assert.equal(f.stored.size, 1);
    assert.equal(
      await f.db
        .prepare("SELECT used FROM quota_windows WHERE kind='repository'")
        .first<number>("used"),
      1,
    );
    const before = f.calls.length;
    await run(f.service.create("alice", { name: "example", requestKey: key }));
    assert.equal(f.calls.length, before);
    assert.equal(results[0].repository.visibility, "private");
    assert.equal(results[0].repository.defaultBranch, null);
    assert.equal(
      (await run(f.metadata.directory({ kind: "public" }, "alice", ""))).repositories.length,
      0,
    );
  } finally {
    await f.dispose();
  }
});
test("ambiguous create retains reservation and resumes existing storage without double charge", async () => {
  const f = await fixture();
  try {
    f.failCreate(true);
    await assert.rejects(run(f.service.create("alice", { name: "example", requestKey: key })));
    const pending = await run(f.metadata.reservation("alice", "example"));
    assert.ok(pending);
    assert.equal(pending.status, "failed");
    assert.equal(f.stored.size, 1);
    assert.equal(await run(f.metadata.findAuthorized("alice", "example", "alice")), undefined);
    f.failCreate(false);
    const result = await run(f.service.create("alice", { name: "example", requestKey: key }));
    assert.equal(result.kind, "ready");
    assert.equal(result.repository.artifactName, pending.artifactName);
    assert.equal(f.calls.filter((c) => c.startsWith("create:")).length, 1);
    assert.equal(
      await f.db
        .prepare("SELECT used FROM quota_windows WHERE kind='repository'")
        .first<number>("used"),
      1,
    );
  } finally {
    await f.dispose();
  }
});
test("fresh-name collision offers explicit original-key recovery without aliasing or changing settings", async () => {
  const f = await fixture();
  try {
    f.failGet(true);
    await assert.rejects(run(f.service.create("alice", { name: "example", requestKey: key })));
    const count = f.calls.length;
    const resume = await run(
      f.service.create("alice", {
        name: "example",
        visibility: "public",
        requestKey: "b".repeat(64),
      }),
    );
    assert.equal(resume.kind, "resume");
    assert.equal(resume.repository.visibility, "private");
    assert.equal(resume.repository.requestKey, key);
    assert.equal(f.calls.length, count);
    await assert.rejects(run(f.service.create("alice", { name: "changed", requestKey: key })));
    f.failGet(false);
    const recovered = await run(
      f.service.create("alice", {
        name: resume.repository.name,
        visibility: resume.repository.visibility,
        requestKey: resume.repository.requestKey,
      }),
    );
    assert.equal(recovered.kind, "ready");
    const other = await run(f.service.create("bob", { name: "example", requestKey: key }));
    assert.notEqual(other.repository.artifactName, recovered.repository.artifactName);
  } finally {
    await f.dispose();
  }
});
test("anonymous, invalid and quota-denied creation never reaches Artifacts", async () => {
  const f = await fixture();
  try {
    await assert.rejects(run(f.service.create(undefined, { name: "valid", requestKey: key })));
    await assert.rejects(run(f.service.create("alice", { name: "../invalid", requestKey: key })));
    await f.db
      .prepare("INSERT INTO quota_windows(kind,scope,hour,used) VALUES('repository','alice',?,5)")
      .bind(Math.floor(Date.now() / 3600000))
      .run();
    await assert.rejects(run(f.service.create("alice", { name: "valid", requestKey: key })));
    assert.deepEqual(f.calls, []);
  } finally {
    await f.dispose();
  }
});

test("failed D1 ready acknowledgement stays invisible and resumes without new storage", async () => {
  const f = await fixture();
  try {
    await f.db
      .prepare(
        "CREATE TRIGGER block_ready BEFORE UPDATE OF status ON repos WHEN NEW.status='ready' BEGIN SELECT RAISE(ABORT,'injected failure'); END",
      )
      .run();
    await assert.rejects(
      run(f.service.create("alice", { name: "example", visibility: "public", requestKey: key })),
    );
    assert.equal(f.stored.size, 1);
    assert.equal(
      (await run(f.metadata.directory({ kind: "public" }, undefined, ""))).repositories.length,
      0,
    );
    await f.db.prepare("DROP TRIGGER block_ready").run();
    assert.equal(
      (
        await run(
          f.service.create("alice", { name: "example", visibility: "public", requestKey: key }),
        )
      ).kind,
      "ready",
    );
    assert.equal(f.stored.size, 1);
  } finally {
    await f.dispose();
  }
});
