import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { PersistenceError } from "../src/modules/database/persistence";
import {
  MetadataError,
  type RepositoryMetadata,
  type RepositoryMetadataStore,
} from "../src/modules/database/repository-metadata";
import {
  type GitAuthentication,
  type GitCredentials,
  GitCredentialUnavailable,
  makeGitCredentials,
} from "../src/modules/git/credentials";
import { GitPolicyError, makeGitPolicy, policyErrorResponse } from "../src/modules/git/policy";

const origin = "https://repos.example.invalid";
const base = "/alice/project.git/";
const row: RepositoryMetadata = {
  id: "repository-id",
  ownerId: "alice-id",
  owner: "alice",
  name: "project",
  description: "Private description",
  visibility: "public",
  artifactName: "private-immutable-storage-mapping",
  requestKey: "private-request-key",
  defaultBranch: "main",
  status: "ready",
  createdAt: "2026-11-24T00:00:00Z",
};
const owner: GitAuthentication = { kind: "valid", userId: "alice-id", username: "alice" };
const nonowner: GitAuthentication = { kind: "valid", userId: "bob-id", username: "bob" };
const operations = [
  { service: "git-upload-pack", discovery: true, scope: "read" },
  { service: "git-receive-pack", discovery: true, scope: "write" },
  { service: "git-upload-pack", discovery: false, scope: "read" },
  { service: "git-receive-pack", discovery: false, scope: "write" },
] as const;
function request(
  suffix = "info/refs?service=git-upload-pack",
  init: RequestInit = {},
  urlBase = `${origin}${base}`,
) {
  return new Request(`${urlBase}${suffix}`, init);
}
function operationRequest(operation: (typeof operations)[number], authorization?: string) {
  const headers = new Headers();
  if (authorization !== undefined) headers.set("authorization", authorization);
  if (!operation.discovery)
    headers.set("content-type", `application/x-${operation.service}-request`);
  return request(
    operation.discovery ? `info/refs?service=${operation.service}` : operation.service,
    { method: operation.discovery ? "GET" : "POST", headers },
  );
}
const run = Effect.runPromise;
async function failure<A>(effect: Effect.Effect<A, GitPolicyError>) {
  const error = await run(
    effect.pipe(Effect.match({ onSuccess: () => undefined, onFailure: (value) => value })),
  );
  assert.ok(error instanceof GitPolicyError, "expected a typed GitPolicyError");
  assert.deepEqual(Object.keys(error).sort(), ["_tag", "status"]);
  return error;
}
async function responseShape(error: GitPolicyError) {
  const response = policyErrorResponse(error);
  return {
    status: response.status,
    headers: [...response.headers],
    body: await response.text(),
  };
}
function harness(
  authentication: GitAuthentication = { kind: "none" },
  repository: RepositoryMetadata | null = row,
  canonicalOrigin = origin,
) {
  const calls: unknown[][] = [];
  const credentials: Pick<GitCredentials["Service"], "authenticate"> = {
    authenticate: (header) =>
      Effect.sync(() => {
        calls.push(["authenticate", header]);
        return authentication;
      }),
  };
  const metadata: Pick<RepositoryMetadataStore["Service"], "findAuthorized"> = {
    findAuthorized: (username, name, viewer) =>
      Effect.sync(() => {
        calls.push(["metadata", username, name, viewer]);
        return repository?.status === "ready" &&
          (repository.visibility === "public" || repository.ownerId === viewer)
          ? repository
          : undefined;
      }),
  };
  return {
    calls,
    credentials,
    metadata,
    policy: makeGitPolicy(credentials, metadata, canonicalOrigin),
  };
}

