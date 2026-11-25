import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { makeAccountCommands } from "../src/modules/account/commands";
import { formValue } from "../src/modules/account/forms";

import { GitCredentialUnavailable, makeGitCredentials } from "../src/modules/git/credentials";
import type { makeRepositoryCreation } from "../src/modules/repositories/server/creation";

const form = (entries: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
};
function fixture() {
  let user: { id: string; username: string } | undefined = { id: "alice", username: "alice" },
    origin: string | null = "https://site.example",
    reads = 0,
    replay = false;
  const calls: string[] = [];
  const credential = {
    id: "credential",
    name: "Git HTTPS",
    createdAt: "2026-11-25",
    expiresAt: Date.now() + 10000,
    revokedAt: null,
  };
  const credentials = makeGitCredentials({
    issueCredential: () => {
      calls.push("issue");
      return Effect.succeed({ created: !replay, credential });
    },
    credentials: () => Effect.succeed([]),
    credential: () => Effect.succeed(undefined),
    revokeCredential: (owner, id) => {
      calls.push(`revoke:${owner}:${id}`);
      return Effect.void;
    },
  });
  const repository = {
    id: "repo",
    ownerId: "alice",
    name: "project",
    description: "",
    visibility: "private" as const,
    artifactName: "secret-provider-mapping",
    requestKey: "a".repeat(64),
    defaultBranch: null,
    status: "creating" as const,
    createdAt: "2026-11-25",
  };
  let kind: "ready" | "resume" = "ready";
  const creation: ReturnType<typeof makeRepositoryCreation> = {
    create: (owner) => {
      calls.push(`create:${owner}`);
      return Effect.succeed({ kind, repository });
    },
  };
  const commands = makeAccountCommands(
    async () => {
      reads++;
      return { viewer: user, canonicalOrigin: "https://site.example", credentials, creation };
    },
    async () => origin,
  );
  return {
    commands,
    credentials,
    calls,
    repository,
    reads: () => reads,
    user: (u: typeof user) => {
      user = u;
    },
    origin: (o: string | null) => {
      origin = o;
    },
    replay: () => {
      replay = true;
    },
    resume: () => {
      kind = "resume";
    },
  };
}
test("account commands require fresh primary identity and exact Origin before service mutations", async () => {
  const f = fixture(),
    data = form({
      requestKey: "key",
      credentialId: "id",
      name: "project",
      description: "",
      visibility: "private",
    });
  for (const origin of [null, "https://evil.example"]) {
    f.origin(origin);
    assert.ok((await f.commands.issue(data)).error);
    assert.equal(await f.commands.revoke(data), false);
    assert.ok((await f.commands.create(data)).state.error);
  }
  f.origin("https://site.example");
  f.user(undefined);
  assert.ok((await f.commands.issue(data)).error);
  assert.equal(f.calls.length, 0);
  assert.equal(f.reads(), 7);
});
test("one-time issuance exposes only fresh acknowledged secret and never repeats it", async () => {
  const f = fixture(),
    data = form({ requestKey: "key" });
  const first = await f.commands.issue(data);
  assert.match(first.secret ?? "", /^sr_[a-f0-9]{64}$/);
  f.replay();
  const second = await f.commands.issue(data);
  assert.equal(second.secret, undefined);
  assert.match(second.message ?? "", /already issued/);
  assert.equal(f.reads(), 2);
  f.credentials.issue = () => Effect.fail(new GitCredentialUnavailable({}));
  assert.equal((await f.commands.issue(data)).secret, undefined);
});
test("creation preserves original resume settings without leaking provider mapping; owner cannot be supplied", async () => {
  const f = fixture(),
    data = form({
      owner: "bobby",
      name: "project",
      description: "",
      visibility: "private",
      requestKey: "a".repeat(64),
    });
  assert.equal((await f.commands.create(data)).location, "/alice/project");
  assert.deepEqual(f.calls, ["create:alice"]);
  f.resume();
  const resumed = await f.commands.create(data);
  assert.equal(resumed.location, undefined);
  assert.deepEqual(resumed.state.resume, {
    name: "project",
    description: "",
    visibility: "private",
    requestKey: "a".repeat(64),
  });
  assert.doesNotMatch(JSON.stringify(resumed), /secret-provider-mapping/);
});
test("duplicate, binary and oversized fields fail before domain operations", async () => {
  const f = fixture(),
    data = form({ requestKey: "key" });
  data.append("requestKey", "other");
  assert.ok((await f.commands.issue(data)).error);
  assert.equal(f.calls.length, 0);
  const binary = new FormData();
  binary.set("name", new Blob(["x"]));
  assert.throws(() => formValue(binary, "name", 100));
  assert.throws(() => formValue(form({ name: "a".repeat(101) }), "name", 100));
});
