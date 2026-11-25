import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { hash } from "../../src/modules/auth/server/security";
import {
  CREDENTIAL_LIFETIME,
  HOUR,
  makePersistence,
  PersistenceError,
} from "../../src/modules/database/persistence";
import { type GitCredentialIssue, makeGitCredentials } from "../../src/modules/git/credentials";
import { localD1 } from "./local-d1";

const now = 1_800_000_000_000;
const run = Effect.runPromise;
const basic = (username: string, secret: string) => `Basic ${btoa(`${username}:${secret}`)}`;
const outcome = <A, E>(effect: Effect.Effect<A, E>) =>
  run(effect.pipe(Effect.match({ onSuccess: () => "ok" as const, onFailure: (error) => error })));
function fresh(result: GitCredentialIssue) {
  assert.equal(result.created, true);
  assert.ok("secret" in result);
  return result;
}
async function fixture() {
  const local = await localD1();
  await local.migrate();
  const persistence = makePersistence(local.db);
  let time = now;
  const service = makeGitCredentials(persistence, () => time);
  for (const username of ["alice", "bob"]) {
    await run(
      persistence.createProof({
        tokenHash: `proof-${username}`,
        accessIssuer: "https://team.cloudflareaccess.com",
        accessSub: `subject-${username}`,
        email: `${username}@example.invalid`,
        expiresAt: now + HOUR,
      }),
    );
    await run(persistence.completeOnboarding(`proof-${username}`, username, `id-${username}`, now));
  }
  const count = async (sql: string) => (await local.db.prepare(sql).first<number>("count")) ?? 0;
  return {
    ...local,
    persistence,
    service,
    count,
    setTime: (value: number) => {
      time = value;
    },
  };
}

test("concurrent same-key issuance returns exactly one secret, one durable hash, and one quota charge", async () => {
  const f = await fixture();
  try {
    const results = await Promise.all(
      Array.from({ length: 12 }, () => run(f.service.issue("id-alice", "same"))),
    );
    const created = results.filter((result) => result.created);
    assert.equal(created.length, 1);
    const issued = fresh(created[0]);
    assert.match(issued.secret, /^sr_[a-f0-9]{64}$/);
    assert.equal(issued.credential.expiresAt, now + CREDENTIAL_LIFETIME);
    assert.equal(new Set(results.map((result) => result.credential.id)).size, 1);
    assert.ok(results.filter((result) => !result.created).every((result) => !("secret" in result)));
    const stored = await f.db
      .prepare("SELECT token_hash AS digest FROM tokens")
      .first<{ digest: string }>();
    assert.equal(stored?.digest, await hash(issued.secret));
    assert.notEqual(stored?.digest, issued.secret);
    assert.equal(await f.count("SELECT count(*) AS count FROM tokens"), 1);
    assert.equal(
      await f.count("SELECT used AS count FROM quota_windows WHERE kind='credential'"),
      1,
    );
    assert.deepEqual(await run(f.service.authenticate(basic("ALICE", issued.secret))), {
      kind: "valid",
      userId: "id-alice",
      username: "alice",
    });
    assert.deepEqual(await run(f.service.authenticate(basic("bob", issued.secret))), {
      kind: "invalid",
    });
    assert.deepEqual(await run(f.service.authenticate(basic("alice", `sr_${"0".repeat(64)}`))), {
      kind: "invalid",
    });
    const other = fresh(await run(f.service.issue("id-bob", "same")));
    assert.notEqual(other.credential.id, issued.credential.id);
    assert.notEqual(other.secret, issued.secret);
    const list = await run(f.service.list("id-alice"));
    assert.equal(list.length, 1);
    assert.deepEqual(Object.keys(list[0]).sort(), [
      "createdAt",
      "expiresAt",
      "id",
      "name",
      "revokedAt",
    ]);
    assert.ok(!JSON.stringify(list).includes(issued.secret));
    f.setTime(now + CREDENTIAL_LIFETIME);
    const replay = await run(f.service.issue("id-alice", "same"));
    assert.equal(replay.created, false);
    assert.ok(!("secret" in replay));
    assert.equal(
      await f.count(
        "SELECT sum(used) AS count FROM quota_windows WHERE kind='credential' AND scope='id-alice'",
      ),
      1,
    );
  } finally {
    await f.dispose();
  }
});