test("complete denial matrix is identical for discovery and pack requests", async () => {
  const states = [
    { kind: "none" },
    { kind: "invalid" },
    owner,
    nonowner,
  ] satisfies GitAuthentication[];
  const repositories = [
    row,
    { ...row, visibility: "private" },
    undefined,
    { ...row, status: "creating" },
    { ...row, status: "failed" },
  ] satisfies (RepositoryMetadata | undefined)[];
  const uniform401 = await responseShape(new GitPolicyError({ status: 401 }));
  const uniform404 = await responseShape(new GitPolicyError({ status: 404 }));
  for (const authentication of states) {
    for (const repository of repositories) {
      for (const operation of operations) {
        const { calls, policy } = harness(authentication, repository ?? null);
        const eligible = repository?.status === "ready";
        const owns =
          authentication.kind === "valid" && authentication.userId === repository?.ownerId;
        const allowed =
          authentication.kind !== "invalid" &&
          eligible &&
          (operation.scope === "write" ? owns : owns || repository?.visibility === "public");
        const authorization = authentication.kind === "none" ? undefined : "Basic supplied";
        const effect = policy.authorize(operationRequest(operation, authorization));
        if (allowed) {
          const result = await run(effect);
          assert.deepEqual(result, {
            repository,
            ...operation,
            suffix: operation.discovery
              ? `/info/refs?service=${operation.service}`
              : `/${operation.service}`,
          });
          assert.equal(result.repository, repository, "preserve the full primary row");
        } else {
          const error = await failure(effect);
          const expected =
            authentication.kind === "none" || authentication.kind === "invalid" ? 401 : 404;
          assert.equal(error.status, expected);
          assert.deepEqual(await responseShape(error), expected === 401 ? uniform401 : uniform404);
        }
        const needsMetadata =
          authentication.kind !== "invalid" &&
          !(authentication.kind === "none" && operation.scope === "write");
        assert.deepEqual(calls, [
          ["authenticate", authorization ?? null],
          ...(needsMetadata
            ? [
                [
                  "metadata",
                  "alice",
                  "project",
                  authentication.kind === "valid" ? authentication.userId : undefined,
                ],
              ]
            : []),
        ]);
      }
    }
  }
});

test("origin configuration fails closed with 503 before credentials or metadata", async () => {
  for (const configured of [
    "",
    "not a url",
    "http://repos.example.invalid",
    `${origin}/path`,
    `${origin}?q=1`,
    `${origin}#`,
    `${origin}?`,
    "https://user:password@repos.example.invalid",
    ` ${origin}`,
    `${origin}/../`,
    "https://repos.example.invalid\\",
  ]) {
    const { calls, policy } = harness(owner, row, configured);
    assert.equal((await failure(policy.authorize(request()))).status, 503, configured);
    assert.deepEqual(calls, []);
  }
  for (const configured of [origin, `${origin}/`, "https://repos.example.invalid:8443"]) {
    const { policy } = harness(owner, row, configured);
    const result = await run(
      policy.authorize(request(undefined, {}, `${configured.replace(/\/$/, "")}${base}`)),
    );
    assert.equal(result.repository, row);
  }
});

test("foreign origins, fragments, ambiguous encoded paths and path aliases never look up metadata", async () => {
  const urls = [
    `http://repos.example.invalid${base}info/refs?service=git-upload-pack`,
    `https://evil.example.invalid${base}info/refs?service=git-upload-pack`,
    `https://repos.example.invalid:8443${base}info/refs?service=git-upload-pack`,
    `${origin}${base}info/refs?service=git-upload-pack#fragment`,
    ...[
      "/Alice/project.git/",
      "/al/project.git/",
      "/-alice/project.git/",
      "/alice-/project.git/",
      "/alice/project.GIT/",
      "/alice/project.git.git/",
      "/alice/.git/",
      "/alice/..git/",
      "/alice/...git/",
      "/alice/pro%6aect.git/",
      "/%61lice/project.git/",
      "/alice/pro%2fject.git/",
      "/alice/pro%5cject.git/",
      "/alice/pro%252fject.git/",
      "/alice/pro%00ject.git/",
      "/alice/pro%zzject.git/",
      "/alice/prójèct.git/",
      "/alice//project.git/",
      "//alice/project.git/",
      "/alice/project.git//",
      "/alice/project/",
      `/alice/${"a".repeat(101)}.git/`,
      `/${"a".repeat(40)}/project.git/`,
    ].map((path) => `${origin}${path}info/refs?service=git-upload-pack`),
    `${origin}${base}info%2frefs?service=git-upload-pack`,
    `${origin}${base}info/refs/?service=git-upload-pack`,
    `${origin}${base}HEAD`,
    `${origin}${base}objects/pack/a.pack`,
  ];
  for (const url of urls) {
    const { calls, policy } = harness(owner);
    assert.equal((await failure(policy.authorize(new Request(url)))).status, 400, url);
    assert.deepEqual(calls, [], url);
  }
  // Synthetic raw URL tests cover forms native Request may normalize or prohibit.
  for (const url of [
    `https://user:secret@repos.example.invalid${base}info/refs?service=git-upload-pack`,
    `${origin}/alice\\project.git/info/refs?service=git-upload-pack`,
    "not a URL",
  ]) {
    const input = request();
    Object.defineProperty(input, "url", { value: url });
    const { calls, policy } = harness(owner);
    assert.equal((await failure(policy.authorize(input))).status, 400);
    assert.deepEqual(calls, []);
  }
});

