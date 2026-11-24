import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import {
  ArtifactBudget,
  ArtifactError,
  boundedAdvertisement,
  discoverBranches,
  ensureArtifact,
  providerAuthorization,
  verifiedRemote,
  withArtifact,
} from "../src/modules/repositories/server/artifacts";

const run = Effect.runPromise;
const configuration = { accountId: "a".repeat(32), namespace: "simplerepos" };
const remote = `https://${configuration.accountId}.artifacts.cloudflare.net/git/simplerepos/opaque.git`;
const hash = "a".repeat(40);
function fixture() {
  const calls: string[] = [];
  const info = { id: "provider-id", name: "opaque", remote, readOnly: false } as ArtifactsRepoInfo;
  const token = () => {
    const seconds = Math.floor(Date.now() / 1000) + 60;
    return {
      id: "token-id",
      scope: "read" as const,
      plaintext: `arbitrary-secret?expires=${seconds}`,
      expiresAt: new Date(seconds * 1000).toISOString(),
    };
  };
  let tokens: ArtifactsTokenInfo[] = [];
  const repo = {
    info: async () => {
      calls.push("info");
      return info;
    },
    createToken: async (scope: string, ttl: number) => {
      calls.push(`token:${scope}:${ttl}`);
      return token();
    },
    revokeToken: async (id: string) => {
      calls.push(`revoke:${id}`);
      tokens = tokens.filter((t) => t.id !== id);
      return true;
    },
    listTokens: async () => {
      calls.push("list");
      return { tokens, total: tokens.length };
    },
    [Symbol.dispose]: () => {
      calls.push("dispose");
    },
  } as ArtifactsRepo;
  const binding = {
    get: async (name: string) => {
      calls.push(`get:${name}`);
      return repo;
    },
    create: async (name: string) => {
      calls.push(`create:${name}`);
      return { ...info, token: "initial" };
    },
  };
  return {
    calls,
    info,
    repo,
    binding,
    token,
    setTokens: (list: ArtifactsTokenInfo[]) => {
      tokens = list;
    },
  };
}
const pkt = (line: string) =>
  (new TextEncoder().encode(line).length + 4).toString(16).padStart(4, "0") + line;
const response = () =>
  new Response(
    pkt("# service=git-upload-pack\n") +
      "0000" +
      pkt("version 1\n") +
      pkt(`${hash} refs/heads/main\0multi_ack\n`) +
      "0000",
    { headers: { "content-type": "application/x-git-upload-pack-advertisement" } },
  );
const reason = <A>(effect: Effect.Effect<A, ArtifactError>) =>
  run(effect.pipe(Effect.match({ onSuccess: () => "ok", onFailure: (e) => e.reason })));

