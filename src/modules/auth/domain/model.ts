import { Effect, Schema } from "effect";

export class AuthError extends Schema.TaggedError<AuthError>()("AuthError", {
  reason: Schema.Literals([
    "busy",
    "configuration",
    "unavailable",
    "assertion",
    "intent",
    "expired",
    "username",
    "reserved",
    "request",
  ]),
}) {}
export const AuthConfiguration = Schema.Struct({
  canonicalOrigin: Schema.String.check(
    Schema.isPattern(/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/),
  ),
  teamDomain: Schema.String.check(
    Schema.isPattern(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.cloudflareaccess\.com$/),
  ),
  audience: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
export type AuthConfiguration = typeof AuthConfiguration.Type;
export const decodeAuthConfiguration = (input: unknown) =>
  Schema.decodeUnknownEffect(AuthConfiguration)(input).pipe(
    Effect.mapError(() => new AuthError({ reason: "configuration" })),
  );
export const OpaqueToken = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const Username = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{1,37}[a-z0-9]$/));
const reserved = new Set([
  "api",
  "auth",
  "new",
  "settings",
  "login",
  "logout",
  "signup",
  "assets",
  "admin",
  "tokens",
  "health",
  "design",
  "about",
  "account",
]);
export const normalizeUsername = Effect.fn("normalizeUsername")(function* (input: unknown) {
  const username = yield* Schema.decodeUnknownEffect(Username)(
    typeof input === "string" ? input.trim().toLowerCase() : input,
  ).pipe(Effect.mapError(() => new AuthError({ reason: "username" })));
  if (reserved.has(username)) return yield* new AuthError({ reason: "reserved" });
  return username;
});
export const AUTH_EXCHANGE_LIFETIME = 5 * 60_000;
export const AUTH_COOKIES = {
  intent: "__Host-sr-intent",
  proof: "__Host-sr-onboarding",
  session: "__Host-sr-session",
} as const;

export const MAX_LOGIN_INTENTS = 1000;
export const INTENT_CLEANUP_BATCH = 64;
