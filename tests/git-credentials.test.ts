import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Layer } from "effect";
import { hash } from "../src/modules/auth/server/security";
import { Persistence, PersistenceError } from "../src/modules/database/persistence";
import {
  type GitCredentialPersistence,
  GitCredentials,
  makeGitCredentials,
} from "../src/modules/git/credentials";

const now = 1_800_000_000_000;
const secret = `sr_${"a".repeat(64)}`;
const basic = (username = "alice", token = secret) => `Basic ${btoa(`${username}:${token}`)}`;
const metadata = {
  id: "id-1",
  name: "Git HTTPS",
  createdAt: new Date(now).toISOString(),
  expiresAt: now + 1000,
  revokedAt: null,
};
const user = {
  id: "owner-id",
  username: "alice",
  email: "private@example.invalid",
  accessSub: "private-subject",
  accessIssuer: "https://access.example.invalid",
  createdAt: new Date(now).toISOString(),
};
const run = Effect.runPromise;
const failure = <A, E>(effect: Effect.Effect<A, E>) =>
  run(effect.pipe(Effect.match({ onSuccess: () => undefined, onFailure: (error) => error })));
async function failureReason<A>(effect: Effect.Effect<A, { _tag: string }>) {
  const error = await failure(effect);
  return error && "reason" in error ? error.reason : undefined;
}
function stub(overrides: Partial<GitCredentialPersistence> = {}): GitCredentialPersistence {
  return {
    issueCredential: () => Effect.succeed({ created: true, credential: metadata }),
    credentials: () => Effect.succeed([metadata]),
    credential: () => Effect.succeed(user),
    revokeCredential: () => Effect.void,
    ...overrides,
  };
}

test("only absent authorization is none; valid Basic yields only a minimal principal", async () => {
  const lookups: unknown[] = [];
  const service = makeGitCredentials(
    stub({
      credential: (username, tokenHash, time) => {
        lookups.push([username, tokenHash, time]);
        return Effect.succeed(user);
      },
    }),
    () => now,
  );
  assert.deepEqual(await run(service.authenticate(null)), { kind: "none" });
  for (const scheme of ["Basic", "basic", "BASIC", "bAsIc"]) {
    assert.deepEqual(
      await run(service.authenticate(basic("ALIce").replace("Basic ", `${scheme}  `))),
      {
        kind: "valid",
        userId: "owner-id",
        username: "alice",
      },
    );
  }
  const digest = await hash(secret);
  assert.deepEqual(
    lookups,
    Array.from({ length: 4 }, () => ["alice", digest, now]),
  );
});

test("malformed Basic, controls, combined headers, noncanonical base64 and invalid usernames never query D1", async () => {
  let calls = 0;
  const service = makeGitCredentials(
    stub({
      credential: () => {
        calls++;
        return Effect.succeed(user);
      },
    }),
  );
  const encoded = btoa(`alice:${secret}`);
  // This pair has padding; changing unused bits must not pass merely because atob decodes it.
  const padded = btoa(`alice:${secret}`);
  const noncanonical = `${padded.slice(0, -3)}${String.fromCharCode(padded.charCodeAt(padded.length - 3) + 1)}==`;
  const malformed = [
    "",
    " ",
    "Basic",
    "Basic ",
    "Bearer token",
    "Digest token",
    "Basic !!!",
    "Basic YQ==",
    `Basic ${encoded.slice(0, -1)}`,
    `Basic ${encoded}=`,
    `Basic ${encoded} `,
    `Basic ${encoded}\n`,
    `Basic ${encoded}\r\n`,
    `Basic\t${encoded}`,
    `Basic ${encoded.slice(0, 5)} ${encoded.slice(5)}`,
    `Basic ${noncanonical}`,
    `${basic()}, ${basic()}`,
    `${basic()}\nAuthorization: ${basic()}`,
    `Basic ${"A".repeat(600)}`,
    `Basic ${btoa("alice")}`,
    ...[
      "al",
      "-alice",
      "alice-",
      "alice_",
      "a".repeat(40),
      " alice",
      "alice ",
      "alice\n",
      "alice\r",
      "ali\0ce",
      "álîce",
      "a:lice",
    ].map((name) => basic(name)),
    ...[
      "",
      "a".repeat(64),
      `sr_${"A".repeat(64)}`,
      `${secret}\n`,
      `${secret}\r`,
      `${secret}:x`,
      `${secret}\0`,
      `${secret} `,
      secret.slice(0, -1),
    ].map((value) => basic("alice", value)),
    `Basic ${btoa(`alice\x7f:${secret}`)}`,
    `Basic ${btoa(`alice:${secret}\x01`)}`,
  ];
  for (const value of malformed) {
    assert.deepEqual(
      await run(service.authenticate(value)),
      { kind: "invalid" },
      JSON.stringify(value),
    );
  }
  assert.equal(calls, 0);
});

