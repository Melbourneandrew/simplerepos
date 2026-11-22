import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Result } from "effect";
import {
  prepareRepository,
  validateRepositoryName,
} from "../src/modules/repositories/domain/create-repository";
import type { Repo } from "../src/modules/repositories/domain/repository";

const input = { name: "my-repo", description: "A project", visibility: "private" };
test("defaults supplied by the boundary remain private and create an empty repository", async () => {
  const repo = await Effect.runPromise(prepareRepository(input, "andrew", []));
  assert.equal(repo.visibility, "private");
  assert.equal(repo.owner, "andrew");
  assert.equal(repo.empty, true);
});
test("rejects reserved names, path traversal, mixed case, and oversized names", async () => {
  for (const name of ["auth", "design", "../other", "UPPER", "trailing-", "a".repeat(40)]) {
    const result = await Effect.runPromise(validateRepositoryName(name).pipe(Effect.result));
    assert.equal(Result.isFailure(result), true, name);
  }
});
test("rejects duplicate names for an owner but permits another owner", async () => {
  const existing: Repo = {
    owner: "andrew",
    ...input,
    visibility: "private",
    language: "Empty",
    updated: "just now",
    empty: true,
  };
  const result = await Effect.runPromise(
    prepareRepository(input, "andrew", [existing]).pipe(Effect.result),
  );
  assert.equal(Result.isFailure(result), true);
  const different = await Effect.runPromise(prepareRepository(input, "someone-else", [existing]));
  assert.equal(different.owner, "someone-else");
});
test("rejects invalid visibility and oversized descriptions", async () => {
  for (const data of [
    { ...input, visibility: "internal" },
    { ...input, description: "a".repeat(181) },
  ]) {
    const result = await Effect.runPromise(
      prepareRepository(data, "andrew", []).pipe(Effect.result),
    );
    assert.equal(Result.isFailure(result), true);
  }
});
