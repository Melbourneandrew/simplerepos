import { Context, Effect, Layer, Schema } from "effect";
import { makePersistence, SESSION_LIFETIME } from "../../database/persistence";
import {
  AUTH_COOKIES,
  AUTH_EXCHANGE_LIFETIME,
  type AuthConfiguration,
  AuthError,
  normalizeUsername,
  OpaqueToken,
} from "../domain/model";
import { makeExchangeStore } from "./exchange-store";
import { hash, randomToken, verifyAccess } from "./security";

type CookieName = (typeof AUTH_COOKIES)[keyof typeof AUTH_COOKIES];
export type AuthCookie = { name: CookieName; value: string; maxAge: number };
const cookie = (name: CookieName, value: string, lifetime: number): AuthCookie => ({
  name,
  value,
  maxAge: Math.floor(lifetime / 1000),
});
const clear = (name: CookieName) => cookie(name, "", 0);
const secret = Effect.try({
  try: randomToken,
  catch: () => new AuthError({ reason: "unavailable" }),
});
const digest = (value: string) =>
  Effect.tryPromise({
    try: () => hash(value),
    catch: () => new AuthError({ reason: "unavailable" }),
  });
const token = (value: unknown) =>
  Schema.decodeUnknownEffect(OpaqueToken)(value).pipe(
    Effect.mapError(() => new AuthError({ reason: "intent" })),
  );
type VerifiedIdentity = Awaited<ReturnType<typeof verifyAccess>>;
type Verify = (assertion: string) => Effect.Effect<VerifiedIdentity, AuthError>;

export function makeAuthFlow(
  persistence: ReturnType<typeof makePersistence>,
  exchange: ReturnType<typeof makeExchangeStore>,
  verify: Verify,
  clock = Date.now,
) {
  const proof = Effect.fn("AuthFlow.proof")(function* (value: unknown) {
    const raw = yield* token(value);
    const tokenHash = yield* digest(raw);
    const record = yield* exchange.proof(tokenHash, clock());
    if (!record) return yield* new AuthError({ reason: "expired" });
    return { record, tokenHash };
  });
  return {
    proof,
    start: Effect.fn("AuthFlow.start")(function* (google = false) {
      const value = yield* secret;
      const intent = google ? `google.${value}` : value;
      yield* exchange.createIntent(
        yield* digest(intent),
        clock() + AUTH_EXCHANGE_LIFETIME,
        clock(),
      );
      return {
        location: `/auth/${google ? "google-callback" : "callback"}?state=${value}`,
        cookies: [cookie(AUTH_COOKIES.intent, intent, AUTH_EXCHANGE_LIFETIME)],
      };
    }),
    callback: Effect.fn("AuthFlow.callback")(function* (
      state: unknown,
      intent: unknown,
      assertion: string,
      google = false,
    ) {
      const value = yield* token(state);
      const expected = google ? `google.${value}` : value;
      if (intent !== expected) return yield* new AuthError({ reason: "intent" });
      const tokenHash = yield* digest(expected);
      if (!(yield* exchange.hasIntent(tokenHash, clock())))
        return yield* new AuthError({ reason: "intent" });
      const identity = yield* verify(assertion);
      if (!(yield* exchange.takeIntent(tokenHash, clock())))
        return yield* new AuthError({ reason: "intent" });
      const user = yield* persistence.findIdentity(identity);
      const next = yield* secret;
      if (user) {
        yield* persistence.createSession(user.id, yield* digest(next), clock());
        return {
          location: "/account",
          cookies: [
            clear(AUTH_COOKIES.intent),
            clear(AUTH_COOKIES.proof),
            cookie(AUTH_COOKIES.session, next, SESSION_LIFETIME),
          ],
        };
      }
      yield* persistence.createProof({
        tokenHash: yield* digest(next),
        ...identity,
        expiresAt: clock() + AUTH_EXCHANGE_LIFETIME,
      });
      return {
        location: "/signup",
        cookies: [
          clear(AUTH_COOKIES.intent),
          cookie(AUTH_COOKIES.proof, next, AUTH_EXCHANGE_LIFETIME),
        ],
      };
    }),
    complete: Effect.fn("AuthFlow.complete")(function* (proofToken: unknown, input: unknown) {
      const { tokenHash } = yield* proof(proofToken);
      const username = yield* normalizeUsername(input);
      const session = yield* secret;
      const id = yield* secret;
      const account = yield* persistence.completeOnboarding(
        tokenHash,
        username,
        id,
        clock(),
        yield* digest(session),
      );
      // A consumed proof can converge on the same account but never mint another
      // session. A lost cookie response requires a new verified login exchange.
      const cookies = account.sessionIssued
        ? [clear(AUTH_COOKIES.proof), cookie(AUTH_COOKIES.session, session, SESSION_LIFETIME)]
        : [clear(AUTH_COOKIES.proof)];
      return { location: "/account", cookies };
    }),
    viewer: Effect.fn("AuthFlow.viewer")(function* (value: string | undefined) {
      if (!value || !Schema.is(OpaqueToken)(value)) return undefined;
      return yield* persistence.session(yield* digest(value), clock());
    }),
    logout: Effect.fn("AuthFlow.logout")(function* (
      session: string | undefined,
      proofToken: string | undefined,
      intent: string | undefined,
    ) {
      if (session && Schema.is(OpaqueToken)(session))
        yield* persistence.revokeSession(yield* digest(session), clock());
      if (proofToken && Schema.is(OpaqueToken)(proofToken))
        yield* exchange.removeProof(yield* digest(proofToken));
      if (intent && Schema.is(OpaqueToken)(intent.replace(/^google[.]/, "")))
        yield* exchange.takeIntent(yield* digest(intent), clock());
      return {
        location: "/login",
        cookies: [
          clear(AUTH_COOKIES.session),
          clear(AUTH_COOKIES.proof),
          clear(AUTH_COOKIES.intent),
        ],
      };
    }),
  };
}
export class AuthFlow extends Context.Service<AuthFlow, ReturnType<typeof makeAuthFlow>>()(
  "simplerepos/auth/AuthFlow",
) {
  static layer(binding: D1Database, configuration: AuthConfiguration) {
    return Layer.succeed(
      AuthFlow,
      makeAuthFlow(makePersistence(binding), makeExchangeStore(binding), (assertion) =>
        Effect.tryPromise({
          try: () => verifyAccess(assertion, configuration),
          catch: (error) =>
            error instanceof AuthError ? error : new AuthError({ reason: "unavailable" }),
        }),
      ),
    );
  }
}
