import assert from "node:assert/strict";
import { test } from "node:test";
import { localD1 } from "./local-d1";

test("forward migration preserves legacy data without adopting unverified identities", async () => {
  const local = await localD1();
  try {
    await local.migrate(["0000_regular_gauntlet.sql"]);
    await local.db.batch([
      local.db.prepare(
        "INSERT INTO users(id,access_sub,username,email) VALUES('legacy','subject','legacy','legacy@example.invalid')",
      ),
      local.db.prepare(
        "INSERT INTO sessions(token_hash,access_sub,email,expires_at) VALUES('hash','subject','legacy@example.invalid',9999999999999)",
      ),
      local.db.prepare(
        "INSERT INTO repos(id,owner_id,name,artifact_name) VALUES('repo','legacy','demo','opaque')",
      ),
    ]);
    await local.migrate(["0001_lush_changeling.sql"]);
    assert.equal(
      (await local.db.prepare("SELECT access_issuer FROM users").first())?.access_issuer,
      "urn:simplerepos:legacy-unverified",
    );
    assert.equal((await local.db.prepare("SELECT user_id FROM sessions").first())?.user_id, null);
    assert.equal(
      (await local.db.prepare("SELECT artifact_name FROM repos").first())?.artifact_name,
      "opaque",
    );
    await assert.rejects(
      local.db
        .prepare(
          "INSERT INTO users(id,access_sub,username,email) VALUES('duplicate','other','LEGACY','x')",
        )
        .run(),
      /UNIQUE/,
    );
    await assert.rejects(
      local.db
        .prepare(
          "INSERT INTO repos(id,owner_id,name,artifact_name) VALUES('duplicate','legacy','DEMO','other')",
        )
        .run(),
      /UNIQUE/,
    );
  } finally {
    await local.dispose();
  }
});
