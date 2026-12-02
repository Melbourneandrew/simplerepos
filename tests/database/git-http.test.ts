import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { Effect } from "effect";
import { makePersistence } from "../../src/modules/database/persistence";
import { makeRepositoryMetadata } from "../../src/modules/database/repository-metadata";
import {
  LEGACY_ORIGIN,
  PRODUCTION_ORIGIN,
  routeRequest,
} from "../../src/modules/deployment/routing";
import { makeGitCredentials } from "../../src/modules/git/credentials";
import { makeGitExchange } from "../../src/modules/git/exchange";
import { makeInitialization } from "../../src/modules/git/initialization";
import { makeGitPolicy, policyErrorResponse } from "../../src/modules/git/policy";
import { localD1 } from "./local-d1";

const canonical = PRODUCTION_ORIGIN;
const config = { accountId: "a".repeat(32), namespace: "simplerepos" };
const gitEnv = {
  ...process.env,
  GIT_TERMINAL_PROMPT: "0",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_AUTHOR_NAME: "Fixture",
  GIT_AUTHOR_EMAIL: "fixture@example.invalid",
  GIT_COMMITTER_NAME: "Fixture",
  GIT_COMMITTER_EMAIL: "fixture@example.invalid",
};
function git(
  args: string[],
  cwd: string,
  extra: Record<string, string | undefined> = {},
  body?: Buffer,
): Promise<{ stdout: Buffer; stderr: Buffer; code: number }> {
  return new Promise((resolve) => {
    const child = execFile(
      "git",
      args,
      {
        cwd,
        env: { ...gitEnv, ...extra },
        encoding: "buffer",
        maxBuffer: 32 * 1024 * 1024,
        timeout: 15000,
      },
      (err, stdout, stderr) => resolve({ stdout, stderr, code: err ? 1 : 0 }),
    );
    child.stdin?.end(body);
  });
}
for (const incomingOrigin of [PRODUCTION_ORIGIN, LEGACY_ORIGIN])
  test(
    `real Git clone/fetch/push and isolation through host gate: ${incomingOrigin}`,
    {
      timeout: 60000,
    },
    () => gitIntegration(incomingOrigin),
  );

