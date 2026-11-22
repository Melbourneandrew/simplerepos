import { createRemoteJWKSet, jwtVerify } from "jose";
export const hash = async (value: string) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))),
    (x) => x.toString(16).padStart(2, "0"),
  ).join("");
export const randomToken = () =>
  crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
const keysets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
export async function verifyAccess(token: string, team: string, aud: string) {
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team) || !aud)
    throw new Error("Cloudflare Access is not configured");
  const issuer = `https://${team}`;
  let keys = keysets.get(issuer);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
    keysets.set(issuer, keys);
  }
  const { payload } = await jwtVerify(token, keys, {
    issuer,
    audience: aud,
    algorithms: ["RS256"],
    requiredClaims: ["exp", "sub", "email"],
  });
  if (typeof payload.sub !== "string" || typeof payload.email !== "string")
    throw new Error("Human identity required");
  return { sub: payload.sub, email: payload.email };
}
