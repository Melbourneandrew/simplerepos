import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import {
  decodeArtifactConfiguration,
  normalizeRepositoryName,
  repositoryInput,
} from "../src/modules/repositories/domain/input";

const run = Effect.runPromise;
test("repository inputs normalize names, default private and bound fields", async () => {
  assert.equal(await run(normalizeRepositoryName("  Dot_Name-1  ")), "dot_name-1");
  for (const name of [".", "..", "thing.GIT", "a/b", "a\\b", "", "a".repeat(101), "naïve", 1])
    await assert.rejects(run(normalizeRepositoryName(name)));
  for (const name of ["-", "_", ".hidden", "a".repeat(100)])
    assert.equal(await run(normalizeRepositoryName(name)), name);
  const input = { name: "Example", requestKey: "a".repeat(64) };
  assert.deepEqual(await run(repositoryInput(input)), {
    ...input,
    name: "example",
    description: "",
    visibility: "private",
  });
  assert.equal(
    (await run(repositoryInput({ ...input, description: "a".repeat(180) }))).description.length,
    180,
  );
  for (const invalid of [
    { description: "a".repeat(181) },
    { visibility: "PUBLIC" },
    { requestKey: "bad" },
    { requestKey: `${"a".repeat(64)}\n` },
  ])
    await assert.rejects(run(repositoryInput({ ...input, ...invalid })));
});
test("deployment mapping configuration excludes URL and namespace injection", async () => {
  const configuration = { accountId: "a".repeat(32), namespace: "simplerepos" };
  assert.deepEqual(await run(decodeArtifactConfiguration(configuration)), configuration);
  for (const namespace of ["../other", "/other", "x?y", "x#z", "x\\y", "simplerepos\n", ""])
    await assert.rejects(run(decodeArtifactConfiguration({ ...configuration, namespace })));
  await assert.rejects(
    run(decodeArtifactConfiguration({ ...configuration, accountId: "https://attacker.invalid" })),
  );
});
