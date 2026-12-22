import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { makePersistence } from "../../src/modules/database/persistence";
import { makeRepositoryMetadata } from "../../src/modules/database/repository-metadata";
import { makeSettings } from "../../src/modules/repositories/server/settings";
import { localD1 } from "./local-d1";

const run = Effect.runPromise;
const target = { id: "one", name: "project", visibility: "public" } as const;
const hidden = { ...target, visibility: "private" } as const;
const config = { accountId: "a".repeat(32), namespace: "test" };
for (const mode of ["success", "timeout", "mapping", "lostResponse", "race"]) {
  test(`owner settings and deletion – ${mode}`, async () => {
    const f = await localD1();
    try {
      await f.migrate();
      const name = `sr-${crypto.randomUUID()}`;
      await f.db
        .prepare(
          "INSERT INTO users(id,access_issuer,access_sub,username,email) VALUES('alice','issuer','sub','alice','a@example.invalid')",
        )
        .run();
      await f.db
        .prepare(
          "INSERT INTO repos(id,name,owner_id,artifact_name,visibility,status,request_key) VALUES('one','project','alice',?,'public','ready','request')",
        )
        .bind(name)
        .run();
      await f.db
        .prepare(
          "INSERT INTO repository_initializations(repo_id,operation_id,candidates,status,started_at) VALUES('one','op','[]','complete',1)",
        )
        .run();
      const meta = makeRepositoryMetadata(f.db);
      const read = (viewer?: string) => run(meta.findAuthorized("alice", "project", viewer));
      let calls = 0,
        deletes = 0;
      const service = makeSettings(
        f.db,
        {
          async get(n) {
            calls++;
            assert.equal(n, name);
            if (mode === "lostResponse" && deletes)
              throw Object.assign(new Error(), { code: "NOT_FOUND" });
            return {
              async info() {
                if (mode === "race")
                  await f.db.prepare("UPDATE repos SET visibility='private' WHERE id='one'").run();
                return {
                  name: n,
                  id: "repo",
                  remote:
                    mode === "mapping"
                      ? "https://elsewhere.invalid"
                      : `https://${config.accountId}.artifacts.cloudflare.net/git/test/${n}.git`,
                };
              },
              [Symbol.dispose]() {},
            } as unknown as ArtifactsRepo;
          },
          async delete(n) {
            assert.equal(n, name);
            deletes++;
            assert.equal(await read("alice"), undefined);
            if (deletes === 1 && (mode === "timeout" || mode === "lostResponse"))
              throw new Error("timeout");
            return true;
          },
        },
        config,
      );
      for (const action of [service.toggle, service.remove]) {
        await assert.rejects(run(action("bob", target)));
        await assert.rejects(run(action("alice", { ...target, id: "stale" })));
        await assert.rejects(run(action("alice", hidden)));
      }
      assert.equal(calls, 0);
      await run(service.toggle("alice", target));
      assert.equal(await read(), undefined);
      assert.equal(await read("bob"), undefined);
      assert.equal((await read("alice"))?.visibility, "private");
      await assert.rejects(run(service.toggle("alice", target)));
      await run(service.toggle("alice", hidden));
      assert.equal((await read())?.visibility, "public");
      if (mode === "mapping" || mode === "race") {
        await assert.rejects(run(service.remove("alice", target)));
        assert.equal(deletes, 0);
        assert.equal((await read("alice"))?.status, "ready");
        assert.equal(await run(service.pending("alice", target)), false);
        return;
      }
      if (mode !== "success") {
        await assert.rejects(run(service.remove("alice", target)));
        assert.equal(await run(service.pending("alice", hidden)), true);
        assert.equal(
          await run(makePersistence(f.db).markRepository("alice", "one", name, "ready")),
          false,
        );
        await assert.rejects(run(service.toggle("alice", hidden)));
        await assert.rejects(run(service.remove("bob", hidden)));
        await run(service.remove("alice", hidden));
      } else await run(service.remove("alice", target));
      assert.equal(deletes, mode === "timeout" ? 2 : 1);
      assert.equal(await run(meta.reservation("alice", "project")), undefined);
      assert.equal(await run(meta.initialization("one")), undefined);
      assert.ok(
        await f.db
          .prepare("SELECT 1 FROM released_repository_requests WHERE request_key='request'")
          .first(),
      );
      await assert.rejects(run(service.remove("alice", target)));
    } finally {
      await f.dispose();
    }
  });
}
