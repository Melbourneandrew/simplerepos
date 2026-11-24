import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { makePersistence, PersistenceError } from "../../src/modules/database/persistence";
import { makeRepositoryMetadata } from "../../src/modules/database/repository-metadata";
import { type InitializationLease, makeInitialization } from "../../src/modules/git/initialization";
import { ZERO_OID } from "../../src/modules/git/push-protocol";
import { localD1 } from "./local-d1";

const run = Effect.runPromise;
const a = "a".repeat(40),
  b = "b".repeat(40);
const pkt = (s: string) => (Buffer.byteLength(s) + 4).toString(16).padStart(4, "0") + s;
const prefix = (names: string[], capability = "report-status") =>
  Buffer.from(
    `${names
      .map((n, i) => pkt(`${ZERO_OID} ${a} refs/heads/${n}${i ? "" : `\0${capability}`}\n`))
      .join("")}0000`,
  );
const report = (lines: string[]) =>
  Buffer.from(`${pkt("unpack ok\n") + lines.map((s) => pkt(`${s}\n`)).join("")}0000`);
async function fixture() {
  const f = await localD1();
  await f.migrate();
  await f.db
    .prepare(
      "INSERT INTO users(id,access_issuer,access_sub,username,email) VALUES('alice','https://issuer.invalid','alice','alice','alice@example.invalid')",
    )
    .run();
  await f.db
    .prepare(
      "INSERT INTO repos(id,owner_id,name,artifact_name,request_key,visibility,status) VALUES('repo','alice','repo','opaque','key','public','ready')",
    )
    .run();
  const persistence = makePersistence(f.db),
    metadata = makeRepositoryMetadata(f.db);
  const repository = await run(metadata.findAuthorized("alice", "repo", "alice"));
  assert.ok(repository);
  return {
    ...f,
    persistence,
    metadata,
    repository,
    service: makeInitialization(persistence, metadata),
  };
}
async function branch(f: Awaited<ReturnType<typeof fixture>>) {
  return (await run(f.metadata.findAuthorized("alice", "repo", "alice")))?.defaultBranch;
}
const reason = <A, E extends { reason: string }>(e: Effect.Effect<A, E>) =>
  run(e.pipe(Effect.match({ onSuccess: () => "ok", onFailure: (e) => e.reason })));
async function lease(
  f: Awaited<ReturnType<typeof fixture>>,
  names: string[],
  cap = "report-status",
) {
  const l = await run(f.service.begin(f.repository, prefix(names, cap), []));
  assert.ok(l);
  return l;
}
test("first accepted branch selection uses main then ascending, not requested or provider HEAD", async () => {
  const f = await fixture();
  try {
    const l = await lease(f, ["zeta", "main", "alpha"]);
    await run(
      f.service.report(
        l,
        report(["ok refs/heads/zeta", "ng refs/heads/main rejected", "ok refs/heads/alpha"]),
      ),
    );
    assert.equal(await branch(f), "alpha");
    assert.equal(await run(f.service.begin(f.repository, prefix(["main"]), [])), undefined);
    assert.equal(await branch(f), "alpha");
  } finally {
    await f.dispose();
  }
});
test("main wins and accepted v2 rewritten identities determine the initial branch", async () => {
  const f = await fixture();
  try {
    const l = await lease(f, ["request"], "report-status-v2");
    await run(
      f.service.report(
        l,
        report([
          "ok refs/heads/request",
          "option refname refs/heads/zeta",
          "ok refs/heads/request",
          "option refname refs/heads/main",
        ]),
      ),
    );
    assert.equal(await branch(f), "main");
  } finally {
    await f.dispose();
  }
});
test("all rejected permits later initialization; malformed outcomes never complete", async () => {
  const f = await fixture();
  try {
    const l = await lease(f, ["main"]);
    assert.equal(await reason(f.service.report(l, report([]))), "protocol");
    assert.equal(await reason(f.service.begin(f.repository, prefix(["other"]), [])), "busy");
    await run(f.service.report(l, report(["ng refs/heads/main rejected"])));
    assert.equal(await branch(f), null);
    const next = await lease(f, ["other"]);
    assert.notEqual(next.operationId, l.operationId);
    await run(f.service.report(next, report(["ok refs/heads/other"])));
    assert.equal(await branch(f), "other");
  } finally {
    await f.dispose();
  }
});
test("concurrent claims serialize and elapsed time or partial refs cannot unlock uncertainty", async () => {
  const f = await fixture();
  try {
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        run(f.service.begin(f.repository, prefix(["main", "other"]), []).pipe(Effect.option)),
      ),
    );
    assert.equal(results.filter((r) => r._tag === "Some").length, 1);
    await f.db.prepare("UPDATE repository_initializations SET started_at=0").run();
    for (const refs of [
      [],
      [{ name: "refs/heads/main", hash: a }],
      [
        { name: "refs/heads/main", hash: b },
        { name: "refs/heads/other", hash: a },
      ],
    ])
      assert.equal(await reason(f.service.reconcile(f.repository, refs)), "busy");
    assert.equal(await branch(f), null);
    await run(
      f.service.reconcile(f.repository, [
        { name: "refs/heads/main", hash: a },
        { name: "refs/heads/other", hash: a },
      ]),
    );
    assert.equal(await branch(f), "main");
  } finally {
    await f.dispose();
  }
});
test("mismatching baseline and rewrite-capable uncertainty never infer a complete outcome", async () => {
  for (const cap of ["report-status", "report-status-v2"]) {
    const f = await fixture();
    try {
      const refs = [{ name: "refs/heads/main", hash: a }];
      await run(
        f.service.begin(f.repository, prefix(["main"], cap), cap === "report-status" ? refs : []),
      );
      assert.equal(await reason(f.service.reconcile(f.repository, refs)), "busy");
      assert.equal(await branch(f), null);
    } finally {
      await f.dispose();
    }
  }
});
test("verified outcome survives failed default acknowledgement and is recovered without replay", async () => {
  const f = await fixture();
  try {
    const l = await lease(f, ["main"]);
    const failing = makeInitialization(
      {
        ...f.persistence,
        finishInitialization: () => Effect.fail(new PersistenceError({ reason: "unavailable" })),
      },
      f.metadata,
    );
    assert.equal(await reason(failing.report(l, report(["ok refs/heads/main"]))), "unavailable");
    assert.equal(await branch(f), null);
    assert.equal((await run(f.metadata.initialization("repo")))?.status, "uncertain");
    await run(f.service.reconcile(f.repository, []));
    assert.equal(await branch(f), "main");
    const stale: InitializationLease = { ...l, operationId: "wrong" };
    assert.equal(
      await reason(f.service.report(stale, report(["ok refs/heads/main"]))),
      "unavailable",
    );
    assert.equal(await branch(f), "main");
  } finally {
    await f.dispose();
  }
});
