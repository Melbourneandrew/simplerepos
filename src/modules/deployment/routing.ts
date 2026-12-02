import { canonicalRequest } from "./http";

export const PRODUCTION_ORIGIN = "https://simplrepos.com";
export const LEGACY_ORIGIN = "https://simplerepos.melbourneandrew.com";

const unavailable = () =>
  new Response("Unavailable origin\n", {
    status: 421,
    headers: {
      "cache-control": "private, no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });

/** Admission only. The unchanged Git policy validates method, query, headers and credentials. */
const gitPath =
  /^\/[a-z0-9][a-z0-9-]{1,37}[a-z0-9]\/[a-z0-9._-]{1,100}\.git\/(info\/refs|git-upload-pack|git-receive-pack)$/;
const ownerPath = /^\/[a-z0-9][a-z0-9-]{1,37}[a-z0-9]$/;
const repoPath =
  /^\/[a-z0-9][a-z0-9-]{1,37}[a-z0-9]\/[a-z0-9._-]{1,100}(?:\/(?:code|branches|commits|raw)|\/(?:tree|blob|commit)(?:\/[^/]+)*)?$/;

/** Runs before Next or any cookie, identity, metadata or provider work. */
export function routeRequest(request: Request, canonicalOrigin: string): Request | Response {
  if (canonicalRequest(request, canonicalOrigin)) return request;
  // This is one explicit production compatibility exception, not an origin allowlist.
  if (canonicalOrigin !== PRODUCTION_ORIGIN || !canonicalRequest(request, LEGACY_ORIGIN))
    return unavailable();
  const url = new URL(request.url);
  if (request.url.includes("#") || request.url.includes("\\")) return unavailable();
  if (gitPath.test(url.pathname)) {
    // Preserve bytes, method, query (including an empty '?'), cancellation and Basic auth.
    // No network redirect: old credential-manager host entries continue to work.
    const routed = new Request(
      PRODUCTION_ORIGIN + request.url.slice(LEGACY_ORIGIN.length),
      request,
    );
    routed.headers.set("host", new URL(PRODUCTION_ORIGIN).host);
    for (const header of ["cookie", "cf-access-jwt-assertion", "forwarded", "x-forwarded-host"])
      routed.headers.delete(header);
    return routed;
  }
  // Never replay callbacks, native POSTs or Server Actions across origins.
  if (
    request.method !== "GET" ||
    request.headers.has("authorization") ||
    url.pathname === "/auth" ||
    url.pathname.startsWith("/auth/") ||
    url.pathname.split("/").some((part) => part.endsWith(".git"))
  )
    return unavailable();
  let allowed: string[];
  if (url.pathname === "/") allowed = ["q", "cursor", "scope"];
  else if (
    [
      "/login",
      "/signup",
      "/account",
      "/new",
      "/about",
      "/design",
      "/llms.txt",
      "/skill.md",
      "/SKILL.md",
      "/remote-origin.png",
      "/favicon.ico",
    ].includes(url.pathname)
  )
    allowed = [];
  else if (ownerPath.test(url.pathname)) allowed = ["q", "cursor"];
  else if (repoPath.test(url.pathname)) allowed = ["rev", "ref", "path", "cursor"];
  else return unavailable();
  const target = new URL(PRODUCTION_ORIGIN + url.pathname);
  for (const [key, value] of url.searchParams)
    if (allowed.includes(key)) target.searchParams.append(key, value);
  return new Response(null, {
    status: 308,
    headers: {
      location: target.href,
      "cache-control": "private, no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });
}
