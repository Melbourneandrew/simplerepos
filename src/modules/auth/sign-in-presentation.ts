/** Operator attestation only: this does not query or change the Access policy.
 * Never use this presentation flag to authenticate, link identities, or authorize data.
 */
export function signInPresentation(googleChooserVerified: unknown) {
  return googleChooserVerified === "true"
    ? {
        label: "Continue with email or Google",
        hint: "Choose email or Google on Cloudflare Access.",
      }
    : { label: "Continue with email", hint: undefined };
}
