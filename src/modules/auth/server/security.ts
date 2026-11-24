import { Schema } from "effect";
import { createRemoteJWKSet, errors, type JWTVerifyGetKey, jwtVerify } from "jose";
import { type AuthConfiguration, AuthError } from "../domain/model";

export const hash = async (value: string) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))),
    (x) => x.toString(16).padStart(2, "0"),
  ).join("");
export const randomToken = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
const keysets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
const Human = Schema.Struct({
  sub: Schema.String.check(Schema.isMinLength(1)),
  email: Schema.String.check(Schema.isMinLength(1)),
  type: Schema.Literal("app"),
});
export async function verifyAccess(
  token: string,
  config: AuthConfiguration,
  options: { keys?: JWTVerifyGetKey; now?: Date } = {},
) {
  if (!token || token.length > 32768) throw new AuthError({ reason: "assertion" });
  const issuer = `https://${config.teamDomain}`;
  let keys = options.keys ?? keysets.get(issuer);
  if (!keys) {
    const remote = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`), {
      timeoutDuration: 5000,
    });
    keysets.set(issuer, remote);
    keys = remote;
  }
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer,
      audience: config.audience,
      algorithms: ["RS256"],
      requiredClaims: ["iss", "aud", "exp", "sub", "email", "type"],
      currentDate: options.now,
    });
    const identity = Schema.decodeUnknownSync(Human)(payload);
    return { accessIssuer: issuer, accessSub: identity.sub, email: identity.email };
  } catch (error) {
    const invalid =
      error instanceof errors.JWTClaimValidationFailed ||
      error instanceof errors.JWTExpired ||
      error instanceof errors.JWTInvalid ||
      error instanceof errors.JWSInvalid ||
      error instanceof errors.JOSEAlgNotAllowed ||
      error instanceof errors.JWSSignatureVerificationFailed ||
      error instanceof errors.JWKSNoMatchingKey ||
      Schema.isSchemaError(error);
    throw new AuthError({ reason: invalid ? "assertion" : "unavailable" });
  }
}
