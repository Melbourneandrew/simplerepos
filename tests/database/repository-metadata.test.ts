import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import {
  type MetadataError,
  makeRepositoryMetadata,
} from "../../src/modules/database/repository-metadata";
import { localD1 } from "./local-d1";

const run = Effect.runPromise;
async function fixture() {
  const f = await localD1();
  await f.migrate();
  const user = (name: string) =>
    f.db
      .prepare("INSERT INTO users(id,access_issuer,access_sub,username,email) VALUES(?,?,?,?,?)")
      .bind(name, "https://issuer.invalid", name, name, `${name}@example.invalid`)
      .run();
  const repo = (
    owner: string,
    name: string,
    visibility = "public",
    status = "ready",
    description = "",
  ) =>
    f.db
      .prepare(
        "INSERT INTO repos(id,owner_id,name,artifact_name,request_key,visibility,status,description) VALUES(?,?,?,?,?,?,?,?)",
      )
      .bind(
        `${owner}/${name}`,
        owner,
        name,
        `opaque-${owner}-${name}`,
        `request-${name}`,
        visibility,
        status,
        description,
      )
      .run();
  return { ...f, user, repo, store: makeRepositoryMetadata(f.db) };
}
test("directory and lookup use ready/public-or-owner filtering without exposing storage fields", async () => {
  const f = await fixture();
  try {
    await f.user("alice");
    await f.user("bob");
    await f.repo("alice", "public");
    await f.repo("alice", "private", "private");
    await f.repo("alice", "pending", "public", "creating");
    await f.repo("alice", "failed", "private", "failed");
    await f.repo("bob", "private", "private");
    await f.repo("bob", "public");
    const names = (rows: { owner: string; name: string }[]) =>
      rows.map((r) => `${r.owner}/${r.name}`);
    assert.deepEqual(
      names((await run(f.store.directory({ kind: "public" }, "alice", ""))).repositories),
      ["alice/public", "bob/public"],
    );
    assert.deepEqual(
      names((await run(f.store.directory({ kind: "mine" }, "alice", ""))).repositories),
      ["alice/private", "alice/public"],
    );
    assert.deepEqual(
      names(
        (await run(f.store.directory({ kind: "owner", owner: "alice" }, "bob", ""))).repositories,
      ),
      ["alice/public"],
    );
    assert.equal(
      (await run(f.store.directory({ kind: "owner", owner: "alice" }, "alice", ""))).repositories
        .length,
      2,
    );
    await assert.rejects(run(f.store.directory({ kind: "mine" }, undefined, "")));
    assert.equal(await run(f.store.findAuthorized("alice", "private")), undefined);
    assert.equal(await run(f.store.findAuthorized("alice", "private", "bob")), undefined);
    assert.equal(
      (await run(f.store.findAuthorized("alice", "private", "alice")))?.ownerId,
      "alice",
    );
    assert.equal(await run(f.store.findAuthorized("alice", "pending", "alice")), undefined);
    assert.equal(await run(f.store.findAuthorized("alice", "unknown", "alice")), undefined);
    assert.deepEqual(
      (await run(f.store.pending("alice"))).map((r) => r.name),
      ["failed", "pending"],
    );
    const first = (await run(f.store.directory({ kind: "public" }, undefined, ""))).repositories[0];
    assert.deepEqual(Object.keys(first).sort(), [
      "createdAt",
      "description",
      "name",
      "owner",
      "visibility",
    ]);
    assert.deepEqual(await run(f.store.owner("alice")), { username: "alice" });
    assert.equal(await run(f.store.owner("unknown")), undefined);
  } finally {
    await f.dispose();
  }
});
test("search is trimmed literal case-insensitive owner/name-or-description, including Unicode", async () => {
  const f = await fixture();
  try {
    await f.user("alice");
    await f.repo("alice", "first", "public", "ready", "100% _ \\ [literal].* Café Kelvin ſample");
    await f.repo("alice", "second", "public", "ready", "other");
    for (const query of [" ALICE/FIR ", "%", "_", "\\", "[literal].*", "CAFÉ", "kelvin", "sample"])
      assert.deepEqual(
        (await run(f.store.directory({ kind: "public" }, undefined, query))).repositories.map(
          (r) => r.name,
        ),
        ["first"],
        query,
      );
    for (const query of ["does not exist", "a".repeat(181), "%_", "' OR 1=1 --"])
      assert.equal(
        (await run(f.store.directory({ kind: "public" }, undefined, query))).repositories.length,
        0,
        query,
      );
  } finally {
    await f.dispose();
  }
});
test("50-row keysets remain stable and sparse Unicode post-filtering does not truncate", async () => {
  const f = await fixture();
  try {
    for (let owner = 0; owner < 10; owner++) {
      const username = `owner-${owner}`;
      await f.user(username);
      for (let n = 0; n < 10; n++)
        await f.repo(
          username,
          `repo-${n}`,
          "public",
          "ready",
          owner >= 4 ? "résult" : "different é",
        );
    }
    const first = await run(f.store.directory({ kind: "public" }, undefined, ""));
    assert.equal(first.repositories.length, 50);
    assert.ok(first.next);
    const next = await run(f.store.directory({ kind: "public" }, undefined, "", first.next));
    assert.equal(next.repositories.length, 50);
    assert.equal(next.next, undefined);
    assert.equal(
      new Set([...first.repositories, ...next.repositories].map((r) => `${r.owner}/${r.name}`))
        .size,
      100,
    );
    const filtered = await run(f.store.directory({ kind: "public" }, undefined, "RÉSULT"));
    assert.equal(filtered.repositories.length, 50);
    assert.ok(filtered.next);
    assert.equal(
      (await run(f.store.directory({ kind: "public" }, undefined, "RÉSULT", filtered.next)))
        .repositories.length,
      10,
    );
    assert.equal(
      (await run(f.store.directory({ kind: "public" }, undefined, "nomatch"))).repositories.length,
      0,
    );
  } finally {
    await f.dispose();
  }
});
test("D1 outage is unavailable, never an empty directory or missing repository", async () => {
  const f = await fixture();
  try {
    await f.db.prepare("DROP TABLE repos").run();
    const reads: Effect.Effect<unknown, MetadataError>[] = [
      f.store.directory({ kind: "public" }, undefined, ""),
      f.store.directory({ kind: "public" }, undefined, "x".repeat(181)),
      f.store.findAuthorized("alice", "repo"),
    ];
    for (const read of reads) {
      assert.equal(
        await run(
          read.pipe(
            Effect.match({ onSuccess: () => "incorrect success", onFailure: (e) => e.reason }),
          ),
        ),
        "unavailable",
      );
    }
  } finally {
    await f.dispose();
  }
});
