import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Replace only the Next entry in this isolated Node test: touching it fails the test.
registerHooks({
  resolve(specifier, context, next) {
    return specifier.endsWith("/.open-next/worker.js")
      ? {
          url: "data:text/javascript,export default { fetch() { throw Error('NEXT_REACHED'); } }",
          shortCircuit: true,
        }
      : next(specifier, context);
  },
});
const { default: worker } = await import("../src/worker");
const env = {
  CANONICAL_ORIGIN: "https://simplrepos.com",
  SOURCE_COMMIT: "test",
  CF_VERSION_METADATA: { id: "test" },
  get DB() {
    throw Error("DATABASE_REACHED");
  },
  get ARTIFACTS() {
    throw Error("ARTIFACTS_REACHED");
  },
} as unknown as CloudflareEnv;

test("Worker bot and robots responses never invoke Next or data bindings", async () => {
  for (const host of ["simplrepos.com", "simplerepos.melbourneandrew.com", "unknown.invalid"])
    for (const path of [
      "/",
      "/robots.txt",
      "/alice/repo/tree/src?rev=abc",
      "/auth/callback",
      "/alice/repo.git/info/refs?service=git-upload-pack",
    ]) {
      const response = await worker.fetch(
        new Request(`https://${host}${path}`, {
          headers: { "user-agent": "Mozilla/5.0 (compatible; GPTBot/1.2)" },
        }),
        env,
        {} as ExecutionContext,
      );
      assert.equal(
        response.status,
        host === "unknown.invalid" ? 421 : path === "/robots.txt" ? 200 : 403,
      );
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.equal(response.headers.get("set-cookie"), null);
    }
});
test("user-directed and search agents still reach the normal Worker application", async () => {
  for (const ua of [
    "Mozilla/5.0",
    "ChatGPT-User/1.0",
    "OAI-SearchBot/1.0",
    "Googlebot/2.1",
    "git/2.47.0",
  ]) {
    await assert.rejects(
      worker.fetch(
        new Request("https://simplrepos.com/", { headers: { "user-agent": ua } }),
        env,
        {} as ExecutionContext,
      ),
      /NEXT_REACHED/,
    );
  }
});