async function gitIntegration(incomingOrigin: string) {
  const directory = await mkdtemp(join(tmpdir(), "simplerepos-http-")),
    f = await localD1();
  const tasks: Promise<unknown>[] = [],
    providerCalls: string[] = [];
  const server = createServer();
  try {
    await f.migrate();
    for (const owner of ["alice", "bobby"])
      await f.db
        .prepare("INSERT INTO users(id,access_issuer,access_sub,username,email) VALUES(?,?,?,?,?)")
        .bind(owner, "https://issuer.invalid", owner, owner, `${owner}@example.invalid`)
        .run();
    for (const [id, owner, visibility] of [
      ["public", "alice", "public"],
      ["private", "alice", "private"],
      ["bobby", "bobby", "private"],
      ["partial", "alice", "public"],
      ["lost", "alice", "public"],
    ]) {
      await f.db
        .prepare(
          "INSERT INTO repos(id,owner_id,name,artifact_name,request_key,visibility,status) VALUES(?,?,?,?,?,?,'ready')",
        )
        .bind(id, owner, id === "bobby" ? "public" : id, `opaque-${id}`, `key-${id}`, visibility)
        .run();
      assert.equal(
        (await git(["init", "--bare", "--initial-branch=main", `opaque-${id}.git`], directory))
          .code,
        0,
      );
      await git(["--git-dir", `opaque-${id}.git`, "config", "http.receivepack", "true"], directory);
    }
    await writeFile(
      join(directory, "opaque-partial.git", "hooks", "update"),
      '#!/bin/sh\n[ "$1" != refs/heads/main ]\n'.replaceAll('\\"', '"'),
    );
    await chmod(join(directory, "opaque-partial.git", "hooks", "update"), 0o700);
    let loseReport = true;
    const persistence = makePersistence(f.db),
      metadata = makeRepositoryMetadata(f.db),
      credentials = makeGitCredentials(persistence);
    const issued = await Effect.runPromise(credentials.issue("alice", "alice-http"));
    assert.ok(issued.created);
    const other = await Effect.runPromise(credentials.issue("bobby", "bobby-http"));
    assert.ok(other.created);
    const auth = `Basic ${btoa(`alice:${issued.secret}`)}`,
      otherAuth = `Basic ${btoa(`bobby:${other.secret}`)}`;
    const policy = makeGitPolicy(credentials, metadata, canonical);
    const artifacts = {
      get: async (name: string) =>
        ({
          info: async () => ({
            id: name,
            name,
            remote: `https://${config.accountId}.artifacts.cloudflare.net/git/simplerepos/${name}.git`,
          }),
          createToken: async (scope: string) => {
            const seconds = Math.floor(Date.now() / 1000) + 60;
            return {
              id: crypto.randomUUID(),
              scope,
              plaintext: `scoped-${name}?expires=${seconds}`,
              expiresAt: new Date(seconds * 1000).toISOString(),
            };
          },
          revokeToken: async () => true,
          [Symbol.dispose]: () => {},
        }) as unknown as ArtifactsRepo,
    };
    const fetcher: typeof fetch = async (target, init) => {
      const url = new URL(String(target));
      assert.equal(url.origin, `https://${config.accountId}.artifacts.cloudflare.net`);
      const path = url.pathname.replace("/git/simplerepos", "");
      const name = path.split("/")[1].slice(0, -4);
      assert.equal(
        new Headers(init?.headers).get("authorization"),
        `Basic ${btoa(`x:scoped-${name}`)}`,
      );
      assert.equal(new Headers(init?.headers).get("cookie"), null);
      providerCalls.push(path);
      const body = init?.body
        ? Buffer.from(await new Response(init.body).arrayBuffer())
        : undefined;
      const result = await git(
        ["http-backend"],
        directory,
        {
          GIT_PROJECT_ROOT: directory,
          GIT_HTTP_EXPORT_ALL: "1",
          PATH_INFO: path,
          QUERY_STRING: url.search.slice(1),
          REQUEST_METHOD: init?.method ?? "GET",
          REMOTE_USER: "x",
          CONTENT_TYPE: new Headers(init?.headers).get("content-type") ?? "",
          CONTENT_LENGTH: String(body?.length ?? 0),
          HTTP_GIT_PROTOCOL: new Headers(init?.headers).get("git-protocol") ?? "",
          HTTP_CONTENT_ENCODING: new Headers(init?.headers).get("content-encoding") ?? "",
        },
        body,
      );
      assert.equal(result.code, 0, result.stderr.toString());
      const separator = result.stdout.indexOf("\r\n\r\n");
      assert.ok(separator >= 0);
      const headers = new Headers();
      let status = 200;
      for (const line of result.stdout.subarray(0, separator).toString().split("\r\n")) {
        const colon = line.indexOf(":");
        const key = line.slice(0, colon),
          value = line.slice(colon + 1).trim();
        if (key.toLowerCase() === "status") status = Number.parseInt(value, 10);
        else headers.append(key, value);
      }
      const responseBytes = result.stdout.subarray(separator + 4);
      if (loseReport && path === "/opaque-lost.git/git-receive-pack") {
        loseReport = false;
        return new Response(new Uint8Array(responseBytes.subarray(0, responseBytes.length - 1)), {
          status,
          headers,
        });
      }
      return new Response(new Uint8Array(responseBytes), {
        status,
        headers,
      });
    };
    const exchange = makeGitExchange(makeInitialization(persistence, metadata), artifacts, config, {
      fetcher,
    });
    server.on("request", async (req, res) => {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers))
        if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(",") : value);
      // Test-only loopback bridge supplies each real HTTPS authority to the production gate.
      headers.set("host", new URL(incomingOrigin).host);
      const controller = new AbortController();
      res.on("close", () => {
        if (!res.writableEnded) controller.abort();
      });
      const incoming = new Request(`${incomingOrigin}${req.url}`, {
        method: req.method,
        headers,
        body:
          req.method === "POST" ? (Readable.toWeb(req) as ReadableStream<Uint8Array>) : undefined,
        signal: controller.signal,
        ...(req.method === "POST" ? { duplex: "half" } : {}),
      });
      try {
        const request = routeRequest(incoming, canonical);
        assert.ok(request instanceof Request, "Git must not redirect or bypass policy");
        const response = await exchange(
          request,
          policy.authorize(request),
          (p) => tasks.push(p),
          policyErrorResponse,
        );
        res.writeHead(response.status, Object.fromEntries(response.headers));
        if (response.body)
          Readable.fromWeb(response.body as import("node:stream/web").ReadableStream)
            .on("error", () => res.destroy())
            .pipe(res);
        else res.end();
      } catch {
        res.writeHead(500);
        res.end();
      }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;
    const remote = `${base}/alice/public.git`;
    await git(["init", "--initial-branch=main", "source"], directory);
    const source = join(directory, "source");
    await writeFile(join(source, "README.md"), "initial\n");
    await git(["add", "."], source);
    await git(["commit", "-m", "Initial"], source);
    const authorized = ["-c", `http.extraHeader=Authorization: ${auth}`];
    let result = await git([...authorized, "push", remote, "main"], source);
    assert.equal(result.code, 0, result.stderr.toString().replaceAll(auth, "[redacted]"));
    assert.equal(
      (await Effect.runPromise(metadata.findAuthorized("alice", "public")))?.defaultBranch,
      "main",
    );
    result = await git(["clone", remote, "clone"], directory);
    assert.equal(result.code, 0, result.stderr.toString());
    assert.equal(await readFile(join(directory, "clone", "README.md"), "utf8"), "initial\n");
    await writeFile(join(source, "README.md"), "updated\n");
    await git(["commit", "-am", "Update"], source);
    assert.equal((await git([...authorized, "push", remote, "main"], source)).code, 0);
    assert.equal((await git(["fetch", "origin"], join(directory, "clone"))).code, 0);
    assert.equal(
      (await git(["show", "origin/main:README.md"], join(directory, "clone"))).stdout.toString(),
      "updated\n",
    );
    // Invalid supplied credentials cannot fall back to this public repository.
    const before = providerCalls.length;
    assert.equal(
      (await git(["-c", "http.extraHeader=Authorization: invalid", "ls-remote", remote], directory))
        .code,
      1,
    );
    assert.equal(
      (
        await git(
          ["-c", `http.extraHeader=Authorization: ${otherAuth}`, "push", remote, "main"],
          source,
        )
      ).code,
      1,
    );
    assert.equal((await git(["ls-remote", `${base}/alice/private.git`], directory)).code, 1);
    assert.equal(
      (await git([...authorized, "ls-remote", `${base}/bobby/public.git`], directory)).code,
      1,
    );
    assert.equal(providerCalls.length, before);
    assert.equal(
      (await git([...authorized, "push", `${base}/alice/private.git`, "main"], source)).code,
      0,
    );
    assert.equal(
      (await git([...authorized, "clone", `${base}/alice/private.git`, "private-clone"], directory))
        .code,
      0,
    );
    assert.equal(
      (
        await git(
          ["-c", `http.extraHeader=Authorization: ${otherAuth}`, "ls-remote", remote],
          directory,
        )
      ).code,
      0,
    );
    // Native per-ref rejection is a fixture-only server policy, not tenant hooks.
    await git(["branch", "alpha"], source);
    assert.equal(
      (await git([...authorized, "push", `${base}/alice/partial.git`, "main", "alpha"], source))
        .code,
      1,
    );
    assert.equal(
      (await Effect.runPromise(metadata.findAuthorized("alice", "partial")))?.defaultBranch,
      "alpha",
    );
    // Lose the report after native Git committed. The owner can inspect actual refs;
    // a competing initializer must not replay or interpret the lost response as rollback.
    assert.equal(
      (await git([...authorized, "push", `${base}/alice/lost.git`, "main"], source)).code,
      1,
    );
    assert.equal(
      (await Effect.runPromise(metadata.findAuthorized("alice", "lost")))?.defaultBranch,
      null,
    );
    const observed = await git(
      [...authorized, "ls-remote", `${base}/alice/lost.git`, "refs/heads/main"],
      source,
    );
    assert.equal(observed.code, 0);
    assert.match(observed.stdout.toString(), /refs\/heads\/main/);
    const pushed = providerCalls.filter(
      (path) => path === "/opaque-lost.git/git-receive-pack",
    ).length;
    await writeFile(join(source, "README.md"), "not replayed\n");
    await git(["commit", "-am", "After uncertainty"], source);
    assert.equal(
      (await git([...authorized, "push", `${base}/alice/lost.git`, "main"], source)).code,
      1,
    );
    assert.equal(
      providerCalls.filter((path) => path === "/opaque-lost.git/git-receive-pack").length,
      pushed,
    );
    await Effect.runPromise(credentials.revoke("alice", issued.credential.id));
    const after = providerCalls.length;
    assert.equal((await git([...authorized, "ls-remote", remote], directory)).code, 1);
    assert.equal(providerCalls.length, after);
    await Promise.all(tasks);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await Promise.allSettled(tasks);
    await f.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}
