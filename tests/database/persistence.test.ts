import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Option } from "effect";
import {
  CREDENTIAL_LIFETIME,
  HOUR,
  makePersistence,
  Persistence,
  SESSION_LIFETIME,
} from "../../src/modules/database/persistence";
import { RepositoryStore } from "../../src/modules/database/repository-store";
import { localD1 } from "./local-d1";

const now = 2_000_000 * HOUR;
const run = Effect.runPromise;
const outcome = <A, E extends { reason: string }>(effect: Effect.Effect<A, E>) =>
  run(effect.pipe(Effect.match({ onSuccess: () => "ok", onFailure: (error) => error.reason })));
async function fixture() {
  const local = await localD1();
  await local.migrate();
  const store = makePersistence(local.db);
  const owner = async (id: string, issuer = "https://team.cloudflareaccess.com") => {
    await run(
      store.createProof({
        tokenHash: `proof-${id}`,
        accessIssuer: issuer,
        accessSub: `sub-${id}`,
        email: "same@example.invalid",
        expiresAt: now + HOUR,
      }),
    );
    return run(store.completeOnboarding(`proof-${id}`, id, id, now));
  };
  const count = async (sql: string) => (await local.db.prepare(sql).first<number>("count")) ?? 0;
  const repository = (ownerId: string, index: number) => ({
    id: `${ownerId}-r${index}`,
    ownerId,
    name: `repo-${index}`,
    description: "",
    visibility: "private" as const,
    artifactName: `opaque-${ownerId}-${index}`,
    requestKey: `repository-${index}`,
  });
  const credential = (userId: string, index: number) => ({
    id: `${userId}-t${index}`,
    userId,
    name: `token-${index}`,
    tokenHash: `hash-${userId}-${index}`,
    requestKey: `credential-${index}`,
  });
  return { ...local, store, owner, count, repository, credential };
}

test("account claims converge, issuer is identity, proof expiry and hourly admission are atomic", async () => {
  const f = await fixture();
  try {
    await run(
      f.store.createProof({
        tokenHash: "proof",
        accessIssuer: "https://issuer-a",
        accessSub: "subject",
        email: "same@example.invalid",
        expiresAt: now + HOUR,
      }),
    );
    const accounts = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        run(f.store.completeOnboarding("proof", `name-${i}`, `id-${i}`, now)),
      ),
    );
    assert.equal(new Set(accounts.map((a) => a.id)).size, 1);
    assert.equal(await f.count("SELECT used AS count FROM quota_windows WHERE kind='account'"), 1);
    assert.equal(
      await f.count(
        "SELECT count(*) AS count FROM onboarding_proofs WHERE consumed_user_id IS NOT NULL",
      ),
      1,
    );
    await run(
      f.store.createProof({
        tokenHash: "other",
        accessIssuer: "https://issuer-b",
        accessSub: "subject",
        email: "same@example.invalid",
        expiresAt: now + HOUR,
      }),
    );
    const other = await run(f.store.completeOnboarding("other", "other", "other", now));
    assert.notEqual(other.id, accounts[0].id);
    assert.equal(
      await outcome(f.store.completeOnboarding("proof", "retry", "retry", now + HOUR)),
      "expired",
    );
    await f.db.prepare("UPDATE quota_windows SET used=99 WHERE kind='account'").run();
    await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        run(
          f.store.createProof({
            tokenHash: `limit-${i}`,
            accessIssuer: "https://issuer-a",
            accessSub: `limit-${i}`,
            email: "same@example.invalid",
            expiresAt: now + 2 * HOUR,
          }),
        ),
      ),
    );
    const admitted = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        outcome(f.store.completeOnboarding(`limit-${i}`, `limit-${i}`, `limit-${i}`, now)),
      ),
    );
    assert.equal(admitted.filter((r) => r === "ok").length, 1);
    assert.equal(admitted.filter((r) => r === "account_rate").length, 7);
    assert.equal(
      await f.count("SELECT used AS count FROM quota_windows WHERE kind='account'"),
      100,
    );
    assert.equal(
      (await run(f.store.completeOnboarding("proof", "changed", "changed", now))).id,
      accounts[0].id,
    );
    const denied = admitted.indexOf("account_rate");
    assert.equal(
      await outcome(
        f.store.completeOnboarding(
          `limit-${denied}`,
          `limit-${denied}`,
          `limit-${denied}`,
          now + HOUR,
        ),
      ),
      "ok",
    );
  } finally {
    await f.dispose();
  }
});

