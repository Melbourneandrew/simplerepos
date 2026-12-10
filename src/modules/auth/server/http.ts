import { Effect } from "effect";
import type { PersistenceError } from "../../database/persistence";
import { AUTH_COOKIES, type AuthConfiguration, AuthError } from "../domain/model";
import type { AuthCookie, AuthFlow } from "./flow";

export function readAuthCookie(header: string | null, name: string) {
  const values = (header ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`));
  if (values.length > 1) throw new AuthError({ reason: "request" });
  return values[0]?.slice(name.length + 1);
}
const headers = () =>
  new Headers({
    "Cache-Control": "private, no-store",
    Pragma: "no-cache",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  });
function redirect(location: string, cookies: AuthCookie[] = []) {
  const result = headers();
  result.set("Location", location);
  for (const cookie of cookies)
    result.append(
      "Set-Cookie",
      `${cookie.name}=${cookie.value}; Path=/; Max-Age=${cookie.maxAge}; Secure; HttpOnly; SameSite=Lax`,
    );
  return new Response(null, { status: 303, headers: result });
}
export const authUnavailable = () => redirect("/login?error=unavailable");
async function usernameForm(request: Request) {
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/x-www-form-urlencoded"
  )
    throw new AuthError({ reason: "request" });
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > 4096))
    throw new AuthError({ reason: "request" });
  const reader = request.body?.getReader();
  if (!reader) throw new AuthError({ reason: "request" });
  let body = "";
  let bytes = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 4096) throw new AuthError({ reason: "request" });
      body += decoder.decode(chunk.value, { stream: true });
    }
    body += decoder.decode();
  } catch {
    await reader.cancel().catch(() => undefined);
    throw new AuthError({ reason: "request" });
  } finally {
    reader.releaseLock();
  }
  const data = new URLSearchParams(body);
  if (data.getAll("username").length !== 1) throw new AuthError({ reason: "request" });
  return data.get("username");
}
export async function handleAuth(
  request: Request,
  configuration: AuthConfiguration,
  flow: AuthFlow["Service"],
) {
  const url = new URL(request.url);
  if (url.origin !== configuration.canonicalOrigin)
    return new Response("Unavailable origin", { status: 421, headers: headers() });
  const action = url.pathname.match(
    /^\/auth\/(start|callback|google-start|google-callback|complete|logout)$/,
  )?.[1];
  if (!action) return new Response("Not found", { status: 404, headers: headers() });
  const google = action === "google-start" || action === "google-callback";
  const method = action === "callback" || action === "google-callback" ? "GET" : "POST";
  if (request.method !== method) {
    const h = headers();
    h.set("Allow", method);
    return new Response("Method not allowed", { status: 405, headers: h });
  }
  if (method === "POST" && request.headers.get("origin") !== configuration.canonicalOrigin)
    return new Response("Forbidden", { status: 403, headers: headers() });
  const operation: Effect.Effect<
    { location: string; cookies: AuthCookie[] },
    AuthError | PersistenceError
  > = Effect.gen(function* () {
    const cookies = yield* Effect.try({
      try: () => ({
        intent: readAuthCookie(request.headers.get("cookie"), AUTH_COOKIES.intent),
        proof: readAuthCookie(request.headers.get("cookie"), AUTH_COOKIES.proof),
        session: readAuthCookie(request.headers.get("cookie"), AUTH_COOKIES.session),
      }),
      catch: () => new AuthError({ reason: "request" }),
    });
    if (action === "start" || action === "google-start") return yield* flow.start(google);
    if (action === "logout")
      return yield* flow.logout(cookies.session, cookies.proof, cookies.intent);
    if (method === "GET") {
      if (url.searchParams.getAll("state").length !== 1)
        return yield* new AuthError({ reason: "intent" });
      return yield* flow.callback(
        url.searchParams.get("state"),
        cookies.intent,
        request.headers.get("cf-access-jwt-assertion") ?? "",
        google,
      );
    }
    const username = yield* Effect.tryPromise({
      try: () => usernameForm(request),
      catch: () => new AuthError({ reason: "request" }),
    });
    return yield* flow.complete(cookies.proof, username);
  });
  return Effect.runPromise(
    operation.pipe(
      Effect.match({
        onSuccess: (result) => redirect(result.location, result.cookies),
        onFailure: (error) => {
          const correctable = ["username", "reserved", "conflict", "account_rate"].includes(
            error.reason,
          );
          const destination = action === "complete" && correctable ? "/signup" : "/login";
          const reason = error.reason === "configuration" ? "unavailable" : error.reason;
          return redirect(`${destination}?error=${reason}`);
        },
      }),
    ),
  );
}