test("exact mapping validation rejects every alternative before issuing credentials", async () => {
  for (const bad of [
    remote.replace("https:", "http:"),
    remote.replace("/simplerepos/", "/other/"),
    remote.replace("opaque.git", "other.git"),
    `${remote}?x=1`,
    `${remote}#x`,
    remote.replace("https://", "https://user@"),
    remote.replace(".net/", ".net:444/"),
    remote.replace("/opaque.git", "/%6fpaque.git"),
    "http://127.0.0.1:8000/git/simplerepos/opaque.git",
  ]) {
    const f = fixture();
    f.info.remote = bad;
    assert.equal(
      await reason(
        withArtifact(f.binding, configuration, "opaque", new ArtifactBudget(), (repo, uri) =>
          discoverBranches(repo, uri, new ArtifactBudget()),
        ),
      ),
      "mapping",
    );
    assert.deepEqual(f.calls, ["get:opaque", "info", "dispose"]);
  }
  assert.throws(() =>
    verifiedRemote({ ...configuration, namespace: "simplerepos\n" }, "opaque", {
      id: "x",
      name: "opaque",
      remote,
    }),
  );
  assert.throws(() =>
    verifiedRemote(configuration, "opaque\n", { id: "x", name: "opaque\n", remote }),
  );
});
test("internal discovery fixes v1, uses a 60-second read token and revokes/disposes", async () => {
  const f = fixture();
  const budget = new ArtifactBudget();
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(input, `${remote}/info/refs?service=git-upload-pack`);
    assert.equal(init?.redirect, "manual");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("git-protocol"), "version=1");
    assert.equal(atob(headers.get("authorization")?.slice(6) ?? ""), "x:arbitrary-secret");
    assert.equal(headers.has("cookie"), false);
    return response();
  };
  assert.deepEqual(
    await run(
      withArtifact(f.binding, configuration, "opaque", budget, (repo, uri) =>
        discoverBranches(repo, uri, budget, fetcher),
      ),
    ),
    [{ name: "main", hash }],
  );
  assert.deepEqual(f.calls, ["get:opaque", "info", "token:read:60", "revoke:token-id", "dispose"]);
  assert.equal(budget.calls, 5);
});
test("redirects, malformed advertisements and oversized bodies fail closed and clean up", async () => {
  for (const create of [
    () => new Response(null, { status: 302, headers: { location: "https://evil.invalid" } }),
    () =>
      new Response("0008oops", {
        headers: { "content-type": "application/x-git-upload-pack-advertisement" },
      }),
    () =>
      new Response(new Uint8Array(1024 * 1024 + 1), {
        headers: { "content-type": "application/x-git-upload-pack-advertisement" },
      }),
  ]) {
    const f = fixture();
    const budget = new ArtifactBudget();
    let fetches = 0;
    const result = await reason(
      withArtifact(f.binding, configuration, "opaque", budget, (repo, uri) =>
        discoverBranches(repo, uri, budget, async () => {
          fetches++;
          return create();
        }),
      ),
    );
    assert.notEqual(result, "ok");
    assert.equal(fetches, 1);
    assert.deepEqual(f.calls.slice(-2), ["revoke:token-id", "dispose"]);
  }
});
test("token metadata is validated without assuming a secret prefix or leaking it", () => {
  const f = fixture();
  const token = f.token();
  assert.equal(
    atob(providerAuthorization(token, "read", Date.now()).slice(6)),
    "x:arbitrary-secret",
  );
  for (const change of [
    { scope: "write" },
    { expiresAt: new Date(Date.now() + 120000).toISOString() },
    { expiresAt: new Date(0).toISOString() },
    { plaintext: `${token.plaintext}\n` },
    { plaintext: "secret-without-expiry" },
    { plaintext: token.plaintext.replace("arbitrary-secret", "a?expires=1") },
  ])
    assert.throws(
      () => providerAuthorization({ ...token, ...change }, "read", Date.now()),
      (e) => e instanceof ArtifactError && !String(e).includes("arbitrary-secret"),
    );
});
test("call/deadline budgets prevent further work and release late acquired capabilities", async () => {
  const budget = new ArtifactBudget(1000, 1);
  let n = 0;
  await budget.run(async () => ++n);
  await assert.rejects(budget.run(async () => ++n));
  assert.equal(n, 1);
  const f = fixture();
  let finish: ((repo: ArtifactsRepo) => void) | undefined;
  f.binding.get = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  assert.equal(
    await reason(
      withArtifact(f.binding, configuration, "opaque", new ArtifactBudget(10), () =>
        Effect.succeed("no"),
      ),
    ),
    "timeout",
  );
  assert.ok(finish);
  finish(f.repo);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(f.calls, ["dispose"]);
  const hanging = new Response(
    new ReadableStream<Uint8Array>({ pull: () => new Promise(() => {}) }),
  );
  await assert.rejects(
    boundedAdvertisement(hanging, new ArtifactBudget(10)),
    (e) => e instanceof ArtifactError && e.reason === "timeout",
  );
});
test("overall scope deadline also bounds non-provider asynchronous work", async () => {
  const f = fixture();
  const budget = new ArtifactBudget(20);
  assert.equal(
    await reason(withArtifact(f.binding, configuration, "opaque", budget, () => Effect.never)),
    "timeout",
  );
  assert.equal(f.calls.at(-1), "dispose");
});
test("provisioning inspects an absent stable name, creates once and removes bootstrap tokens", async () => {
  const f = fixture();
  let exists = false;
  const get = f.binding.get;
  f.binding.get = async (name) => {
    if (!exists) {
      f.calls.push(`get:${name}`);
      throw { code: "NOT_FOUND" };
    }
    return get(name);
  };
  const create = f.binding.create;
  f.binding.create = async (name) => {
    exists = true;
    f.setTokens([{ id: "bootstrap", state: "active" } as ArtifactsTokenInfo]);
    return create(name);
  };
  await run(
    ensureArtifact(f.binding, configuration, "opaque", "description", new ArtifactBudget(), () =>
      Effect.succeed(false),
    ),
  );
  assert.deepEqual(f.calls, [
    "get:opaque",
    "create:opaque",
    "get:opaque",
    "info",
    "list",
    "revoke:bootstrap",
    "dispose",
  ]);
});
test("ALREADY_EXISTS triggers exact inspection; uncertain provisioning never blindly recreates", async () => {
  const f = fixture();
  let first = true;
  const get = f.binding.get;
  f.binding.get = async (name) => {
    if (first) {
      first = false;
      throw { code: "NOT_FOUND" };
    }
    return get(name);
  };
  f.binding.create = async () => {
    f.calls.push("create");
    throw { code: "ALREADY_EXISTS" };
  };
  await run(
    ensureArtifact(f.binding, configuration, "opaque", "", new ArtifactBudget(), () =>
      Effect.succeed(false),
    ),
  );
  assert.equal(f.calls.filter((c) => c === "create").length, 1);
  for (const code of ["CREATE_IN_PROGRESS", "INTERNAL_ERROR", "MEMORY_LIMIT"]) {
    const g = fixture();
    g.binding.get = async () => {
      throw { code };
    };
    assert.notEqual(
      await reason(
        ensureArtifact(g.binding, configuration, "opaque", "", new ArtifactBudget(), () =>
          Effect.succeed(false),
        ),
      ),
      "ok",
    );
    assert.equal(g.calls.length, 0);
  }
});
test("bootstrap cleanup cannot revoke a normal token after concurrent readiness", async () => {
  const f = fixture();
  f.setTokens([{ id: "live-transport", state: "active" } as ArtifactsTokenInfo]);
  await run(
    ensureArtifact(f.binding, configuration, "opaque", "", new ArtifactBudget(), () => {
      f.calls.push("primary-ready");
      return Effect.succeed(true);
    }),
  );
  assert.deepEqual(f.calls, ["get:opaque", "info", "list", "primary-ready", "dispose"]);
});
test("incomplete token listing and failed bootstrap cleanup never report ready", async () => {
  for (const failure of ["partial", "revoke"]) {
    const f = fixture();
    f.setTokens([{ id: "bootstrap", state: "active" } as ArtifactsTokenInfo]);
    if (failure === "partial") f.repo.listTokens = async () => ({ tokens: [], total: 1 });
    else
      f.repo.revokeToken = async () => {
        throw new Error("private provider diagnostic");
      };
    assert.equal(
      await reason(
        ensureArtifact(f.binding, configuration, "opaque", "", new ArtifactBudget(), () =>
          Effect.succeed(false),
        ),
      ),
      "unavailable",
    );
    assert.equal(f.calls.at(-1), "dispose");
  }
});