test("batch failure rolls back admission, proof consumption and resource writes", async () => {
  const f = await fixture();
  try {
    await f.owner("alice");
    await run(
      f.store.createProof({
        tokenHash: "conflict",
        accessIssuer: "https://issuer",
        accessSub: "new",
        email: "x",
        expiresAt: now + HOUR,
      }),
    );
    assert.equal(
      await outcome(f.store.completeOnboarding("conflict", "new", "alice", now)),
      "unavailable",
    );
    assert.equal(await f.count("SELECT used AS count FROM quota_windows WHERE kind='account'"), 1);
    assert.equal(
      await f.count(
        "SELECT count(*) AS count FROM onboarding_proofs WHERE token_hash='conflict' AND consumed_user_id IS NOT NULL",
      ),
      0,
    );
    await run(f.store.reserveRepository(f.repository("alice", 0), now));
    assert.equal(
      await outcome(
        f.store.reserveRepository({ ...f.repository("alice", 1), id: "alice-r0" }, now),
      ),
      "unavailable",
    );
    assert.equal(
      await f.count("SELECT used AS count FROM quota_windows WHERE kind='repository'"),
      1,
    );
    await run(f.store.issueCredential(f.credential("alice", 0), now));
    assert.equal(
      await outcome(
        f.store.issueCredential({ ...f.credential("alice", 1), tokenHash: "hash-alice-0" }, now),
      ),
      "unavailable",
    );
    assert.equal(
      await f.count("SELECT used AS count FROM quota_windows WHERE kind='credential'"),
      1,
    );
  } finally {
    await f.dispose();
  }
});

test("repository reservations enforce concurrent quotas and replay without releasing uncertain capacity", async () => {
  const f = await fixture();
  try {
    await f.owner("alice");
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        outcome(f.store.reserveRepository(f.repository("alice", i), now)),
      ),
    );
    assert.equal(results.filter((r) => r === "ok").length, 5);
    assert.equal(results.filter((r) => r === "repository_rate").length, 3);
    const index = results.indexOf("ok");
    const input = f.repository("alice", index);
    const replay = await run(
      f.store.reserveRepository({ ...input, id: "new-id", artifactName: "new-mapping" }, now),
    );
    assert.equal(replay.created, false);
    assert.equal(replay.repository.artifactName, input.artifactName);
    assert.equal(
      await outcome(f.store.reserveRepository({ ...input, visibility: "public" }, now)),
      "conflict",
    );
    await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        run(f.store.reserveRepository(f.repository("alice", i + 10), now + HOUR)),
      ),
    );
    assert.equal(
      await outcome(f.store.reserveRepository(f.repository("alice", 30), now + 2 * HOUR)),
      "repository_owner",
    );
    assert.equal(
      await run(f.store.releaseConfirmedAbsent("alice", input.id, input.artifactName)),
      false,
    );
    assert.equal(
      await run(f.store.markRepository("mallory", input.id, input.artifactName, "ready")),
      false,
    );
    await run(f.store.markRepository("alice", input.id, input.artifactName, "failed"));
    assert.equal(
      await outcome(f.store.reserveRepository(f.repository("alice", 30), now + 2 * HOUR)),
      "repository_owner",
    );
    assert.equal(await run(f.store.releaseConfirmedAbsent("alice", input.id, "wrong")), false);
    assert.equal(
      await run(f.store.releaseConfirmedAbsent("alice", input.id, input.artifactName)),
      true,
    );
    const beforeReplay = await f.count(
      "SELECT sum(used) AS count FROM quota_windows WHERE kind='repository'",
    );
    const terminalReplays = await Promise.all(
      Array.from({ length: 8 }, () =>
        outcome(
          f.store.reserveRepository(
            { ...input, id: "replacement", artifactName: "replacement" },
            now + 2 * HOUR,
          ),
        ),
      ),
    );
    assert.ok(terminalReplays.every((result) => result === "released"));
    assert.equal(
      await f.count("SELECT sum(used) AS count FROM quota_windows WHERE kind='repository'"),
      beforeReplay,
    );
    assert.equal(await f.count("SELECT count(*) AS count FROM repos WHERE id='replacement'"), 0);
    assert.equal(
      await outcome(f.store.reserveRepository(f.repository("alice", 30), now + HOUR)),
      "repository_rate",
    );
    assert.equal(
      await outcome(f.store.reserveRepository(f.repository("alice", 30), now + 2 * HOUR)),
      "ok",
    );
  } finally {
    await f.dispose();
  }
});

