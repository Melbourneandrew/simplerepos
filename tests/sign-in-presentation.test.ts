import assert from "node:assert/strict";
import { test } from "node:test";
import { authAudience } from "../src/modules/auth/sign-in-presentation";

const primary = "a".repeat(64);
const google = "b".repeat(64);
test("each Access app is restricted to its own callback", () => {
  const env = { ACCESS_AUD: primary, ACCESS_GOOGLE_AUD: google };
  for (const action of ["start", "callback"]) {
    assert.equal(authAudience(`/auth/${action}`, env), primary);
    assert.equal(authAudience(`/auth/google-${action}`, env), google);
  }
});
test("missing, malformed or shared Google audience disables only the shortcut", () => {
  for (const value of [undefined, "", primary, "true", "f".repeat(63), "g".repeat(64)]) {
    const env = { ACCESS_AUD: primary, ACCESS_GOOGLE_AUD: value };
    assert.equal(authAudience("/auth/google-start", env), undefined);
    assert.equal(authAudience("/auth/google-callback", env), undefined);
    assert.equal(authAudience("/auth/callback", env), primary);
  }
});
