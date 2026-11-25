import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { siteMetadata } from "../src/modules/layout/metadata";

test("approved social PNG is exact, 1200x630 and metadata uses the functional first-party host", async () => {
  const bytes = await readFile(new URL("../public/remote-origin.png", import.meta.url));
  assert.equal(bytes.readUInt32BE(16), 1200);
  assert.equal(bytes.readUInt32BE(20), 630);
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "5a8361d1cec8dcb62d76ce4929c413deef17bfafd7dd0d8217b3cd0f31ca04d2",
  );
  const serialized = JSON.stringify(siteMetadata);
  assert.match(serialized, /summary_large_image/);
  assert.match(serialized, /https:\/\/simplerepos.melbourneandrew.com\/remote-origin.png/);
  assert.doesNotMatch(serialized, /simplrepos\.com/);
});
