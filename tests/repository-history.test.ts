import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { renderToStaticMarkup } from "react-dom/server";
import { RepositoryHistory } from "../src/modules/repositories/components/repository-history";
import { RepositoryError } from "../src/modules/repositories/domain/input";
import { ArtifactError } from "../src/modules/repositories/server/artifacts";
import { type makeRepositoryReads, SnapshotError } from "../src/modules/repositories/server/reads";

const sha = "a".repeat(40);
const nextSha = "b".repeat(40);
const repository = {
  owner: "alice",
  name: "repo",
  description: "",
  visibility: "public" as const,
  createdAt: "2026-11-25",
  defaultBranch: "main",
  isOwner: false,
};
const commit = {
  hash: sha,
  treeHash: nextSha,
  message: "Healthy history\n\nFull details",
  parents: [],
  author: { name: "Author", email: "author@example.test" },
  committer: { name: "Committer", email: "committer@example.test" },
  authoredAt: 1,
  committedAt: 2,
};
function fixture() {
  const calls: string[] = [];
  const reads: Pick<
    ReturnType<typeof makeRepositoryReads>,
    "resolve" | "history" | "branches" | "browse"
  > = {
    browse: () => {
      throw new Error("History page must never read tree/README through browse");
    },
    resolve: (request, selection) => {
      calls.push("resolve");
      assert.equal(request.viewerId, "verified");
      assert.notEqual(selection?.kind, "commit");
      return Effect.succeed({
        kind: "resolved",
        repository,
        revision: sha,
        branches: [{ name: "main", hash: sha }],
        selectedBranch: "main",
      });
    },
    history: (request, revision, cursor) => {
      calls.push("history");
      assert.equal(request.viewerId, "verified");
      assert.equal(revision, sha);
      assert.equal(cursor, "bound-cursor");
      return Effect.succeed({
        repository,
        revision: sha,
        result: { commits: [commit], hasMore: true, next: "older-cursor" },
      });
    },
    branches: () => {
      calls.push("branches");
      return Effect.succeed({ repository, branches: [{ name: "main", hash: nextSha }] });
    },
  };
  const props = {
    reads,
    request: { owner: "alice", name: "repo", viewerId: "verified" },
    selection: { kind: "commit" as const, hash: sha },
    cursor: "bound-cursor",
    base: "/alice/repo",
    path: ["src", "file.ts"],
    canonicalOrigin: "https://firstparty.test",
  };
  return { calls, reads, props };
}
test("pinned history page calls history directly and survives ref discovery failures", async () => {
  const f = fixture();
  f.reads.resolve = () => {
    throw new Error("Pinned history must not resolve branch/default");
  };
  f.reads.branches = () => {
    f.calls.push("branches");
    return Effect.fail(new ArtifactError({ reason: "unavailable" }));
  };
  const output = renderToStaticMarkup(await RepositoryHistory(f.props));
  assert.deepEqual(f.calls, ["history", "branches"]);
  assert.match(output, /Healthy history/);
  assert.match(output, /First-parent history/);
  assert.match(output, /Retry this view/);
  assert.match(
    output,
    new RegExp(`commits\\?rev=${sha}&amp;cursor=older-cursor&amp;path=src&amp;path=file.ts`),
  );
  assert.doesNotMatch(output, /fresh start/);
});
test("branch/default history pages resolve without content reads and retain the opened snapshot", async () => {
  for (const selection of [{ kind: "default" }, { kind: "branch", name: "main" }] as const) {
    const f = fixture();
    const output = renderToStaticMarkup(await RepositoryHistory({ ...f.props, selection }));
    assert.deepEqual(f.calls, ["resolve", "history"]);
    assert.match(output, /Healthy history/);
    assert.match(output, new RegExp(`commit/${sha}\\?rev=${sha}`));
    assert.match(output, /https:\/\/firstparty.test\/alice\/repo.git/);
  }
});
test("missing default offers remaining branches without invoking history or substituting a revision", async () => {
  const f = fixture();
  f.reads.resolve = () => {
    f.calls.push("resolve");
    return Effect.fail(new RepositoryError({ reason: "default_missing" }));
  };
  const output = renderToStaticMarkup(
    await RepositoryHistory({ ...f.props, selection: { kind: "default" } }),
  );
  assert.deepEqual(f.calls, ["resolve", "branches"]);
  assert.match(output, /established default branch is missing/);
  assert.match(output, /commits\?ref=main&amp;path=src&amp;path=file.ts/);
  assert.doesNotMatch(output, /Healthy history|fresh start/);
});
test("uncertain initialization is retryable, while confirmed empty history offers first-push instructions", async () => {
  const f = fixture();
  f.reads.resolve = () => Effect.fail(new RepositoryError({ reason: "initializing" }));
  const uncertain = renderToStaticMarkup(
    await RepositoryHistory({ ...f.props, selection: { kind: "default" } }),
  );
  assert.match(uncertain, /not known to be empty/);
  assert.doesNotMatch(uncertain, /fresh start|Healthy history/);
  assert.deepEqual(f.calls, []);
  f.reads.resolve = () => Effect.succeed({ kind: "empty", repository, branches: [] });
  const empty = renderToStaticMarkup(
    await RepositoryHistory({ ...f.props, selection: { kind: "default" } }),
  );
  assert.match(empty, /fresh start/);
  assert.match(empty, /git push -u origin main/);
  assert.deepEqual(f.calls, []);
});
test("failed pinned history retries the same SHA and cursor without attempting content or refs", async () => {
  const f = fixture();
  f.reads.history = () => {
    f.calls.push("history");
    return Effect.fail(new SnapshotError({ reason: "timeout", revision: sha }));
  };
  const output = renderToStaticMarkup(await RepositoryHistory(f.props));
  assert.deepEqual(f.calls, ["history"]);
  assert.match(output, new RegExp(`commits\\?rev=${sha}&amp;cursor=bound-cursor`));
  assert.doesNotMatch(output, /Healthy history|fresh start/);
});