test("only an exact single discovery service query is accepted; pack queries are forbidden", async () => {
  const queries = [
    "",
    "?",
    "?service=",
    "?service=git-upload-pack&",
    "?service=git-upload-pack&x=1",
    "?service=git-upload-pack&service=git-upload-pack",
    "?service=git-upload-pack&service=git-receive-pack",
    "?Service=git-upload-pack",
    "?%73ervice=git-upload-pack",
    "?service=git%2dupload-pack",
    "?service=git-upload-pack+",
    "?service=git-upload-pack;",
    "?service=Git-upload-pack",
    "?service=git-archive",
    "?service=git-upload-pack=",
    "?x=1&service=git-upload-pack",
  ];
  for (const query of queries) {
    const { calls, policy } = harness(owner);
    assert.equal(
      (await failure(policy.authorize(request(`info/refs${query}`)))).status,
      400,
      query,
    );
    assert.deepEqual(calls, []);
  }
  for (const service of ["git-upload-pack", "git-receive-pack"]) {
    for (const query of ["?", "?service=", "?service=git-upload-pack", "?x=1"]) {
      const { calls, policy } = harness(owner);
      const input = request(`${service}${query}`, {
        method: "POST",
        headers: { "content-type": `application/x-${service}-request` },
      });
      assert.equal((await failure(policy.authorize(input))).status, 400);
      assert.deepEqual(calls, []);
    }
  }
});

test("unsupported methods are rejected before authentication and metadata", async () => {
  for (const operation of operations) {
    for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      if (method === (operation.discovery ? "GET" : "POST")) continue;
      const input = new Request(operationRequest(operation), { method });
      const { calls, policy } = harness(owner);
      assert.equal((await failure(policy.authorize(input))).status, 405);
      assert.deepEqual(calls, []);
    }
  }
});

test("strict content types and encoding rules precede authentication and repository access", async () => {
  for (const operation of operations) {
    const correct = `application/x-${operation.service}-request`;
    for (const type of [
      null,
      "",
      "text/plain",
      "application/octet-stream",
      `${correct}; charset=utf-8`,
      `${correct}, ${correct}`,
      "application/x-git-upload-pack-result",
    ]) {
      if (operation.discovery && type === null) continue;
      const input = operationRequest(operation);
      if (type === null) input.headers.delete("content-type");
      else input.headers.set("content-type", type);
      const { calls, policy } = harness(owner);
      assert.equal(
        (await failure(policy.authorize(input))).status,
        415,
        `${operation.service}: ${type}`,
      );
      assert.deepEqual(calls, []);
    }
    for (const encoding of [
      "",
      "br",
      "deflate",
      "compress",
      "gzip, identity",
      "identity, identity",
      "x-gzip",
      "GZIP",
      "GZip",
      "gzip",
    ]) {
      if (!operation.discovery && operation.scope === "read" && encoding.toLowerCase() === "gzip")
        continue;
      const input = operationRequest(operation);
      input.headers.set("content-encoding", encoding);
      const { calls, policy } = harness(owner);
      assert.equal((await failure(policy.authorize(input))).status, 415, encoding);
      assert.deepEqual(calls, []);
    }
    for (const encoding of [undefined, "identity", "IDENTITY"]) {
      const input = operationRequest(operation);
      if (encoding) input.headers.set("content-encoding", encoding);
      if (!operation.discovery) input.headers.set("content-type", correct.toUpperCase());
      assert.equal((await run(harness(owner).policy.authorize(input))).repository, row);
    }
  }
});

test("gzip upload-pack stays opaque, unused and byte-identical", async () => {
  const bytes = new Uint8Array([31, 139, 8, 0, 255, 128, 1, 0]);
  for (const encoding of ["gzip", "GZIP", "GZip"]) {
    const input = request("git-upload-pack", {
      method: "POST",
      headers: {
        "content-type": "application/x-git-upload-pack-request",
        "content-encoding": encoding,
      },
      body: bytes,
    });
    assert.equal((await run(harness().policy.authorize(input))).scope, "read");
    assert.equal(input.headers.get("content-encoding"), encoding);
    assert.equal(input.bodyUsed, false);
    assert.equal(input.body?.locked, false);
    assert.deepEqual(new Uint8Array(await input.arrayBuffer()), bytes);
  }
});

