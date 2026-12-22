/** Run: npx tsx tests/http/check-object-cache.ts
 * Requires a current .open-next build and Playwright Chromium; does not rebuild.
 * Starts one loopback-only Wrangler Worker, migrates fresh local D1, and deletes
 * its own process/state on exit. All fixture mutations/observations use local SQLite.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { access, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:https";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";

const root = resolve(import.meta.dirname, "../..");
const build = join(root, ".open-next");
await Promise.all([
  access(join(build, "worker.js")),
  access(join(build, "assets")),
  access(join(build, "server-functions/default/handler.mjs")),
]).catch(() => {
  throw Error("Missing built Worker. Run npm run build:worker before this check.");
});
const listener = createServer();
listener.listen(0, "127.0.0.1");
await once(listener, "listening");
const address = listener.address();
assert.ok(address && typeof address === "object");
const { port } = address;
await new Promise<void>((done) => listener.close(() => done()));
const origin = `https://127.0.0.1:${port}`;
const temp = await mkdtemp("/tmp/simplerepos-object-cache-");
const state = join(temp, "state");
const configPath = join(temp, "wrangler.json");
const wrangler = join(root, "node_modules/wrangler/bin/wrangler.js");
const env = {
  ...process.env,
  WRANGLER_SEND_METRICS: "false",
  CLOUDFLARE_INCLUDE_PROCESS_ENV: "false",
};
const first = "a".repeat(40),
  second = "b".repeat(40);
const payload = "Immutable fixture file\n";
const base = "/local-owner/objects";
const rootUrl = `${base}?rev=${first}`;
const fileUrl = `${base}/tree/docs/note.txt?rev=${first}`;
const rawUrl = `${base}/raw?rev=${first}&path=docs&path=note.txt`;
const commitUrl = `${base}/commit/${first}`;
const historyUrl = `${base}/commits?rev=${first}&path=docs&path=note.txt`;
const source = "local-object-cache-check";
const keys = [
  "get",
  "info",
  "commit",
  "tree",
  "blob",
  "refLog",
  "historyLog",
  "token",
  "revoke",
  "advertise",
] as const;
type Counts = Partial<Record<(typeof keys)[number], number>>;
const table: Record<string, Counts> = {};
let worker: ChildProcess | undefined;
let workerLog = "";
let db: DatabaseSync | undefined;

function http(path: string, session?: string) {
  return new Promise<{
    status: number | undefined;
    headers: import("node:http").IncomingHttpHeaders;
    body: string;
  }>((done, reject) => {
    const req = request(
      origin + path,
      {
        rejectUnauthorized: false,
        headers: session ? { cookie: `__Host-sr-session=${session}` } : {},
      },
      (response) => {
        response.setEncoding("utf8");
        let body = "";
        response.on("data", (chunk) => {
          body += chunk;
        });
        response.on("error", reject);
        response.on("end", () =>
          done({ status: response.statusCode, headers: response.headers, body }),
        );
      },
    );
    req.setTimeout(20_000, () => req.destroy(Error(`Timed out: ${path}`)));
    req.on("error", reject);
    req.end();
  });
}

try {
  // Select only local-compatible settings; no production bindings, routes or account ID.
  const project = JSON.parse(await readFile(join(root, "wrangler.jsonc"), "utf8"));
  await writeFile(
    configPath,
    JSON.stringify({
      name: "simplerepos-object-cache-fixture",
      main: join(root, "tests/http/fixtures/object-cache-worker.ts"),
      compatibility_date: project.compatibility_date,
      compatibility_flags: project.compatibility_flags,
      assets: { ...project.assets, directory: join(build, "assets") },
      d1_databases: [
        {
          binding: "DB",
          database_name: "object-cache-fixture",
          database_id: randomUUID(),
          migrations_dir: join(root, "drizzle"),
        },
      ],
      vars: {
        CANONICAL_ORIGIN: origin,
        SOURCE_COMMIT: source,
        ARTIFACTS_ACCOUNT_ID: "a".repeat(32),
        ARTIFACTS_NAMESPACE: "local-fixture",
      },
      version_metadata: project.version_metadata,
      dev: { enable_containers: false },
    }),
  );
  const local = ["--config", configPath, "--local", "--persist-to", state];
  const migrations = spawnSync(
    process.execPath,
    [wrangler, "d1", "migrations", "apply", "DB", ...local],
    { cwd: temp, env, encoding: "utf8", timeout: 60_000 },
  );
  assert.equal(
    migrations.status,
    0,
    `${migrations.error ?? ""}\n${migrations.stdout}\n${migrations.stderr}`,
  );
  // Wrangler owns the schema/migrations; only its newly created local DB is opened here.
  const [sqlite] = (await readdir(state, { recursive: true })).filter((path) =>
    path.endsWith(".sqlite"),
  );
  assert.ok(sqlite, "Wrangler did not create a local D1 database");
  const fixture = new DatabaseSync(join(state, sqlite));
  db = fixture;
  fixture.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE fixture_provider(provider_id TEXT NOT NULL, last_push_at TEXT);
    CREATE TABLE fixture_refs(name TEXT PRIMARY KEY, hash TEXT NOT NULL);
    CREATE TABLE fixture_calls(method TEXT NOT NULL, detail TEXT NOT NULL);
    INSERT INTO fixture_provider VALUES('incarnation-0', '2026-01-01T00:00:00Z');
    INSERT INTO fixture_refs VALUES
      ('refs/heads/main', '${first}'), ('refs/heads/topic/nested', '${second}'),
      ('refs/tags/main', '${second}'), ('refs/heads/${second}', '${first}');
    INSERT INTO users(id,access_issuer,access_sub,username,email) VALUES
      ('local-owner','https://local.invalid','local-owner','local-owner','owner@example.invalid'),
      ('local-other','https://local.invalid','local-other','local-other','other@example.invalid');
    INSERT INTO repos(id,owner_id,name,artifact_name,visibility,status,default_branch)
      VALUES('fixture-repo','local-owner','objects','sr-00000000-0000-4000-8000-000000000001','public','ready','main');
  `);
  function session(user: string) {
    const token = randomBytes(32).toString("hex");
    fixture
      .prepare(
        "INSERT INTO sessions(token_hash,user_id,access_sub,email,expires_at) VALUES(?,?,?,?,?)",
      )
      .run(
        createHash("sha256").update(token).digest("hex"),
        user,
        user,
        `${user === "local-owner" ? "owner" : "other"}@example.invalid`,
        Date.now() + 900_000,
      );
    return token;
  }
  const owner = session("local-owner"),
    nonowner = session("local-other");
  worker = spawn(
    process.execPath,
    [
      wrangler,
      "dev",
      ...local,
      "--ip",
      "127.0.0.1",
      "--port",
      `${port}`,
      "--local-protocol",
      "https",
      "--inspector-port",
      "0",
    ],
    { cwd: temp, env, stdio: ["ignore", "pipe", "pipe"] },
  );
  for (const stream of [worker.stdout, worker.stderr])
    stream?.on("data", (chunk) => {
      workerLog += chunk;
    });
  const server = worker;
  const readyBy = Date.now() + 60_000;
  for (;;) {
    if (server.exitCode !== null || Date.now() >= readyBy)
      throw Error("Local Worker did not start");
    const probe = await http("/robots.txt").catch(() => undefined);
    if (probe?.status === 200 && probe.headers["x-simplerepos-source"] === source) break;
    await delay(250);
  }

  let incarnation = 0;
  const fresh = () =>
    fixture
      .prepare("UPDATE fixture_provider SET provider_id = ?")
      .run(`incarnation-${++incarnation}`);
  const counts = () =>
    fixture.prepare("SELECT method, detail FROM fixture_calls ORDER BY rowid").all() as {
      method: string;
      detail: string;
    }[];
  async function measure(
    label: string,
    expected: Counts,
    act: () => Promise<unknown>,
    logs: string[] = [],
  ) {
    fixture.exec("DELETE FROM fixture_calls");
    await act();
    const calls = counts();
    const actual = Object.fromEntries(
      keys.map((key) => [key, calls.filter(({ method }) => method === key).length]),
    );
    table[label] = actual;
    assert.equal(
      calls.length,
      Object.values(actual).reduce((sum, n) => sum + n, 0),
      `${label}: unknown counter`,
    );
    assert.deepEqual(
      actual,
      Object.fromEntries(keys.map((key) => [key, expected[key] ?? 0])),
      label,
    );
    assert.deepEqual(
      calls.filter(({ method }) => method.endsWith("Log")).map(({ detail }) => detail),
      logs,
      `${label}: native log arguments`,
    );
  }
  const warm = { get: 1, info: 1 };
  const cold = { get: 1, info: 2, commit: 1 };
  const advertisement = { token: 1, revoke: 1, advertise: 1 };
  const discovery = { ...warm, ...advertisement };
  const pinnedLog = `${first}:51:0`;
  async function page(path: string, text: string, token?: string, status = 200) {
    const response = await http(path, token);
    assert.equal(response.status, status, path);
    assert.equal(response.headers["x-simplerepos-source"], source, path);
    assert.equal(response.headers["cache-control"], "private, no-store", path);
    assert.ok(response.body.includes(text), `${path}: expected ${JSON.stringify(text)}`);
    return response;
  }
  const download = async (token?: string) => {
    const response = await page(rawUrl, payload, token);
    assert.equal(response.body, payload);
    assert.match(response.headers["content-disposition"] ?? "", /^attachment;/);
  };
  for (const [label, reads, hit, act, logs] of [
    ["root", { tree: 1, blob: 1 }, {}, () => page(rootUrl, "Fixture README"), []],
    ["file", { tree: 2, blob: 1 }, {}, () => page(fileUrl, "Immutable fixture file"), []],
    ["raw", { tree: 2, blob: 1 }, {}, download, []],
    ["commit", {}, {}, () => page(commitUrl, "Fixture initial commit"), []],
    [
      "history",
      { historyLog: 1 },
      { historyLog: 1 },
      () => page(historyUrl, "First-parent history"),
      [pinnedLog],
    ],
  ] as const) {
    fresh(); // New live provider incarnation with the same Git IDs cannot hit the old cache.
    await measure(`${label} cold`, { ...cold, ...reads }, act, [...logs]);
    await measure(`${label} warm`, { ...warm, ...hit }, act, [...logs]);
  }

  await measure("default cold objects", { ...discovery, info: 2, tree: 1, blob: 1 }, () =>
    page(base, "Fixture initial commit"),
  );
  await measure("default warm", discovery, () => page(base, "Fixture initial commit"));
  await measure("branch warm", discovery, () => page(`${base}?ref=main`, "Fixture initial commit"));
  fixture.exec(
    `UPDATE fixture_refs SET hash='${second}' WHERE name='refs/heads/main'; UPDATE fixture_provider SET last_push_at='2026-01-02T00:00:00Z';`,
  );
  await measure("default after push", { ...cold, ...advertisement }, () =>
    page(base, "Fixture pushed commit"),
  );
  await measure("branch after push", discovery, () =>
    page(`${base}?ref=main`, "Fixture pushed commit"),
  );
  // The same spelling selects different commits in the branch and pinned namespaces.
  await measure("SHA-shaped branch beats matching object name", discovery, () =>
    page(`${base}?ref=${second}`, "Fixture initial commit"),
  );
  await measure("SHA-shaped branch does not change a pin", warm, () =>
    page(`${base}?rev=${second}`, "Fixture pushed commit"),
  );
  await measure("old pin after push", warm, () => page(rootUrl, "Fixture initial commit"));
  fixture.exec("DELETE FROM fixture_refs WHERE name='refs/heads/main'");
  await measure("default deleted, tag remains", discovery, () =>
    page(base, "established default branch is missing"),
  );
  await measure("branch deleted, tag remains", discovery, () =>
    page(`${base}?ref=main`, "selected revision is unavailable"),
  );
  fixture.exec("UPDATE repos SET default_branch=NULL");
  await measure("ambiguous default", warm, () =>
    page(base, "first push is still being reconciled"),
  );
  await measure("explicit Branches", discovery, () => page(`${base}/branches`, "topic/nested"));
  // Simulate a distinct never-pushed incarnation, not a revision that became empty on deletion.
  fresh();
  fixture.exec("DELETE FROM fixture_refs; UPDATE fixture_provider SET last_push_at=NULL");
  await measure("never pushed", warm, () => page(base, "A fresh start."));
  fixture.exec(
    `INSERT INTO fixture_refs VALUES('refs/heads/topic/nested','${second}'); UPDATE fixture_provider SET last_push_at='2026-01-02T00:00:00Z';`,
  );

  await measure("public raw before privacy change", { ...cold, tree: 2, blob: 1 }, download);
  await measure("public raw warm", warm, download);
  fixture.exec("UPDATE repos SET visibility='private'");
  for (let i = 1; i <= 2; ++i)
    await measure(`private owner ${i}`, { ...warm, commit: 1, tree: 2, blob: 1 }, () =>
      download(owner),
    );
  await measure("private anonymous", {}, () => page(rawUrl, "File unavailable.", undefined, 404));
  await measure("private nonowner", {}, () => page(rawUrl, "File unavailable.", nonowner, 404));
  await measure("private no HTML leak", {}, async () => {
    for (const token of [undefined, nonowner]) {
      const response = await page(fileUrl, "Repository unavailable.", token);
      assert.ok(!response.body.includes(payload.trim()));
    }
  });
  fixture.exec("UPDATE repos SET visibility='public'");

  const browser = await chromium.launch({ args: ["--no-proxy-server"] });
  try {
    for (const width of [994, 320]) {
      const context = await browser.newContext({
        viewport: { width, height: 844 },
        ignoreHTTPSErrors: true,
        javaScriptEnabled: false,
      });
      await context.route("**/*", (route) =>
        new URL(route.request().url()).origin === origin && route.request().method() === "GET"
          ? route.continue()
          : route.abort(),
      );
      const tab = await context.newPage();
      const fits = async () => {
        const layout = await tab.evaluate(() => {
          const { clientWidth, scrollWidth } = document.documentElement;
          const overflowing =
            scrollWidth > clientWidth
              ? Array.from(document.querySelectorAll("main *"))
                  .filter((element) => element.getBoundingClientRect().right > clientWidth)
                  .slice(0, 8)
                  .map(
                    (element) => `${element.tagName}: ${element.textContent?.trim().slice(0, 60)}`,
                  )
              : [];
          return { clientWidth, scrollWidth, overflowing };
        });
        assert.ok(
          layout.scrollWidth <= layout.clientWidth,
          `${tab.url()} overflows: ${JSON.stringify(layout)}`,
        );
      };
      assert.equal((await tab.goto(origin + historyUrl))?.status(), 200);

      await expect(tab.getByRole("heading", { name: "First-parent history" })).toBeVisible();
      await fits();

      const all = tab.getByRole("link", { name: /Switch branches/ });
      await expect(all).toBeVisible();
      await fits();
      const inViewport = await all.boundingBox();
      assert.ok(
        inViewport && inViewport.x >= 0 && inViewport.x + inViewport.width <= width,
        `${width}px picker link clipped`,
      );
      await measure(`picker Branches ${width}px`, discovery, async () => {
        await all.press("Enter");
        const url = new URL(tab.url());
        assert.equal(url.pathname, `${base}/branches`);
        assert.equal(url.searchParams.get("branchView"), "commits");
        assert.deepEqual(url.searchParams.getAll("path"), ["docs", "note.txt"]);
        await expect(tab.getByRole("heading", { name: "Branches", exact: true })).toBeVisible();
        await fits();
      });
      await measure(
        `picker history ${width}px`,
        {
          get: 2,
          info: width === 994 ? 3 : 2,
          ...advertisement,
          historyLog: 1,
          commit: width === 994 ? 1 : 0,
        },
        async () => {
          await tab.getByRole("link", { name: "topic/nested", exact: true }).click();
          const url = new URL(tab.url());
          assert.equal(url.pathname, `${base}/commits`);
          assert.equal(url.searchParams.get("ref"), "topic/nested");
          assert.deepEqual(url.searchParams.getAll("path"), ["docs", "note.txt"]);
          await expect(tab.getByRole("heading", { name: "First-parent history" })).toBeVisible();
          await expect(tab.getByRole("link", { name: "Fixture pushed commit" })).toBeVisible();
          await fits();
        },
        [`${second}:51:0`],
      );
      await context.close();
      console.log(
        `PASS ${width}px with JS disabled: keyboard picker, all branches, history/path preserved, no overflow`,
      );
    }
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    await context.addCookies([
      { name: "__Host-sr-session", value: owner, secure: true, url: origin },
    ]);
    const tab = await context.newPage();
    tab.setDefaultTimeout(7000);
    const settings = `${base}/settings`;
    for (const token of [undefined, nonowner]) {
      assert.equal((await http(settings, token)).status, 404);
      assert.ok(!(await http(historyUrl, token)).body.includes(">Settings<"));
    }
    await tab.goto(origin + historyUrl);
    await tab.route(
      "**/settings*",
      async (route) => {
        await delay(350);
        await route.continue();
      },
      { times: 1 },
    );
    await tab.getByRole("link", { name: "Settings" }).click();
    await tab.waitForSelector("html[data-navigating]");
    await tab.getByRole("button", { name: "Make private" }).click();
    await expect(tab.getByRole("button", { name: "Make public" })).toBeVisible();
    await expect(tab.locator("html[data-navigating]")).toHaveCount(0);
    for (const token of [undefined, nonowner]) {
      await page(rawUrl, "File unavailable.", token, 404);
      await page(fileUrl, "Repository unavailable.", token);
    }
    await page(rawUrl, payload, owner);
    await tab.getByRole("checkbox").check();
    await tab.getByRole("button", { name: "Make public" }).click();
    await expect(tab.getByRole("button", { name: "Make private" })).toBeVisible();
    await page(rawUrl, payload);
    await tab.locator("input[name=confirm]").fill("wrong");
    await tab.getByRole("button", { name: "Delete repository" }).click();
    await expect(tab.getByRole("alert")).toContainText("didn’t match");
    await page(rawUrl, payload);
    await tab.locator("input[name=confirm]").fill(base.slice(1));
    await tab.getByRole("button", { name: "Delete repository" }).click();
    await tab.waitForURL(`${origin}/?scope=mine`);
    assert.equal(fixture.prepare("SELECT 1 FROM fixture_provider").get(), undefined);
    for (const token of [owner, nonowner, undefined]) {
      await page(rawUrl, "File unavailable.", token, 404);
      assert.equal((await http(settings, token)).status, 404);
    }
    console.log(
      "PASS owner-only controls, navigation progress, privacy after cached reads, publish and confirmed deletion only",
    );
  } finally {
    await browser.close();
  }
  console.table(table);
  console.log(
    "PASS built-Worker immutable cache, exact branch discovery, pinned history, and private access",
  );
} catch (error) {
  console.table(table);
  if (workerLog) console.error(workerLog.slice(-12_000));
  throw error;
} finally {
  if (worker && worker.exitCode === null && worker.signalCode === null) {
    const closed = once(worker, "close");
    worker.kill("SIGTERM");
    await closed;
  }
  db?.close();
  await rm(temp, { recursive: true, force: true });
}