test("unknown credentials are invalid, but well-formed lookup outages remain typed unavailable", async () => {
  assert.deepEqual(
    await run(
      makeGitCredentials(stub({ credential: () => Effect.succeed(undefined) })).authenticate(
        basic(),
      ),
    ),
    { kind: "invalid" },
  );
  const service = makeGitCredentials(
    stub({ credential: () => Effect.fail(new PersistenceError({ reason: "unavailable" })) }),
  );
  assert.equal((await failure(service.authenticate(basic())))?._tag, "GitCredentialUnavailable");
  assert.deepEqual(await run(service.authenticate("Bearer invalid")), { kind: "invalid" });
});

test("issuance returns cryptographic material only after acknowledgement and stores only its digest", async () => {
  const inputs: Parameters<GitCredentialPersistence["issueCredential"]>[0][] = [];
  let acknowledged = false;
  const service = makeGitCredentials(
    stub({
      issueCredential: (input, time) => {
        assert.equal(time, now);
        inputs.push(input);
        return Effect.sync(() => {
          acknowledged = true;
          return { created: true, credential: metadata };
        });
      },
    }),
    () => now,
  );
  const first = await run(service.issue("owner-id", "request-1"));
  assert.equal(acknowledged, true);
  assert.equal(first.created, true);
  assert.ok("secret" in first);
  assert.match(first.secret, /^sr_[a-f0-9]{64}$/);
  assert.equal(inputs[0].tokenHash, await hash(first.secret));
  assert.notEqual(inputs[0].tokenHash, first.secret);
  assert.equal(inputs[0].userId, "owner-id");
  assert.equal(inputs[0].name, "Git HTTPS");
  assert.equal(inputs[0].requestKey, "request-1");
  assert.ok(!JSON.stringify(inputs[0]).includes(first.secret));
  const second = await run(service.issue("owner-id", "request-2"));
  assert.ok("secret" in second);
  assert.notEqual(first.secret, second.secret);
  assert.notEqual(inputs[0].id, inputs[1].id);
});

test("replays never redisplay secrets; quotas and mutation outages stay typed", async () => {
  const replay = await run(
    makeGitCredentials(
      stub({ issueCredential: () => Effect.succeed({ created: false, credential: metadata }) }),
    ).issue("owner-id", "same"),
  );
  assert.deepEqual(replay, { created: false, credential: metadata });
  for (const reason of ["credential_active", "credential_rate", "unavailable"] as const) {
    const service = makeGitCredentials(
      stub({ issueCredential: () => Effect.fail(new PersistenceError({ reason })) }),
    );
    const error = await failure(service.issue("owner-id", "request"));
    assert.equal(
      error?._tag,
      reason === "unavailable" ? "GitCredentialUnavailable" : "GitCredentialError",
    );
    assert.ok(error && !("secret" in error));
    if (error && "reason" in error) assert.equal(error.reason, reason);
  }
  const service = makeGitCredentials(
    stub({
      credentials: () => Effect.fail(new PersistenceError({ reason: "unavailable" })),
      revokeCredential: () => Effect.fail(new PersistenceError({ reason: "unavailable" })),
    }),
  );
  assert.equal((await failure(service.list("owner-id")))?._tag, "GitCredentialUnavailable");
  assert.equal(
    (await failure(service.revoke("owner-id", "id-1")))?._tag,
    "GitCredentialUnavailable",
  );
});

test("management requires trusted owner and validates bounded request identifiers before persistence", async () => {
  let calls = 0;
  const service = makeGitCredentials(
    stub({
      issueCredential: () => {
        calls++;
        return Effect.succeed({ created: true, credential: metadata });
      },
      credentials: () => {
        calls++;
        return Effect.succeed([]);
      },
      revokeCredential: () => {
        calls++;
        return Effect.void;
      },
    }),
  );
  for (const owner of [undefined, ""]) {
    assert.equal(await failureReason(service.issue(owner, "request")), "unauthorized");
    assert.equal(await failureReason(service.list(owner)), "unauthorized");
    assert.equal(await failureReason(service.revoke(owner, "id")), "unauthorized");
  }
  for (const value of [undefined, null, {}, 1, "", "a".repeat(129), "request\n", "a b", "a\0"]) {
    assert.equal(await failureReason(service.issue("owner", value)), "request");
    assert.equal(await failureReason(service.revoke("owner", value)), "request");
  }
  assert.equal(calls, 0);
});

test("Context.Service layer composes with Persistence without new dependencies", async () => {
  const layer = GitCredentials.layer(() => now).pipe(
    Layer.provide(
      Layer.succeed(Persistence, {
        ...stub(),
      } as Persistence["Service"]),
    ),
  );
  const result = await run(
    Effect.gen(function* () {
      return yield* (yield* GitCredentials).authenticate(basic());
    }).pipe(Effect.provide(layer)),
  );
  assert.deepEqual(result, { kind: "valid", userId: "owner-id", username: "alice" });
});