test("known push lengths over 10 MiB fail before all lookups; boundary/unknown lengths pass", async () => {
  for (const length of [
    "10485761",
    "00010485761",
    "9999999999999999999999999999",
    "9".repeat(10000),
  ]) {
    const input = operationRequest(operations[3]);
    input.headers.set("content-length", length);
    const { calls, policy } = harness(owner);
    assert.equal((await failure(policy.authorize(input))).status, 413);
    assert.deepEqual(calls, []);
  }
  for (const length of [undefined, "0", "10485760", "00010485760", "42"]) {
    const input = operationRequest(operations[3]);
    if (length !== undefined) input.headers.set("content-length", length);
    assert.equal((await run(harness(owner).policy.authorize(input))).scope, "write");
  }
  for (const operation of operations) {
    for (const length of ["", "-1", "+1", "1.0", "1e7", "0x10", "1, 1", "NaN"]) {
      const input = operationRequest(operation);
      input.headers.set("content-length", length);
      const { calls, policy } = harness(owner);
      assert.equal((await failure(policy.authorize(input))).status, 400);
      assert.deepEqual(calls, []);
    }
  }
  for (const operation of operations.filter((value) => value.discovery)) {
    const input = operationRequest(operation);
    input.headers.set("content-length", "1");
    const { calls, policy } = harness(owner);
    assert.equal((await failure(policy.authorize(input))).status, 400);
    assert.deepEqual(calls, []);
  }
  const read = operationRequest(operations[2]);
  read.headers.set("content-length", "10485761");
  assert.equal((await run(harness().policy.authorize(read))).scope, "read");
});

test("credential and metadata failures remain sanitized retryable 503, never 401 or 404", async () => {
  const { metadata } = harness(owner);
  let metadataCalls = 0;
  const credentials: Pick<GitCredentials["Service"], "authenticate"> = {
    authenticate: () => Effect.fail(new GitCredentialUnavailable({})),
  };
  const unavailableMetadata: Pick<RepositoryMetadataStore["Service"], "findAuthorized"> = {
    findAuthorized: () => {
      metadataCalls++;
      return Effect.fail(new MetadataError({ reason: "unavailable" }));
    },
  };
  for (const operation of operations) {
    const effect = makeGitPolicy(
      credentials,
      {
        findAuthorized: (...args) => {
          metadataCalls++;
          return metadata.findAuthorized(...args);
        },
      },
      origin,
    ).authorize(operationRequest(operation, "Basic supplied"));
    assert.equal((await failure(effect)).status, 503);
  }
  assert.equal(metadataCalls, 0);
  for (const authentication of [{ kind: "none" } as const, owner, nonowner]) {
    for (const operation of operations) {
      if (authentication.kind === "none" && operation.scope === "write") continue;
      const { credentials: available } = harness(authentication);
      const error = await failure(
        makeGitPolicy(available, unavailableMetadata, origin).authorize(
          operationRequest(operation),
        ),
      );
      const shape = await responseShape(error);
      assert.equal(shape.status, 503);
      assert.ok(!shape.headers.some(([key]) => key === "www-authenticate"));
    }
  }
  // Even an unexpected metadata authentication failure must not prompt for credentials.
  const error = await failure(
    makeGitPolicy(
      harness(owner).credentials,
      {
        findAuthorized: () => Effect.fail(new MetadataError({ reason: "unauthenticated" })),
      },
      origin,
    ).authorize(request()),
  );
  assert.equal(error.status, 503);
});

