import assert from "node:assert/strict";
import { test } from "node:test";
import { gitOperation, parseRefs } from "../src/modules/git/protocol";

test("only allowlisted smart HTTP methods and endpoints are accepted", () => {
  assert.equal(gitOperation("GET", "info/refs", "git-upload-pack"), "read");
  assert.equal(gitOperation("GET", "info/refs", "git-receive-pack"), "write");
  assert.equal(gitOperation("POST", "git-receive-pack", null), "write");
  assert.equal(gitOperation("POST", "git-upload-pack", null), "read");
  for (const [method, path, service] of [
    ["DELETE", "info/refs", "git-upload-pack"],
    ["GET", "HEAD", null],
    ["POST", "git-receive-pack", "git-upload-pack"],
    ["GET", "info/refs", "other"],
  ] as const)
    assert.equal(gitOperation(method, path, service), null);
});
test("reads packet lengths as bytes, retains slash branch names, ignores tags", () => {
  const packet = (text: string) =>
    (new TextEncoder().encode(text).length + 4).toString(16).padStart(4, "0") + text;
  const hash = "a".repeat(40);
  const payload =
    packet("# service=git-upload-pack\n") +
    "0000" +
    packet(`${hash} HEAD\0symref=HEAD:refs/heads/main\n`) +
    packet(`${hash} refs/heads/feat/日本語\n`) +
    packet(`${hash} refs/tags/v1\n`) +
    "0000";
  assert.deepEqual(parseRefs(new TextEncoder().encode(payload)), [{ name: "feat/日本語", hash }]);
  assert.deepEqual(parseRefs(new TextEncoder().encode("0008aa")), []);
});
