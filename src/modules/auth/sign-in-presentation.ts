export function googleAudience(value: unknown, primary: unknown) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value) && value !== primary
    ? value
    : undefined;
}

export function authAudience(
  path: string,
  env: { ACCESS_AUD: string; ACCESS_GOOGLE_AUD?: string },
) {
  return path === "/auth/google-start" || path === "/auth/google-callback"
    ? googleAudience(env.ACCESS_GOOGLE_AUD, env.ACCESS_AUD)
    : env.ACCESS_AUD;
}