test("concurrent distinct requests enforce 10 active and 20 issuances per UTC hour without double charging retries", async () => {
  const f = await fixture();
  try {
    const attempts = await Promise.all(
      Array.from({ length: 16 }, (_, i) => outcome(f.service.issue("id-alice", `request-${i}`))),
    );
    assert.equal(attempts.filter((result) => result === "ok").length, 10);
    assert.equal(
      attempts.filter(
        (result) => result !== "ok" && "reason" in result && result.reason === "credential_active",
      ).length,
      6,
    );
    let list = await run(f.service.list("id-alice"));
    const replayKey = `request-${attempts.indexOf("ok")}`;
    assert.equal((await run(f.service.issue("id-alice", replayKey))).created, false);
    await Promise.all(list.map((credential) => run(f.service.revoke("id-alice", credential.id))));
    await Promise.all(
      Array.from({ length: 10 }, (_, i) => run(f.service.issue("id-alice", `next-${i}`))),
    );
    list = await run(f.service.list("id-alice"));
    await Promise.all(list.map((credential) => run(f.service.revoke("id-alice", credential.id))));
    const denied = await outcome(f.service.issue("id-alice", "over-hour"));
    assert.ok(denied !== "ok" && "reason" in denied && denied.reason === "credential_rate");
    assert.equal((await run(f.service.issue("id-alice", replayKey))).created, false);
    assert.equal(
      await f.count(
        "SELECT used AS count FROM quota_windows WHERE kind='credential' AND scope='id-alice'",
      ),
      20,
    );
    // Exactly the next UTC hour, not a rolling hour since the first issue.
    f.setTime((Math.floor(now / HOUR) + 1) * HOUR);
    assert.equal((await run(f.service.issue("id-alice", "over-hour"))).created, true);
    assert.equal((await run(f.service.issue("id-bob", "over-hour"))).created, true);
  } finally {
    await f.dispose();
  }
});

test("revocation is durable/idempotent/owner-bound; expiry is exact and browser logout is independent", async () => {
  const f = await fixture();
  try {
    const issued = fresh(await run(f.service.issue("id-alice", "lifecycle")));
    const header = basic("alice", issued.secret);
    await run(f.persistence.createSession("id-alice", "browser-session", now));
    await run(f.persistence.revokeSession("browser-session", now));
    assert.equal((await run(f.service.authenticate(header))).kind, "valid");
    await run(f.service.revoke("id-bob", issued.credential.id));
    assert.equal((await run(f.service.authenticate(header))).kind, "valid");
    assert.equal((await run(f.service.list("id-bob"))).length, 0);
    f.setTime(now + CREDENTIAL_LIFETIME - 1);
    assert.equal((await run(f.service.authenticate(header))).kind, "valid");
    f.setTime(now + CREDENTIAL_LIFETIME);
    assert.deepEqual(await run(f.service.authenticate(header)), { kind: "invalid" });
    f.setTime(now + 1);
    await run(f.service.revoke("id-alice", issued.credential.id));
    f.setTime(now + 2);
    await run(f.service.revoke("id-alice", issued.credential.id));
    assert.equal((await run(f.service.list("id-alice")))[0].revokedAt, now + 1);
    assert.equal((await run(f.service.authenticate(header))).kind, "invalid");
    assert.equal((await run(f.service.issue("id-alice", "lifecycle"))).created, false);
    await run(f.service.revoke("id-alice", "missing"));
    await f.db
      .prepare(
        "INSERT INTO users(id,access_sub,username,email) VALUES('legacy','legacy','legacy','private')",
      )
      .run();
    const legacy = await outcome(f.service.issue("legacy", "request"));
    assert.ok(legacy !== "ok" && "reason" in legacy && legacy.reason === "not_found");
    const legacySecret = `sr_${"b".repeat(64)}`;
    await f.db
      .prepare(
        "INSERT INTO tokens(id,user_id,name,token_hash,expires_at,request_key) VALUES('legacy-token-2','legacy','Git HTTPS',?,?, 'legacy-key-2')",
      )
      .bind(await hash(legacySecret), now + CREDENTIAL_LIFETIME)
      .run();
    assert.equal(
      (await run(f.service.authenticate(basic("legacy", legacySecret)))).kind,
      "invalid",
    );
  } finally {
    await f.dispose();
  }
});

test("credential listings remain safe, owner-isolated and bounded at 50 history records", async () => {
  const f = await fixture();
  try {
    for (let i = 0; i < 55; i++) {
      f.setTime(now + i * HOUR);
      const issued = fresh(await run(f.service.issue("id-alice", `history-${i}`)));
      await run(f.service.revoke("id-alice", issued.credential.id));
    }
    const active = fresh(await run(f.service.issue("id-alice", "active")));
    const list = await run(f.service.list("id-alice"));
    assert.equal(list.length, 50);
    assert.equal(list[0].id, active.credential.id);
    assert.equal(list[0].revokedAt, null);
    assert.ok(
      list.every((row) => !("tokenHash" in row) && !("secret" in row) && !("userId" in row)),
    );
    assert.deepEqual(await run(f.service.list("id-bob")), []);
  } finally {
    await f.dispose();
  }
});