test("installation reservation limit is enforced across owners", async () => {
  const f = await fixture();
  try {
    await f.owner("alice");
    await f.owner("bob");
    await f.db.batch(
      Array.from({ length: 100 }, (_, i) =>
        f.db
          .prepare("INSERT INTO repos(id,owner_id,name,artifact_name) VALUES(?, 'alice', ?, ?)")
          .bind(`seed-${i}`, `seed-${i}`, `seed-${i}`),
      ),
    );
    assert.equal(
      await outcome(f.store.reserveRepository(f.repository("bob", 0), now)),
      "repository_installation",
    );
    assert.equal(await f.count("SELECT count(*) AS count FROM repos"), 100);
  } finally {
    await f.dispose();
  }
});

test("concurrent reservations cross the tenth owner slot exactly once and retain failed capacity", async () => {
  const f = await fixture();
  try {
    await f.owner("alice");
    for (let i = 0; i < 9; i++)
      await run(
        f.store.reserveRepository(f.repository("alice", i), now + Math.floor(i / 5) * HOUR),
      );
    const time = now + 2 * HOUR;
    const inputs = Array.from({ length: 8 }, (_, i) => f.repository("alice", 20 + i));
    const results = await Promise.all(
      inputs.map((input) => outcome(f.store.reserveRepository(input, time))),
    );
    assert.equal(results.filter((r) => r === "ok").length, 1);
    assert.equal(results.filter((r) => r === "repository_owner").length, 7);
    const winner = inputs[results.indexOf("ok")];
    await run(f.store.markRepository("alice", winner.id, winner.artifactName, "failed"));
    const replay = await run(f.store.reserveRepository(winner, time));
    assert.equal(replay.created, false);
    assert.equal(replay.repository.id, winner.id);
    assert.equal(replay.repository.status, "failed");
    assert.equal(
      await outcome(f.store.reserveRepository(f.repository("alice", 40), time)),
      "repository_owner",
    );
    assert.equal(await f.count("SELECT count(*) AS count FROM repos"), 10);
    assert.equal(
      await f.count("SELECT sum(used) AS count FROM quota_windows WHERE kind='repository'"),
      10,
    );
  } finally {
    await f.dispose();
  }
});

test("cross-owner contenders admit only installation slot 100; confirmed absence frees capacity but never refunds admission", async () => {
  const f = await fixture();
  try {
    await f.owner("alice");
    await f.owner("bob");
    // Seed only temporary D1: 11 owners with nine reservations each, no provider allocation.
    await f.db.batch(
      Array.from({ length: 11 }, (_, i) =>
        f.db
          .prepare(
            "INSERT INTO users(id,access_issuer,access_sub,username,email) VALUES(?, 'https://issuer.invalid', ?, ?, 'seed@example.invalid')",
          )
          .bind(`seed-owner-${i}`, `seed-owner-${i}`, `seed-owner-${i}`),
      ),
    );
    await f.db.batch(
      Array.from({ length: 99 }, (_, i) =>
        f.db
          .prepare(
            "INSERT INTO repos(id,owner_id,name,artifact_name,status) VALUES(?,?,?,?, 'creating')",
          )
          .bind(`seed-${i}`, `seed-owner-${Math.floor(i / 9)}`, `seed-${i}`, `opaque-seed-${i}`),
      ),
    );
    const inputs = Array.from({ length: 8 }, (_, i) => f.repository(i % 2 ? "alice" : "bob", i));
    const results = await Promise.all(
      inputs.map((input) => outcome(f.store.reserveRepository(input, now))),
    );
    assert.equal(results.filter((r) => r === "ok").length, 1);
    assert.equal(results.filter((r) => r === "repository_installation").length, 7);
    const winner = inputs[results.indexOf("ok")];
    await run(f.store.markRepository(winner.ownerId, winner.id, winner.artifactName, "failed"));
    const replays = await Promise.all(
      Array.from({ length: 8 }, () => run(f.store.reserveRepository(winner, now))),
    );
    assert.ok(replays.every((r) => !r.created && r.repository.id === winner.id));
    const denied = inputs[results.indexOf("repository_installation")];
    assert.equal(await outcome(f.store.reserveRepository(denied, now)), "repository_installation");
    assert.equal(await f.count("SELECT count(*) AS count FROM repos"), 100);
    assert.equal(
      await f.count("SELECT sum(used) AS count FROM quota_windows WHERE kind='repository'"),
      1,
    );
    assert.equal(
      await run(f.store.releaseConfirmedAbsent(winner.ownerId, winner.id, winner.artifactName)),
      true,
    );
    assert.equal(await outcome(f.store.reserveRepository(winner, now)), "released");
    assert.equal(
      await f.count("SELECT sum(used) AS count FROM quota_windows WHERE kind='repository'"),
      1,
    );
    assert.equal(await outcome(f.store.reserveRepository(denied, now)), "ok");
    assert.equal(await f.count("SELECT count(*) AS count FROM repos"), 100);
    assert.equal(
      await f.count("SELECT sum(used) AS count FROM quota_windows WHERE kind='repository'"),
      2,
    );
  } finally {
    await f.dispose();
  }
});

