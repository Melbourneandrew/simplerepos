import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAdvertisement, parseRefs } from "../src/modules/git/protocol";

const pkt = (s: string) => (Buffer.byteLength(s) + 4).toString(16).padStart(4, "0") + s;
test("one complete parser retains actual tags/other refs for reconciliation but not HEAD/peeled aliases", () => {
  const a = "a".repeat(40),
    b = "b".repeat(40);
  const bytes = Buffer.from(
    `${[`${a} HEAD\0multi_ack\n`, `${a} refs/heads/main\n`, `${b} refs/tags/v1\n`, `${a} refs/tags/v1^{}\n`, `${b} refs/notes/commits\n`].map(pkt).join("")}0000`,
  );
  assert.deepEqual(parseAdvertisement(bytes), {
    branches: [{ name: "main", hash: a }],
    refs: [
      { name: "refs/heads/main", hash: a },
      { name: "refs/tags/v1", hash: b },
      { name: "refs/notes/commits", hash: b },
    ],
  });
  assert.deepEqual(parseRefs(bytes), [{ name: "main", hash: a }]);
  assert.throws(() => parseAdvertisement(bytes.subarray(0, bytes.length - 1)));
});
