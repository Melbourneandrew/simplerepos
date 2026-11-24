import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import {
  directoryCursor,
  historyCursor,
  readDirectoryCursor,
  readHistoryCursor,
} from "../src/modules/repositories/domain/cursors";

const run = Effect.runPromise;
test("directory cursors bind literal query, listing scope and current viewer", async () => {
  const binding = { scope: "owner:alice", viewer: "alice-id", query: "Café %_" };
  const after = { owner: "alice", name: "repo" };
  const cursor = directoryCursor(after, binding);
  assert.deepEqual(await run(readDirectoryCursor(cursor, binding)), after);
  assert.equal(await run(readDirectoryCursor(undefined, binding)), undefined);
  for (const change of [{ scope: "public" }, { viewer: "bob-id" }, { query: "changed" }])
    await assert.rejects(run(readDirectoryCursor(cursor, { ...binding, ...change })));
  for (const malformed of ["%", `${cursor}\n`, "a".repeat(4097), btoa("{}"), "____"])
    await assert.rejects(run(readDirectoryCursor(malformed, binding)));
});
test("history cursors bind repository, immutable commit and safe 50-row position", async () => {
  const commit = "a".repeat(40);
  const cursor = historyCursor("repository", commit, 50);
  assert.equal(await run(readHistoryCursor(cursor, "repository", commit)), 50);
  assert.equal(await run(readHistoryCursor(undefined, "repository", commit)), 0);
  await assert.rejects(run(readHistoryCursor(cursor, "other", commit)));
  await assert.rejects(run(readHistoryCursor(cursor, "repository", "b".repeat(40))));
  for (const offset of [-50, 1, NaN, Infinity, Number.MAX_SAFE_INTEGER])
    await assert.rejects(
      run(readHistoryCursor(historyCursor("repository", commit, offset), "repository", commit)),
    );
  await assert.rejects(
    run(
      readHistoryCursor(
        historyCursor("repository", `${commit}\n`, 50),
        "repository",
        `${commit}\n`,
      ),
    ),
  );
});
