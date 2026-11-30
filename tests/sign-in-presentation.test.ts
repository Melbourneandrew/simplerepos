import assert from "node:assert/strict";
import { test } from "node:test";
import { signInPresentation } from "../src/modules/auth/sign-in-presentation";

test("Google chooser is advertised only for the exact operator attestation", () => {
  for (const value of [undefined, null, false, true, "false", "TRUE", " true", "1", 1, {}, ""]) {
    assert.deepEqual(signInPresentation(value), { label: "Continue with email", hint: undefined });
  }
  assert.deepEqual(signInPresentation("true"), {
    label: "Continue with email or Google",
    hint: "Choose email or Google on Cloudflare Access.",
  });
});
test("presentation rollback restores email-only copy without sticky state", () => {
  assert.match(signInPresentation("true").label, /Google/);
  assert.doesNotMatch(signInPresentation("false").label, /Google/);
  assert.equal(signInPresentation(undefined).hint, undefined);
});