test("every operation and every execution rechecks credential state and primary metadata", async () => {
  const secret = `sr_${"a".repeat(64)}`;
  const authorization = `Basic ${btoa(`alice:${secret}`)}`;
  let active = true;
  let visibility: "public" | "private" = "public";
  let ready = true;
  const events: string[] = [];
  const credentials = makeGitCredentials({
    credential: () =>
      Effect.sync(() => {
        events.push("credential-primary");
        return active
          ? {
              id: "alice-id",
              username: "alice",
              email: "private-email",
              accessSub: "private-subject",
              accessIssuer: "private-issuer",
              createdAt: row.createdAt,
            }
          : undefined;
      }),
    issueCredential: () => Effect.fail(new PersistenceError({ reason: "unavailable" })),
    credentials: () => Effect.succeed([]),
    revokeCredential: () => Effect.void,
  });
  const policy = makeGitPolicy(
    credentials,
    {
      findAuthorized: (username, name, viewer) =>
        Effect.sync(() => {
          events.push("metadata-primary");
          assert.deepEqual([username, name, viewer], ["alice", "project", "alice-id"]);
          return ready ? { ...row, visibility } : undefined;
        }),
    },
    origin,
  );
  const effect = policy.authorize(operationRequest(operations[3], authorization));
  assert.equal((await run(effect)).repository.visibility, "public");
  visibility = "private";
  assert.equal((await run(effect)).repository.visibility, "private");
  ready = false;
  assert.equal((await failure(effect)).status, 404);
  active = false;
  assert.equal((await failure(effect)).status, 401);
  assert.deepEqual(events, [
    "credential-primary",
    "metadata-primary",
    "credential-primary",
    "metadata-primary",
    "credential-primary",
    "metadata-primary",
    "credential-primary",
  ]);
  const malformed = policy.authorize(operationRequest(operations[0], "Bearer session-token"));
  assert.equal((await failure(malformed)).status, 401);
  assert.equal(events.length, 7);
});

test("real credential parser rejects supplied invalid credentials, ignoring cookies and SSO", async () => {
  let metadataCalls = 0;
  const credentials = makeGitCredentials({
    credential: () => Effect.succeed(undefined),
    issueCredential: () => Effect.fail(new PersistenceError({ reason: "unavailable" })),
    credentials: () => Effect.succeed([]),
    revokeCredential: () => Effect.void,
  });
  const policy = makeGitPolicy(
    credentials,
    {
      findAuthorized: () => {
        metadataCalls++;
        return Effect.succeed(row);
      },
    },
    origin,
  );
  for (const header of [
    "",
    "Basic !!!",
    "Bearer session",
    `Basic ${btoa(`alice:sr_${"a".repeat(64)}`)}`,
    "Basic YQ==",
  ]) {
    const input = request(undefined, {
      headers: {
        authorization: header,
        cookie: "session=owner; CF_Authorization=sso",
        "cf-access-jwt-assertion": "owner",
      },
    });
    assert.equal((await failure(policy.authorize(input))).status, 401);
  }
  assert.equal(metadataCalls, 0);
  const input = request(undefined, {
    headers: { cookie: "session=owner; CF_Authorization=sso", "cf-access-jwt-assertion": "owner" },
  });
  assert.equal((await run(policy.authorize(input))).scope, "read");
  for (const operation of operations.filter((value) => value.scope === "write")) {
    const write = operationRequest(operation);
    write.headers.set("cookie", "session=owner; CF_Authorization=sso");
    assert.equal((await failure(policy.authorize(write))).status, 401);
  }
  assert.equal(metadataCalls, 1);
});

test("defensive ready/visibility/ownership checks reject incorrectly returned metadata", async () => {
  for (const repository of [
    { ...row, status: "creating" },
    { ...row, status: "failed" },
    { ...row, visibility: "private" },
  ] satisfies RepositoryMetadata[]) {
    const { credentials } = harness(nonowner);
    const policy = makeGitPolicy(
      credentials,
      { findAuthorized: () => Effect.succeed(repository) },
      origin,
    );
    assert.equal((await failure(policy.authorize(request()))).status, 404);
  }
  for (const operation of operations.filter((value) => value.scope === "write")) {
    assert.equal(
      (await failure(harness(nonowner).policy.authorize(operationRequest(operation)))).status,
      404,
    );
  }
});

test("policy error responses contain only fixed safe bodies and headers, with a constant realm", async () => {
  for (const status of [400, 401, 404, 405, 413, 415, 503, 200, 302, 999, NaN]) {
    const error = new GitPolicyError({ status });
    Object.assign(error, { cause: row, message: "secret-token private-subject upstream-debug" });
    const response = policyErrorResponse(error);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(
      response.headers.get("www-authenticate"),
      status === 401 ? 'Basic realm="Simple Repos"' : null,
    );
    assert.equal(response.headers.get("retry-after"), response.status === 503 ? "5" : null);
    for (const name of ["set-cookie", "location", "authorization", "x-debug"])
      assert.equal(response.headers.get(name), null);
    const body = await response.text();
    for (const sensitive of [
      "secret-token",
      "private-subject",
      "upstream-debug",
      row.artifactName,
      row.requestKey,
      row.ownerId,
      row.description,
    ]) {
      assert.ok(!body.includes(sensitive ?? "SHOULD-NOT-APPEAR"));
    }
    if (![400, 401, 404, 405, 413, 415, 503].includes(status)) assert.equal(response.status, 503);
  }
});

