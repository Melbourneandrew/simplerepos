import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPlatformProxy } from "wrangler";

export async function localD1() {
  const directory = await mkdtemp(join(tmpdir(), "simplerepos-persistence-"));
  const configPath = join(directory, "wrangler.json");
  await writeFile(
    configPath,
    JSON.stringify({
      name: "persistence-test",
      compatibility_date: "2026-11-21",
      d1_databases: [
        {
          binding: "DB",
          database_name: "test",
          database_id: "00000000-0000-0000-0000-000000000000",
        },
      ],
    }),
  );
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath,
    persist: false,
    remoteBindings: false,
    envFiles: [],
  });
  const migrations = new URL("../../drizzle/", import.meta.url);
  const migrate = async (selected?: string[]) => {
    const files =
      selected ?? (await readdir(migrations)).filter((file) => file.endsWith(".sql")).sort();
    for (const file of files) {
      const sql = await readFile(new URL(file, migrations), "utf8");
      await proxy.env.DB.batch(
        sql
          .split("--> statement-breakpoint")
          .filter((s) => s.trim())
          .map((s) => proxy.env.DB.prepare(s)),
      );
    }
  };
  return {
    db: proxy.env.DB,
    migrate,
    async dispose() {
      await proxy.dispose();
      await rm(directory, { recursive: true, force: true });
    },
  };
}