test("credentials have owner-bound one-time issuance, fixed expiry and durable revocation", async () => {
  const f = await fixture();
  try {
    await f.owner("alice");
    await f.owner("bob");
    const input = f.credential("alice", 0);
    const issued = await Promise.all(
      Array.from({ length: 8 }, () => run(f.store.issueCredential(input, now))),
    );
    assert.equal(issued.filter((r) => r.created).length, 1);
    assert.equal(issued[0].credential.expiresAt, now + CREDENTIAL_LIFETIME);
    assert.ok(!("tokenHash" in issued[0].credential));
    const remaining = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        outcome(f.store.issueCredential(f.credential("alice", i + 1), now)),
      ),
    );
    assert.equal(remaining.filter((r) => r === "ok").length, 9);
    assert.equal(
      await f.count("SELECT used AS count FROM quota_windows WHERE kind='credential'"),
      10,
    );
    assert.equal((await run(f.store.credential("alice", input.tokenHash, now)))?.id, "alice");
    assert.equal(await run(f.store.credential("bob", input.tokenHash, now)), undefined);
    await run(f.store.revokeCredential("bob", input.id, now));
    assert.ok(await run(f.store.credential("alice", input.tokenHash, now)));
    await run(f.store.revokeCredential("alice", input.id, now));
    assert.equal(await run(f.store.credential("alice", input.tokenHash, now)), undefined);
    assert.equal((await run(f.store.issueCredential(input, now))).created, false);
    const all = await run(f.store.credentials("alice", now));
    await Promise.all(all.map((c) => run(f.store.revokeCredential("alice", c.id, now))));
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        run(f.store.issueCredential(f.credential("alice", i + 20), now)),
      ),
    );
    await run(f.store.revokeCredential("alice", "alice-t20", now));
    assert.equal(
      await outcome(f.store.issueCredential(f.credential("alice", 40), now)),
      "credential_rate",
    );
    assert.equal(
      await run(f.store.credential("alice", "hash-alice-21", now + CREDENTIAL_LIFETIME)),
      undefined,
    );
    assert.equal(
      await outcome(f.store.issueCredential(f.credential("alice", 40), now + CREDENTIAL_LIFETIME)),
      "ok",
    );
    assert.equal(await outcome(f.store.issueCredential(f.credential("bob", 0), now)), "ok");
    assert.ok((await run(f.store.credentials("alice", now))).every((c) => !("tokenHash" in c)));
  } finally {
    await f.dispose();
  }
});

test("sessions fail closed, expire without sliding renewal, and do not revoke Git credentials", async () => {
  const f = await fixture();
  try {
    await f.owner("alice");
    await run(f.store.createSession("alice", "session", now));
    await run(f.store.issueCredential(f.credential("alice", 0), now));
    const user = await run(
      Effect.gen(function* () {
        return yield* (yield* Persistence).session("session", now + SESSION_LIFETIME - 1);
      }).pipe(Effect.provide(Persistence.layer(f.db))),
    );
    assert.equal(user?.id, "alice");
    assert.equal(await run(f.store.session("session", now + SESSION_LIFETIME)), undefined);
    await run(f.store.revokeSession("session", now));
    assert.equal(await run(f.store.session("session", now)), undefined);
    assert.ok(await run(f.store.credential("alice", "hash-alice-0", now)));
    await f.db
      .prepare(
        "INSERT INTO users(id,access_sub,username,email) VALUES('legacy','legacy','legacy','legacy')",
      )
      .run();
    assert.equal(await outcome(f.store.createSession("legacy", "legacy", now)), "not_found");
    await f.db.prepare("DROP TABLE sessions").run();
    assert.equal(await outcome(f.store.session("anything", now)), "unavailable");
    assert.equal(await outcome(f.store.revokeSession("anything", now)), "unavailable");
  } finally {
    await f.dispose();
  }
});