test("D1 outage is unavailable, not an invalid credential or acknowledged mutation", async () => {
  const f = await fixture();
  try {
    const issued = fresh(await run(f.service.issue("id-alice", "before-outage")));
    await f.db.prepare("DROP TABLE tokens").run();
    for (const effect of [
      f.service.authenticate(basic("alice", issued.secret)),
      f.service.issue("id-alice", "failed"),
      f.service.list("id-alice"),
      f.service.revoke("id-alice", issued.credential.id),
    ]) {
      const result = await outcome(effect);
      assert.ok(result !== "ok" && result._tag === "GitCredentialUnavailable");
    }
    assert.deepEqual(await run(f.service.authenticate("Basic malformed")), { kind: "invalid" });
    assert.deepEqual(await run(f.service.authenticate(null)), { kind: "none" });
  } finally {
    await f.dispose();
  }
});

test("lost issuance acknowledgement leaves one record and replay cannot reveal its secret", async () => {
  const f = await fixture();
  try {
    const failing = makeGitCredentials(
      {
        ...f.persistence,
        issueCredential: (input, time) =>
          f.persistence
            .issueCredential(input, time)
            .pipe(
              Effect.flatMap(() => Effect.fail(new PersistenceError({ reason: "unavailable" }))),
            ),
      },
      () => now,
    );
    const failed = await outcome(failing.issue("id-alice", "lost-ack"));
    assert.ok(failed !== "ok" && failed._tag === "GitCredentialUnavailable");
    assert.ok(!("secret" in failed));
    const list = await run(f.service.list("id-alice"));
    assert.equal(list.length, 1);
    const replay = await run(f.service.issue("id-alice", "lost-ack"));
    assert.deepEqual(replay, { created: false, credential: list[0] });
    assert.equal(
      await f.count(
        "SELECT used AS count FROM quota_windows WHERE kind='credential' AND scope='id-alice'",
      ),
      1,
    );
    await run(f.service.revoke("id-alice", list[0].id));
    assert.equal((await run(f.service.list("id-alice")))[0].revokedAt, now);
  } finally {
    await f.dispose();
  }
});

test("concurrent hourly contenders charge slot 20 once; revocation and replay do not refund it", async () => {
  const f = await fixture();
  try {
    await f.db
      .prepare(
        "INSERT INTO quota_windows(kind,scope,hour,used) VALUES('credential','id-alice',?,19)",
      )
      .bind(Math.floor(now / HOUR))
      .run();
    const attempts = await Promise.all(
      Array.from({ length: 8 }, (_, i) => outcome(f.service.issue("id-alice", `hour-race-${i}`))),
    );
    assert.equal(attempts.filter((r) => r === "ok").length, 1);
    assert.equal(
      attempts.filter((r) => r !== "ok" && "reason" in r && r.reason === "credential_rate").length,
      7,
    );
    const list = await run(f.service.list("id-alice"));
    assert.equal(list.length, 1);
    const key = `hour-race-${attempts.indexOf("ok")}`;
    await run(f.service.revoke("id-alice", list[0].id));
    const replays = await Promise.all(
      Array.from({ length: 8 }, () => run(f.service.issue("id-alice", key))),
    );
    assert.ok(
      replays.every((r) => !r.created && !("secret" in r) && r.credential.id === list[0].id),
    );
    const denied = await outcome(f.service.issue("id-alice", "after-revocation"));
    assert.ok(denied !== "ok" && "reason" in denied && denied.reason === "credential_rate");
    assert.equal(
      await f.count(
        "SELECT used AS count FROM quota_windows WHERE kind='credential' AND scope='id-alice'",
      ),
      20,
    );
    assert.equal(await f.count("SELECT count(*) AS count FROM tokens WHERE user_id='id-alice'"), 1);
    f.setTime((Math.floor(now / HOUR) + 1) * HOUR);
    assert.equal((await run(f.service.issue("id-alice", "after-revocation"))).created, true);
    assert.equal(
      await f.count(
        "SELECT sum(used) AS count FROM quota_windows WHERE kind='credential' AND scope='id-alice'",
      ),
      21,
    );
  } finally {
    await f.dispose();
  }
});
