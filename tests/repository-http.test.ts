import assert from "node:assert/strict";
import { test } from "node:test";
import { rawResponse } from "../src/modules/repositories/server/http";

test("raw is a no-store nosniff attachment, never executable same-origin HTML", async () => {
  const body = "<script>alert('untrusted repository')</script>";
  const response = rawResponse({
    name: "café'\r\n.html",
    blob: new Blob([body], { type: "text/html" }),
  });
  assert.equal(response.headers.get("content-type"), "application/octet-stream");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("content-security-policy"), "default-src 'none'; sandbox");
  assert.equal(
    response.headers.get("content-disposition"),
    "attachment; filename*=UTF-8''caf%C3%A9%27%0D%0A.html",
  );
  assert.equal(await response.text(), body);
});