test("all four operations check expiry/revocation afresh and never cache primary rows", async () => {
  const token = `sr_${"a".repeat(64)}`;
  const authorization = `Basic ${btoa(`alice:${token}`)}`;
  let now = 1000;
  let revoked = false;
  let generation = 0;
  const events: string[] = [];
  const credentials = makeGitCredentials(
    {
      credential: (username, digest, time) =>
        Effect.sync(() => {
          events.push("credential-primary");
          assert.equal(username, "alice");
          assert.match(digest, /^[a-f0-9]{64}$/);
          assert.equal(time, now);
          return !revoked && time < 2000
            ? {
                id: "alice-id",
                username: "alice",
                email: "private-email",
                accessSub: "private-subject",
                accessIssuer: "private-issuer",
                createdAt: row.createdAt,
              }
            : undefined;
        }),
      issueCredential: () => Effect.fail(new PersistenceError({ reason: "unavailable" })),
      credentials: () => Effect.succeed([]),
      revokeCredential: () => Effect.void,
    },
    () => now,
  );
  const policy = makeGitPolicy(
    credentials,
    {
      findAuthorized: () =>
        Effect.sync(() => {
          events.push("metadata-primary");
          return { ...row, defaultBranch: `branch-${++generation}` };
        }),
    },
    origin,
  );
  for (const operation of operations) {
    assert.equal(
      (await run(policy.authorize(operationRequest(operation, authorization)))).repository
        .defaultBranch,
      `branch-${generation}`,
    );
  }
  assert.equal(generation, 4);
  assert.deepEqual(
    events,
    Array.from({ length: 4 }, () => ["credential-primary", "metadata-primary"]).flat(),
  );
  now = 2000;
  for (const operation of operations) {
    assert.equal(
      (await failure(policy.authorize(operationRequest(operation, authorization)))).status,
      401,
    );
  }
  now = 1000;
  revoked = true;
  for (const operation of operations) {
    assert.equal(
      (await failure(policy.authorize(operationRequest(operation, authorization)))).status,
      401,
    );
  }
  assert.equal(generation, 4);
  assert.deepEqual(
    events.slice(8),
    Array.from({ length: 8 }, () => "credential-primary"),
  );
});

test("canonical allowed names retain exact spelling, and preserved raw path aliases are rejected", async () => {
  for (const [username, name] of [
    ["alice", "dot.name_1-2"],
    ["123", "a"],
    ["a".repeat(39), "b".repeat(100)],
  ]) {
    const calls: unknown[] = [];
    const { credentials } = harness(owner);
    const policy = makeGitPolicy(
      credentials,
      {
        findAuthorized: (owner, repository) => {
          calls.push([owner, repository]);
          return Effect.succeed({ ...row, owner, name: repository });
        },
      },
      origin,
    );
    await run(policy.authorize(request(undefined, {}, `${origin}/${username}/${name}.git/`)));
    assert.deepEqual(calls, [[username, name]]);
  }
  for (const alias of [
    `${origin}/other/../alice/project.git/info/refs?service=git-upload-pack`,
    `${origin}/other/%2e%2e/alice/project.git/info/refs?service=git-upload-pack`,
    `${origin}/alice/project.git/%2e/info/refs?service=git-upload-pack`,
  ]) {
    const input = request();
    Object.defineProperty(input, "url", { value: alias });
    const { calls, policy } = harness(owner);
    assert.equal((await failure(policy.authorize(input))).status, 400);
    assert.deepEqual(calls, []);
  }
});

