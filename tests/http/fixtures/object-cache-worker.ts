/** Local-only entry point. Never deploy. All requests go through the built application. */
import { AsyncLocalStorage } from "node:async_hooks";
import application from "../../../src/worker";

export * from "../../../src/worker";

const first = "a".repeat(40);
const second = "b".repeat(40);
const fileText = "Immutable fixture file\n";
const repoName = "sr-00000000-0000-4000-8000-000000000001";
const root = "c".repeat(40),
  docs = "d".repeat(40),
  readme = "e".repeat(40),
  file = "f".repeat(40);
const stamp = "2026-01-01T00:00:00Z";
const identity = { name: "Local Fixture", email: "fixture@example.invalid" };
const metadata = (hash: string): ArtifactsCommitMetadata | null =>
  hash === first || hash === second
    ? {
        hash,
        treeHash: root,
        message: hash === first ? "Fixture initial commit" : "Fixture pushed commit",
        parents: hash === first ? [] : [first],
        author: identity,
        committer: identity,
        authoredAt: 1767225600,
        committedAt: 1767225600,
      }
    : null;

const database = new AsyncLocalStorage<D1Database>();
const account = "a".repeat(32);
const remote = `https://${account}.artifacts.cloudflare.net/git/local-fixture/${repoName}.git`;
const count = (db: D1Database, method: string, detail = "") =>
  db.prepare("INSERT INTO fixture_calls(method,detail) VALUES (?,?)").bind(method, detail).run();
const pkt = (line: string) =>
  (new TextEncoder().encode(line).length + 4).toString(16).padStart(4, "0") + line;

// Never delegate to the original fetch, even for unrecognized local requests.
globalThis.fetch = async (input, init) => {
  const db = database.getStore();
  const request = new Request(input, init);
  if (
    !db ||
    request.url !== `${remote}/info/refs?service=git-upload-pack` ||
    request.method !== "GET" ||
    request.headers.get("authorization") !== `Basic ${btoa("x:local-fixture")}` ||
    request.headers.get("git-protocol") !== "version=1"
  )
    throw Error("Object-cache fixture denies outbound requests");
  await count(db, "advertise");
  const { results } = await db
    .prepare("SELECT name, hash FROM fixture_refs ORDER BY name")
    .all<{ name: string; hash: string }>();
  return new Response(
    `${results.map(({ name, hash }, i) => pkt(`${hash} ${name}${i ? "" : "\0multi_ack"}\n`)).join("")}0000`,
    { headers: { "content-type": "application/x-git-upload-pack-advertisement" } },
  );
};

function binding(db: D1Database) {
  return {
    async delete(name: string) {
      if (name !== repoName) throw Error("Unknown fixture repository");
      const result = await db.prepare("DELETE FROM fixture_provider").run();
      return result.meta.changes === 1;
    },
    async get(name: string) {
      await count(db, "get", name);
      if (name !== repoName) throw Error("Unknown fixture repository");
      return {
        async info() {
          await count(db, "info");
          const state = await db
            .prepare("SELECT provider_id, last_push_at FROM fixture_provider")
            .first<{ provider_id: string; last_push_at: string | null }>();
          if (!state) throw Error("Missing fixture provider state");
          return {
            id: state.provider_id,
            name,
            remote,
            description: null,
            defaultBranch: "main",
            readOnly: false,
            createdAt: stamp,
            updatedAt: state.last_push_at ?? stamp,
            lastPushAt: state.last_push_at,
            source: null,
          };
        },
        async createToken(scope, ttl) {
          await count(db, "token");
          if (scope !== "read" || ttl !== 60) throw Error("Unexpected fixture token request");
          const expires = Math.floor(Date.now() / 1000) + ttl;
          return {
            id: "local-read-token",
            scope,
            plaintext: `local-fixture?expires=${expires}`,
            expiresAt: new Date(expires * 1000).toISOString(),
          };
        },
        async revokeToken(id) {
          await count(db, "revoke");
          return id === "local-read-token";
        },
        async log({ ref, limit, offset = 0 } = {}) {
          const commitId = ref !== undefined && /^[a-f0-9]{40}$/.test(ref);
          await count(db, commitId ? "historyLog" : "refLog", `${ref}:${limit}:${offset}`);
          // Observed provider contract: short main and full SHA work, but HEAD and
          // refs/heads/main do not. Model a possible SHA/tag collision conservatively;
          // precedence for ambiguous short names is not a provider guarantee.
          if (!ref || ref === "HEAD" || ref.startsWith("refs/")) return [];
          const head = commitId
            ? ref
            : await db
                .prepare("SELECT hash FROM fixture_refs WHERE name IN (?, ?) ORDER BY name LIMIT 1")
                .bind(`refs/heads/${ref}`, `refs/tags/${ref}`)
                .first<string>("hash");
          // log returns provider metadata, not another binding readCommit call.
          const chain: ArtifactsCommitMetadata[] = [];
          for (
            let commit = head ? metadata(head) : null;
            commit;
            commit = metadata(commit.parents[0])
          )
            chain.push(commit);
          return chain.slice(offset, offset + (limit ?? 50));
        },
        async readCommit(hash) {
          await count(db, "commit", hash);
          return metadata(hash);
        },
        async readTree(hash) {
          await count(db, "tree", hash);
          if (hash === root)
            return [
              { name: "README.md", type: "blob", mode: "100644", hash: readme },
              { name: "docs", type: "tree", mode: "40000", hash: docs },
            ];
          return hash === docs
            ? [{ name: "note.txt", type: "blob", mode: "100644", hash: file }]
            : null;
        },
        async readBlob(hash) {
          await count(db, "blob", hash);
          if (hash === readme)
            return new Blob(["# Fixture README\n\nSmall local cache example.\n"]);
          return hash === file ? new Blob([fileText]) : null;
        },
        [Symbol.dispose]() {},
      } satisfies Pick<
        ArtifactsRepo,
        | "info"
        | "createToken"
        | "revokeToken"
        | "log"
        | "readCommit"
        | "readTree"
        | "readBlob"
        | typeof Symbol.dispose
      >;
    },
  };
}

export default {
  fetch(request: Request, env: CloudflareEnv, ctx: ExecutionContext) {
    return database.run(env.DB, () =>
      application.fetch(
        request,
        { ...env, ARTIFACTS: binding(env.DB) as unknown as CloudflareEnv["ARTIFACTS"] },
        ctx,
      ),
    );
  },
};
