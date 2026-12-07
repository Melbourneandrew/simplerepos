import assert from "node:assert/strict";
import { test } from "node:test";
import { PublicObjectCache } from "../src/modules/repositories/server/object-cache";

const a = "a".repeat(40),
  b = "b".repeat(40),
  c = "c".repeat(40);
test("public object cache stages writes, isolates identities/types/variants and copies values", async () => {
  const cache = new PublicObjectCache();
  const scope = cache.scope(["installation", "repo", "provider-id"]);
  const value = { nested: { value: "original" } };
  scope.putJson("commit", a, value);
  assert.equal(cache.scope(["installation", "repo", "provider-id"]).json("commit", a), undefined);
  value.nested.value = "mutated";
  scope.putBlob(a, 512, new Blob(["bytes"]));
  scope.publish();
  const first = scope.json("commit", a) as typeof value;
  assert.equal(first.nested.value, "original");
  first.nested.value = "changed";
  assert.equal((scope.json("commit", a) as typeof value).nested.value, "original");
  assert.equal(scope.json("tree", a), undefined);
  assert.equal(scope.blob(a, 1024), undefined);
  assert.equal(await scope.blob(a, 512)?.text(), "bytes");
  for (const identity of [
    ["other", "repo", "provider-id"],
    ["installation", "other", "provider-id"],
    ["installation", "repo", "recreated"],
  ])
    assert.equal(cache.scope(identity).json("commit", a), undefined);
});
test("TTL does not slide on hits; LRU, entry and aggregate byte bounds evict safely", () => {
  let now = 0;
  const cache = new PublicObjectCache(
    { entries: 2, bytes: 400, entryBytes: 200, ttlMs: 10 },
    () => now,
  );
  const scope = cache.scope(["x"]);
  scope.putJson("commit", a, { n: 1 });
  scope.putJson("commit", b, { n: 2 });
  scope.publish();
  scope.json("commit", a);
  scope.putJson("commit", c, { n: 3 });
  scope.publish();
  assert.equal(scope.json("commit", b), undefined);
  assert.deepEqual(scope.json("commit", a), { n: 1 });
  now = 9;
  assert.ok(scope.json("commit", a));
  now = 10;
  assert.equal(scope.json("commit", a), undefined);
  scope.putJson("commit", b, "x".repeat(201));
  scope.publish();
  assert.equal(scope.json("commit", b), undefined);
  const bytes = new PublicObjectCache(
    { entries: 128, bytes: 200, entryBytes: 200, ttlMs: 10 },
    () => now,
  ).scope(["x"]);
  for (const hash of [a, b, c]) {
    bytes.putJson("commit", hash, { n: 1 });
    bytes.publish();
  }
  assert.equal(bytes.json("commit", a), undefined);
});
test("invalid hashes, excessive identities, storage errors and oversized blobs become misses", () => {
  const scope = new PublicObjectCache().scope(["x"]);
  scope.putJson("commit", "main", { n: 1 });
  scope.publish();
  assert.equal(scope.json("commit", "main"), undefined);
  scope.putBlob(a, 1024 * 1024, new Blob([new Uint8Array(512 * 1024 + 1)]));
  scope.publish();
  assert.equal(scope.blob(a, 1024 * 1024), undefined);
  const huge = new PublicObjectCache().scope(["x".repeat(4097)]);
  huge.putJson("tree", a, []);
  huge.publish();
  assert.equal(huge.json("tree", a), undefined);
  const broken = new PublicObjectCache(undefined, () => {
    throw Error("cache clock failure");
  }).scope(["x"]);
  broken.putJson("tree", a, []);
  broken.publish();
  assert.equal(broken.json("tree", a), undefined);
});

test("concurrent scopes share a staging cap and release it on discard", () => {
  const cache = new PublicObjectCache();
  const scopes = Array.from({ length: 8 }, (_, i) => cache.scope([String(i)]));
  for (const scope of scopes) scope.putBlob(a, 512 * 1024, new Blob([new Uint8Array(400 * 1024)]));
  assert.equal(scopes.filter((scope) => scope.pending()).length, 2);
  scopes[0].discard();
  scopes[0].discard();
  scopes[3].putBlob(a, 512 * 1024, new Blob([new Uint8Array(400 * 1024)]));
  assert.equal(scopes[3].pending(), true);
  for (const scope of scopes) scope.discard();
});