test("Git-Protocol is bounded printable ASCII and stays unchanged for parent forwarding", async () => {
  for (const operation of operations) {
    for (const value of [
      undefined,
      "",
      "version=1",
      "version=2:agent=git/2.47.0",
      " !~",
      "a".repeat(1024),
    ]) {
      const input = operationRequest(operation);
      if (value !== undefined) input.headers.set("git-protocol", value);
      const original = input.headers.get("git-protocol");
      const { calls, policy } = harness(owner);
      await run(policy.authorize(input));
      assert.equal(input.headers.get("git-protocol"), original);
      assert.equal(calls.length, 2);
    }
    for (const value of [
      "a".repeat(1025),
      "version=2\t:agent=git",
      "version=2\x7f",
      "version=2\u0080",
      "version=2\0",
      "version=2\x01",
      "version=2\x1f",
      "version=2\n",
      "version=2\r",
      "version=2\u2028",
      "version=2😀",
    ]) {
      const input = operationRequest(operation);
      // Native Headers prohibits some wire controls/non-byte Unicode itself;
      // simulate preserved inbound values so policy's own guard is exercised.
      const get = input.headers.get.bind(input.headers);
      Object.defineProperty(input.headers, "get", {
        value: (name: string) => (name.toLowerCase() === "git-protocol" ? value : get(name)),
      });
      const { calls, policy } = harness(owner);
      assert.equal((await failure(policy.authorize(input))).status, 400, JSON.stringify(value));
      assert.deepEqual(calls, []);
    }
  }
  const input = request(undefined, { headers: { "git-protocol": "version=2\t:agent=git" } });
  const { calls, policy } = harness(owner);
  assert.equal((await failure(policy.authorize(input))).status, 400);
  assert.deepEqual(calls, []);
});

test("a supplied Host must match the canonical URL authority before any lookup", async () => {
  for (const operation of operations) {
    for (const host of [undefined, "repos.example.invalid", "REPOS.EXAMPLE.INVALID"]) {
      const input = operationRequest(operation);
      if (host !== undefined) input.headers.set("host", host);
      await run(harness(owner).policy.authorize(input));
    }
    for (const host of [
      "",
      "evil.example.invalid",
      "repos.example.invalid.evil",
      "repos.example.invalid:8443",
      "repos.example.invalid:443",
      "repos.example.invalid.",
      "user@repos.example.invalid",
      "https://repos.example.invalid",
      "repos.example.invalid/path",
      "repos.example.invalid?query",
      "repos.example.invalid#fragment",
      "repos.example.invalid, repos.example.invalid",
      "repos.example.invalid\t:443",
    ]) {
      const input = operationRequest(operation);
      input.headers.set("host", host);
      const { calls, policy } = harness(owner);
      assert.equal((await failure(policy.authorize(input))).status, 400, host);
      assert.deepEqual(calls, []);
    }
  }
  const configured = "https://repos.example.invalid:8443";
  const input = request(
    undefined,
    { headers: { host: "REPOS.EXAMPLE.INVALID:8443" } },
    `${configured}${base}`,
  );
  const { calls, policy } = harness(owner, row, configured);
  await run(policy.authorize(input));
  assert.equal(calls.length, 2);
  input.headers.set("host", "repos.example.invalid");
  calls.length = 0;
  assert.equal((await failure(policy.authorize(input))).status, 400);
  assert.deepEqual(calls, []);
});

test("discovery and pack query fragments never reach authentication or metadata", async () => {
  for (const operation of operations) {
    const route = operation.discovery
      ? `info/refs?service=${operation.service}`
      : operation.service;
    for (const fragment of [
      "#",
      "#fragment",
      "#?service=git-upload-pack",
      "#service=git-receive-pack",
    ]) {
      const input = new Request(`${origin}${base}${route}${fragment}`, {
        method: operation.discovery ? "GET" : "POST",
        headers: operation.discovery
          ? {}
          : { "content-type": `application/x-${operation.service}-request` },
      });
      const { calls, policy } = harness(owner);
      assert.equal((await failure(policy.authorize(input))).status, 400);
      assert.deepEqual(calls, []);
    }
    const encodedQueryFragment = operation.discovery
      ? `info/refs?service=${operation.service}%23fragment`
      : `${operation.service}?%23fragment`;
    const input = new Request(`${origin}${base}${encodedQueryFragment}`, {
      method: operation.discovery ? "GET" : "POST",
      headers: operation.discovery
        ? {}
        : { "content-type": `application/x-${operation.service}-request` },
    });
    const { calls, policy } = harness(owner);
    assert.equal((await failure(policy.authorize(input))).status, 400);
    assert.deepEqual(calls, []);
  }
});
