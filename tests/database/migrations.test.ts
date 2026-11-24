import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const wrangler = join(root, "node_modules/wrangler/bin/wrangler.js");

test("committed migrations apply and enforce constraints in isolated local D1", () => {
  const state = mkdtempSync(join(tmpdir(), "simplerepos-d1-test-"));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CI: "1",
    WRANGLER_SEND_METRICS: "false",
  };
  // No command in this harness can select a remote database or needs API credentials.
  delete env.CLOUDFLARE_API_TOKEN;
  delete env.CLOUDFLARE_API_KEY;
  delete env.CLOUDFLARE_EMAIL;
  const run = (args: string[]) =>
    spawnSync(process.execPath, [wrangler, "d1", ...args, "--local", "--persist-to", state], {
      cwd: root,
      env,
      encoding: "utf8",
      timeout: 30_000,
      maxBuffer: 2 * 1024 * 1024,
    });
  const migrate = () => {
    const result = run(["migrations", "apply", "DB"]);
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  };
  const query = (sql: string) => {
    const result = run(["execute", "DB", "--command", sql, "--json"]);
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const statements = JSON.parse(result.stdout) as {
      success: boolean;
      results: Record<string, unknown>[];
    }[];
    assert.ok(statements.every((statement) => statement.success));
    return statements.flatMap((statement) => statement.results);
  };
  const rejects = (sql: string, constraint: RegExp) => {
    const result = run(["execute", "DB", "--command", sql, "--json"]);
    assert.equal(result.error, undefined);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr + result.stdout, constraint);
  };

  try {
    migrate();
    query(
      "INSERT INTO users (id, access_sub, username, email) VALUES ('u1','s1','alice','alice@example.invalid');",
    );
    query(
      "INSERT INTO repos (id, owner_id, name, artifact_name) VALUES ('r1','u1','repo','opaque-1');",
    );
    // Applying again must neither replay the migration nor destroy existing records.
    migrate();
    assert.deepEqual(query("SELECT visibility, status FROM repos WHERE id='r1'"), [
      { visibility: "private", status: "creating" },
    ]);
    assert.deepEqual(
      query(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('users','repos','sessions','tokens') ORDER BY name",
      ),
      [{ name: "repos" }, { name: "sessions" }, { name: "tokens" }, { name: "users" }],
    );
    rejects(
      "INSERT INTO repos (id, owner_id, name, artifact_name) VALUES ('r2','u1','repo','opaque-2')",
      /UNIQUE constraint failed/,
    );
    rejects("UPDATE repos SET visibility='internal' WHERE id='r1'", /CHECK constraint failed/);
    rejects(
      "INSERT INTO repos (id, owner_id, name, artifact_name) VALUES ('r3','missing','repo','opaque-3')",
      /FOREIGN KEY constraint failed/,
    );
    assert.deepEqual(query("SELECT count(*) AS count FROM repos"), [{ count: 1 }]);
  } finally {
    // Remove only the temporary database created by this test, never .wrangler or remote state.
    rmSync(state, { recursive: true, force: true });
  }
});
