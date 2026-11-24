import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { Effect } from "effect";
import {
  type GitExchangeOperation,
  MAX_PUSH_BYTES,
  makeGitExchange,
} from "../src/modules/git/exchange";
import type { makeInitialization } from "../src/modules/git/initialization";
import { ArtifactBudget } from "../src/modules/repositories/server/artifacts";

const configuration = { accountId: "a".repeat(32), namespace: "simplerepos" };
const root = "https://simplerepos.example";
const pkt = (s: string) => (Buffer.byteLength(s) + 4).toString(16).padStart(4, "0") + s;
const prefix = Buffer.from(
  `${pkt(`${"0".repeat(40)} ${"a".repeat(40)} refs/heads/main\0report-status\n`)}0000`,
);
const success = Buffer.from(`${pkt("unpack ok\n")}${pkt("ok refs/heads/main\n")}0000`);
const operation = (push = false, discovery = true): GitExchangeOperation => ({
  repository: {
    id: "repo",
    ownerId: "alice",
    owner: "alice",
    name: "repo",
    artifactName: "opaque",
    description: "",
    visibility: "public",
    status: "ready",
    defaultBranch: "main",
    requestKey: "key",
    createdAt: "2026-11-24",
  },
  service: push ? "git-receive-pack" : "git-upload-pack",
  scope: push ? "write" : "read",
  discovery,
  suffix: discovery
    ? `/info/refs?service=git-${push ? "receive" : "upload"}-pack`
    : `/git-${push ? "receive" : "upload"}-pack`,
});
function fixture(fetcher: typeof fetch, ms = 1000, init?: ReturnType<typeof makeInitialization>) {
  const calls: string[] = [],
    tasks: Promise<unknown>[] = [];
  const initialization: ReturnType<typeof makeInitialization> = init ?? {
    begin: () => Effect.succeed(undefined),
    report: () => Effect.void,
    reconcile: () => Effect.succeed(undefined),
  };
  const repo = {
    info: async () => ({
      id: "opaque",
      name: "opaque",
      remote: `https://${configuration.accountId}.artifacts.cloudflare.net/git/simplerepos/opaque.git`,
    }),
    createToken: async (scope: string, ttl: number) => {
      calls.push(`token:${scope}:${ttl}`);
      const seconds = Math.floor(Date.now() / 1000) + 60;
      return {
        id: "token",
        scope,
        plaintext: `provider-secret?expires=${seconds}`,
        expiresAt: new Date(seconds * 1000).toISOString(),
      };
    },
    revokeToken: async () => {
      calls.push("revoke");
    },
    [Symbol.dispose]: () => calls.push("dispose"),
  } as unknown as ArtifactsRepo;
  const exchange = makeGitExchange(
    initialization,
    {
      get: async () => {
        calls.push("get");
        return repo;
      },
    },
    configuration,
    { fetcher, budget: () => new ArtifactBudget(ms) },
  );
  return {
    calls,
    tasks,
    send: (request: Request, op = operation()) =>
      exchange(
        request,
        Effect.succeed(op),
        (p) => tasks.push(p),
        () => new Response("denied", { status: 401 }),
      ),
    drain: () => Promise.all(tasks),
  };
}
const request = (body?: BodyInit, headers?: HeadersInit, signal?: AbortSignal) =>
  new Request(
    `${root}/alice/repo.git${body ? "/git-receive-pack" : "/info/refs?service=git-upload-pack"}`,
    { method: body ? "POST" : "GET", body, headers, signal, ...(body ? { duplex: "half" } : {}) },
  );
