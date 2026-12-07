/** TEST ONLY. Runs the unmodified built application's normal routes with a local
 * Artifacts double. Never deploy this entry point. The production config never imports it. */
import application from "../../../src/worker";

export * from "../../../src/worker";

const revision = "a".repeat(40),
  tree = "b".repeat(40),
  child = "c".repeat(40),
  blob = "d".repeat(40);
const pkt = (text: string) =>
  (new TextEncoder().encode(text).length + 4).toString(16).padStart(4, "0") + text;
// Fail closed: all global outbound traffic is denied except this synthetic Git advertisement.
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
  );
  if (
    url.hostname === "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.artifacts.cloudflare.net" &&
    [
      "/git/simplerepos/local-docs.git/info/refs",
      "/git/simplerepos/local-empty.git/info/refs",
    ].includes(url.pathname)
  )
    return new Response(
      url.pathname.includes("local-empty.git")
        ? "0000"
        : `${pkt(`${revision} refs/heads/main\0multi_ack\n`)}0000`,
      {
        headers: { "content-type": "application/x-git-upload-pack-advertisement" },
      },
    );
  throw Error("Test Worker forbids outbound requests");
}) as typeof fetch;
export default {
  async fetch(request: Request, env: CloudflareEnv, ctx: ExecutionContext) {
    const assets = env.ASSETS;
    if (!assets) throw Error("Missing local fixture assets");
    const commit: ArtifactsCommitMetadata = {
      hash: revision,
      treeHash: tree,
      message: "Local Markdown fixture",
      parents: [],
      author: { name: "Fixture", email: "fixture@example.invalid" },
      committer: { name: "Fixture", email: "fixture@example.invalid" },
      authoredAt: 1,
      committedAt: 1,
    };
    const repo = {
      info: async () => ({
        id: "local-docs",
        name: "local-docs",
        remote:
          "https://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.artifacts.cloudflare.net/git/simplerepos/local-docs.git",
        readOnly: false,
        lastPushAt: "2026-01-01T00:00:00Z",
      }),
      createToken: async () => {
        const expires = Math.floor(Date.now() / 1000) + 60;
        return {
          id: "fixture",
          scope: "read",
          plaintext: `fixture?expires=${expires}`,
          expiresAt: new Date(expires * 1000).toISOString(),
        };
      },
      revokeToken: async () => true,
      readCommit: async (hash: string) => (hash === revision ? commit : null),
      async log({ ref, limit = 50, offset = 0 }: Parameters<ArtifactsRepo["log"]>[0] = {}) {
        // Match observed provider behavior: neither HEAD nor refs/heads/main resolves.
        return (ref === "main" || ref === revision) && offset === 0 && limit > 0 ? [commit] : [];
      },
      readTree: async (hash: string) =>
        hash === tree
          ? [
              { name: "README.md", type: "blob", mode: "100644", hash: blob },
              { name: "docs", type: "tree", mode: "40000", hash: child },
            ]
          : [{ name: "SCHEMA.md", type: "blob", mode: "100644", hash: blob }],
      readBlob: async () =>
        new Blob([
          await (
            await assets.fetch(new Request("https://assets.invalid/__markdown-fixture.md"))
          ).text(),
        ]),
      [Symbol.dispose]: () => {},
    };
    const binding = {
      get: async (name: string) => {
        if (!["local-docs", "local-empty"].includes(name)) throw Error("unknown fixture");
        return name === "local-docs"
          ? repo
          : {
              ...repo,
              readCommit: async () => null,
              log: async () => [],
              info: async () => ({
                ...(await repo.info()),
                lastPushAt: null,
                id: name,
                name,
                remote:
                  "https://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.artifacts.cloudflare.net/git/simplerepos/local-empty.git",
              }),
            };
      },
    };
    return application.fetch(
      request,
      {
        ...env,
        ARTIFACTS: binding as unknown as CloudflareEnv["ARTIFACTS"],
        ARTIFACTS_ACCOUNT_ID: "a".repeat(32) as CloudflareEnv["ARTIFACTS_ACCOUNT_ID"],
      },
      ctx,
    );
  },
};
