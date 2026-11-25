import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { repositoryRaw } from "../src/modules/repositories/browser/raw";
import { rawUrl } from "../src/modules/repositories/browser/urls";
import { RepositoryError } from "../src/modules/repositories/domain/input";
import { type makeRepositoryReads, SnapshotError } from "../src/modules/repositories/server/reads";

const sha = "b".repeat(40);
const params = { username: "alice", repo: "private" };
const rawRequest = (suffix = rawUrl("/alice/private", sha, ["src", "%2f", "a b.txt"])) =>
  new Request(`https://firstparty.test${suffix}`);
type Raw = ReturnType<typeof makeRepositoryReads>["raw"];
const repository = {
  owner: "alice",
  name: "private",
  description: "",
  visibility: "private" as const,
  createdAt: "2026-11-25T00:00:00.000Z",
  defaultBranch: "main",
  isOwner: true,
};
test("raw forwards verified viewer, immutable commit and once-decoded repeated path segments", async () => {
  const raw: Raw = (request, revision, path) => {
    assert.deepEqual(request, { owner: "alice", name: "private", viewerId: "verified-user" });
    assert.equal(revision, sha);
    assert.deepEqual(path, ["src", "%2f", "a b.txt"]);
    return Effect.succeed({
      repository,
      revision: sha,
      result: { blob: new Blob(["<script>not executable</script>"]), name: "a b.txt" },
    });
  };
  const response = await repositoryRaw(rawRequest(), params, async () => ({
    viewer: { id: "verified-user" },
    reads: { raw },
  }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/octet-stream");
  assert.match(response.headers.get("content-disposition") ?? "", /attachment;.*a%20b.txt/);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.match(response.headers.get("content-security-policy") ?? "", /sandbox/);
  assert.equal(await response.text(), "<script>not executable</script>");
});
test("raw rejects missing/duplicate revisions and malformed/oversized paths before acquiring context", async () => {
  let calls = 0;
  const unavailable = async (): Promise<never> => {
    calls++;
    throw new Error("must not execute");
  };
  for (const suffix of [
    `/alice/private/raw?path=x`,
    `/alice/private/raw?rev=${sha}&rev=${sha}&path=x`,
    `/alice/private/raw?rev=main&path=x`,
    `/alice/private/raw?rev=${sha}&path=..`,
    `/alice/private/raw?rev=${sha}&path=a%2Fb`,
    `/alice/private/raw?rev=${sha}&path=a%5Cb`,
    `/alice/private/raw?rev=${sha}`,
    rawUrl("/alice/private", sha, Array(33).fill("x")),
  ]) {
    const response = await repositoryRaw(rawRequest(suffix), params, unavailable);
    assert.equal(response.status, 400, suffix);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
  assert.equal(calls, 0);
});
test("raw fails closed on context dependency errors without disclosing secrets", async () => {
  const response = await repositoryRaw(rawRequest(), params, async () => {
    throw new Error("PRIVATE_BINDING_SECRET");
  });
  assert.equal(response.status, 503);
  assert.match(await response.text(), /temporarily unavailable/);
});
test("unknown and denied raw reads are indistinguishable; no fixture or cookie fallback", async () => {
  const raw: Raw = (request) => {
    assert.equal(request.viewerId, undefined);
    return Effect.fail(new RepositoryError({ reason: "not_found" }));
  };
  const request = rawRequest();
  request.headers.set("cookie", "preview_username=alice");
  const response = await repositoryRaw(request, params, async () => ({
    viewer: undefined,
    reads: { raw },
  }));
  assert.equal(response.status, 404);
  assert.equal(await response.text(), "File unavailable.");
});
test("raw maps bounded/unsupported/transient results without returning partial data", async () => {
  for (const [reason, status, message] of [
    ["oversized", 413, /10 MiB.*Git/],
    ["unsupported", 415, /regular file/],
    ["timeout", 503, /Retry this pinned URL/],
    ["missing_path", 404, /File unavailable/],
  ] as const) {
    const raw: Raw = () => Effect.fail(new SnapshotError({ reason, revision: sha }));
    const response = await repositoryRaw(rawRequest(), params, async () => ({
      viewer: undefined,
      reads: { raw },
    }));
    assert.equal(response.status, status);
    assert.match(await response.text(), message);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
});