test("repository reads enforce readiness and visibility; initialization cannot be stolen by time or stale operations", async () => {
  const f = await fixture();
  try {
    await f.owner("alice");
    const input = f.repository("alice", 0);
    await run(f.store.reserveRepository(input, now));
    const visible = (viewer: Option.Option<string>) =>
      run(
        Effect.gen(function* () {
          return yield* (yield* RepositoryStore).findVisible("alice", input.name, viewer);
        }).pipe(Effect.provide(RepositoryStore.layer(f.db))),
      );
    assert.ok(Option.isNone(await visible(Option.some("alice"))));
    await run(f.store.markRepository("alice", input.id, input.artifactName, "ready"));
    assert.ok(Option.isNone(await visible(Option.none())));
    assert.ok(Option.isNone(await visible(Option.some("bob"))));
    assert.ok(Option.isSome(await visible(Option.some("alice"))));
    const claims = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        run(f.store.claimInitialization(input.id, `operation-${i}`, "[]", now)),
      ),
    );
    assert.equal(claims.filter((r) => r.claimed).length, 1);
    const operation = claims.find((r) => r.claimed)?.record?.operationId;
    assert.ok(operation);
    await run(f.store.uncertainInitialization(input.id, operation, "interrupted"));
    assert.equal(
      (await run(f.store.claimInitialization(input.id, "steal", "[]", now + 100 * HOUR))).claimed,
      false,
    );
    assert.equal(
      await run(f.store.finishInitialization(input.id, "stale", "wrong", "unconfirmed")),
      false,
    );
    assert.equal(
      await run(
        f.store.finishInitialization(input.id, operation, null, "confirmed no accepted branches"),
      ),
      true,
    );
    assert.equal(
      (await run(f.store.claimInitialization(input.id, "next", "[]", now + HOUR))).claimed,
      true,
    );
    assert.equal(
      await run(f.store.finishInitialization(input.id, "next", "main", "accepted main")),
      true,
    );
    assert.equal(
      (await run(f.store.claimInitialization(input.id, "later", "[]", now + 2 * HOUR))).claimed,
      false,
    );
    assert.equal(
      await run(f.store.markRepository("alice", input.id, input.artifactName, "failed")),
      false,
    );
    assert.equal(
      await run(f.store.releaseConfirmedAbsent("alice", input.id, input.artifactName)),
      false,
    );
    assert.equal((await run(f.store.repositoryForOwner("alice", input.id)))?.defaultBranch, "main");
    assert.equal(await run(f.store.repositoryForOwner("bob", input.id)), undefined);
  } finally {
    await f.dispose();
  }
});

test("competing names retain correctable proofs and repeated reservations retain one mapping", async () => {
  const f = await fixture();
  try {
    await Promise.all(
      ["first", "second"].map((id) =>
        run(
          f.store.createProof({
            tokenHash: id,
            accessIssuer: "https://issuer",
            accessSub: id,
            email: "x",
            expiresAt: now + HOUR,
          }),
        ),
      ),
    );
    const results = await Promise.all(
      ["first", "second"].map((id) =>
        outcome(f.store.completeOnboarding(id, "shared-name", id, now)),
      ),
    );
    assert.deepEqual([...results].sort(), ["conflict", "ok"]);
    const loser = ["first", "second"][results.indexOf("conflict")];
    assert.equal(await f.count("SELECT used AS count FROM quota_windows WHERE kind='account'"), 1);
    assert.equal(
      await outcome(f.store.completeOnboarding(loser, "another-name", loser, now)),
      "ok",
    );
    const input = f.repository(loser, 0);
    const reservations = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        run(
          f.store.reserveRepository(
            { ...input, id: `candidate-${i}`, artifactName: `mapping-${i}` },
            now,
          ),
        ),
      ),
    );
    assert.equal(reservations.filter((r) => r.created).length, 1);
    assert.equal(new Set(reservations.map((r) => r.repository.artifactName)).size, 1);
    assert.equal(
      await f.count("SELECT used AS count FROM quota_windows WHERE kind='repository'"),
      1,
    );
  } finally {
    await f.dispose();
  }
});

test("terminal replay stays terminal after a new request reuses the released name", async () => {
  const f = await fixture();
  try {
    await f.owner("alice");
    const original = f.repository("alice", 0);
    await run(f.store.reserveRepository(original, now));
    await run(f.store.markRepository("alice", original.id, original.artifactName, "failed"));
    await run(f.store.releaseConfirmedAbsent("alice", original.id, original.artifactName));
    const replacement = { ...f.repository("alice", 1), name: original.name };
    await run(f.store.reserveRepository(replacement, now));
    assert.equal(await outcome(f.store.reserveRepository(original, now)), "released");
    assert.equal(
      await f.count("SELECT used AS count FROM quota_windows WHERE kind='repository'"),
      2,
    );
    assert.equal(
      (await run(f.store.repositoryForOwner("alice", replacement.id)))?.artifactName,
      replacement.artifactName,
    );
  } finally {
    await f.dispose();
  }
});