test("streamed responses retain tokens/capabilities until consumer EOF and use a strict header allowlist", async () => {
  let pulls = 0;
  const f = fixture(async (url, init) => {
    assert.equal(
      String(url),
      `https://${configuration.accountId}.artifacts.cloudflare.net/git/simplerepos/opaque.git/info/refs?service=git-upload-pack`,
    );
    assert.equal(init?.redirect, "manual");
    const h = new Headers(init?.headers);
    assert.equal(h.get("authorization"), `Basic ${btoa("x:provider-secret")}`);
    assert.equal(h.get("cookie"), null);
    assert.equal(h.get("cf-access-jwt-assertion"), null);
    assert.equal(h.get("connection"), null);
    assert.equal(h.get("accept-encoding"), "identity");
    return new Response(
      new ReadableStream(
        {
          pull(c) {
            pulls++;
            if (pulls === 1) c.enqueue(Buffer.from("0000"));
            else c.close();
          },
        },
        { highWaterMark: 0 },
      ),
      {
        headers: {
          "content-type": "application/x-git-upload-pack-advertisement",
          "set-cookie": "secret=x",
          "www-authenticate": "bad",
          location: "https://evil.invalid",
          "x-debug": "secret",
        },
      },
    );
  });
  const res = await f.send(
    request(undefined, {
      authorization: "client",
      cookie: "browser",
      "cf-access-jwt-assertion": "access",
      connection: "keep-alive",
    }),
  );
  assert.equal(pulls, 0);
  assert.deepEqual(f.calls, ["get", "token:read:60"]);
  for (const h of ["set-cookie", "www-authenticate", "location", "x-debug"])
    assert.equal(res.headers.get(h), null);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.equal(await res.text(), "0000");
  await f.drain();
  assert.deepEqual(f.calls, ["get", "token:read:60", "revoke", "dispose"]);
});
test("cancellation and an unread response deadline dispose provider capabilities", async () => {
  for (const cancel of [true, false]) {
    let cancelled = false;
    const f = fixture(
      async () =>
        new Response(
          new ReadableStream(
            {
              cancel() {
                cancelled = true;
              },
            },
            { highWaterMark: 0 },
          ),
          { headers: { "content-type": "application/x-git-upload-pack-advertisement" } },
        ),
      80,
    );
    const res = await f.send(request());
    if (cancel) await res.body?.cancel();
    await f.drain();
    assert.ok(f.calls.includes("dispose"));
    assert.equal(cancelled, true);
    if (!cancel) await assert.rejects(res.text());
  }
});
test("upstream redirects, auth failures, wrong MIME and unexpected compression are sanitized", async () => {
  for (const [status, mime, encoding] of [
    [302, "text/plain", null],
    [401, "text/plain", null],
    [200, "text/plain", null],
    [200, "application/x-git-upload-pack-advertisement", "gzip"],
  ] as const) {
    const f = fixture(
      async () =>
        new Response("provider-secret", {
          status,
          headers: {
            "content-type": mime,
            ...(encoding ? { "content-encoding": encoding } : {}),
            location: "https://evil.invalid",
            "set-cookie": "secret",
            "www-authenticate": "provider",
          },
        }),
    );
    const res = await f.send(request());
    assert.equal(res.status, 503);
    assert.doesNotMatch(await res.text(), /provider-secret/);
    assert.equal(res.headers.get("www-authenticate"), null);
    await f.drain();
    assert.ok(f.calls.includes("dispose"));
  }
});
test("push bytes stream unchanged, report is complete before success, and malformed provider reports fail", async () => {
  for (const valid of [true, false]) {
    const pack = Buffer.concat([prefix, Buffer.from([80, 65, 67, 75, 255, 0, 128])]);
    const f = fixture(async (_, init) => {
      assert.deepEqual(Buffer.from(await new Response(init?.body).arrayBuffer()), pack);
      return new Response(valid ? success : success.subarray(0, success.length - 1), {
        headers: { "content-type": "application/x-git-receive-pack-result" },
      });
    });
    const res = await f.send(request(pack), operation(true, false));
    assert.equal(res.status, valid ? 200 : 503);
    if (valid) assert.deepEqual(Buffer.from(await res.arrayBuffer()), success);
    await f.drain();
  }
});
test("actual streamed push byte cap accepts exactly 10 MiB and rejects one byte more", async () => {
  for (const extra of [0, 1]) {
    let sent = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          if (sent === 0) {
            sent += prefix.length;
            c.enqueue(prefix);
            return;
          }
          const n = Math.min(65536, MAX_PUSH_BYTES + extra - sent);
          if (n === 0) c.close();
          else {
            sent += n;
            c.enqueue(new Uint8Array(n));
          }
        },
      },
      { highWaterMark: 0 },
    );
    const f = fixture(async (_, init) => {
      const bytes = await new Response(init?.body).arrayBuffer();
      assert.equal(bytes.byteLength, MAX_PUSH_BYTES);
      return new Response(success, {
        headers: { "content-type": "application/x-git-receive-pack-result" },
      });
    });
    const res = await f.send(request(body), operation(true, false));
    assert.equal(res.status, extra ? 413 : 200);
    await f.drain();
    assert.ok(f.calls.includes("dispose"));
  }
});
test("gzip upload-pack requests pass through unchanged without client secrets", async () => {
  const compressed = gzipSync("want data".repeat(1000));
  const f = fixture(async (_, init) => {
    assert.equal(new Headers(init?.headers).get("content-encoding"), "gzip");
    assert.deepEqual(Buffer.from(await new Response(init?.body).arrayBuffer()), compressed);
    return new Response("pack", {
      headers: { "content-type": "application/x-git-upload-pack-result" },
    });
  });
  const res = await f.send(
    request(compressed, { "content-encoding": "gzip" }),
    operation(false, false),
  );
  assert.equal(await res.text(), "pack");
  await f.drain();
});
test("first push records candidates before forwarding and waits for durable result before acknowledgement", async () => {
  const events: string[] = [];
  const op = operation(true, false);
  op.repository.defaultBranch = null;
  const init: ReturnType<typeof makeInitialization> = {
    begin: (_r, p) =>
      Effect.sync(() => {
        events.push("begin");
        return { repoId: "repo", operationId: "op", prefix: p };
      }),
    report: () =>
      Effect.sync(() => {
        events.push("report");
      }),
    reconcile: () => Effect.succeed(undefined),
  };
  const f = fixture(
    async (url, options) => {
      if (String(url).includes("info/refs"))
        return new Response("0000", {
          headers: { "content-type": "application/x-git-upload-pack-advertisement" },
        });
      events.push("fetch");
      await new Response(options?.body).arrayBuffer();
      return new Response(success, {
        headers: { "content-type": "application/x-git-receive-pack-result" },
      });
    },
    1000,
    init,
  );
  const res = await f.send(request(prefix), op);
  assert.equal(res.status, 200);
  assert.deepEqual(events, ["begin", "fetch", "report"]);
  await f.drain();
});
test("policy failures and stalled authorization never contact Artifacts", async () => {
  const calls: string[] = [];
  const tasks: Promise<unknown>[] = [];
  const init: ReturnType<typeof makeInitialization> = {
    begin: () => Effect.succeed(undefined),
    report: () => Effect.void,
    reconcile: () => Effect.succeed(undefined),
  };
  const exchange = makeGitExchange(
    init,
    {
      get: async () => {
        calls.push("get");
        throw Error();
      },
    },
    configuration,
    { budget: () => new ArtifactBudget(50) },
  );
  const denied = await exchange(
    request(),
    Effect.fail({ status: 401 }),
    (p) => tasks.push(p),
    () => new Response("denied", { status: 401 }),
  );
  assert.equal(denied.status, 401);
  const stalled = await exchange(
    request(),
    Effect.never,
    (p) => tasks.push(p),
    () => new Response("denied", { status: 401 }),
  );
  assert.equal(stalled.status, 503);
  await Promise.all(tasks);
  assert.deepEqual(calls, []);
});

test("late fetch responses are cancelled even if an adapter ignores abort", async () => {
  let late!: (response: Response) => void;
  let cancelled = false;
  const f = fixture(
    async () =>
      new Promise<Response>((resolve) => {
        late = resolve;
      }),
    80,
  );
  const response = await f.send(request());
  assert.equal(response.status, 503);
  await f.drain();
  late(
    new Response(
      new ReadableStream(
        {
          cancel() {
            cancelled = true;
          },
        },
        { highWaterMark: 0 },
      ),
    ),
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(cancelled, true);
});
