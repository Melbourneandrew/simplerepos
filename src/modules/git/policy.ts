import { Effect, Schema } from "effect";
import type { RepositoryMetadata, RepositoryMetadataStore } from "../database/repository-metadata";
import type { GitCredentials } from "./credentials";

export class GitPolicyError extends Schema.TaggedError<GitPolicyError>()("GitPolicyError", {
  status: Schema.Number,
}) {}
export type GitAuthorization = {
  /** Full primary-D1 row: trusted server use only, never serialize to clients. */
  repository: RepositoryMetadata;
  service: "git-upload-pack" | "git-receive-pack";
  discovery: boolean;
  /** Allowlisted provider suffix with a leading slash and the discovery query. */
  suffix: string;
  scope: "read" | "write";
};
type Operation = Omit<GitAuthorization, "repository"> & { owner: string; name: string };
const MAX_PUSH_BYTES = 10n * 1024n * 1024n;
const denied = (status: number) => new GitPolicyError({ status });

function configuredOrigin(input: string): string | undefined {
  try {
    const url = new URL(input);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      (input === url.origin || input === `${url.origin}/`)
      ? url.origin
      : undefined;
  } catch {
    return undefined;
  }
}

const validate = Effect.fnUntraced(function* (
  request: Request,
  origin: string | undefined,
): Effect.fn.Return<Operation, GitPolicyError> {
  if (!origin) return yield* denied(503);
  const url = yield* Effect.try({ try: () => new URL(request.url), catch: () => denied(400) });
  // Inspect the serialized URL, not decoded route parameters/searchParams. No
  // percent encoding, path alias, userinfo, fragment or foreign origin is allowed.
  if (
    request.url !== url.href ||
    url.origin !== origin ||
    url.username ||
    url.password ||
    request.url.includes("#") ||
    request.url.includes("\\") ||
    url.pathname.includes("%")
  )
    return yield* denied(400);
  const host = request.headers.get("host");
  if (host !== null && host.toLowerCase() !== url.host.toLowerCase()) return yield* denied(400);
  const protocol = request.headers.get("git-protocol");
  // Printable ASCII only, bounded before any credential/metadata/provider work.
  // Do not reinterpret negotiation: the parent may forward this value unchanged.
  if (protocol !== null && !/^[\u0020-\u007e]{0,1024}(?![\s\S])/.test(protocol))
    return yield* denied(400);
  const path =
    /^\/([a-z0-9][a-z0-9-]{1,37}[a-z0-9])\/([a-z0-9._-]{1,100})\.git\/(info\/refs|git-upload-pack|git-receive-pack)(?![\s\S])/.exec(
      url.pathname,
    );
  if (!path || path[2] === "." || path[2] === ".." || path[2].endsWith(".git"))
    return yield* denied(400);
  const [, owner, name, route] = path;
  const discovery = route === "info/refs";
  if (request.method !== (discovery ? "GET" : "POST")) return yield* denied(405);
  let service: GitAuthorization["service"];
  if (discovery) {
    // Exact single raw query; reject duplicates, extra fields, encoded aliases,
    // empty separators, and even an empty '?' on a pack request below.
    if (url.search === "?service=git-upload-pack") service = "git-upload-pack";
    else if (url.search === "?service=git-receive-pack") service = "git-receive-pack";
    else return yield* denied(400);
  } else {
    if (request.url.includes("?")) return yield* denied(400);
    service = route as GitAuthorization["service"];
  }
  const scope = service === "git-upload-pack" ? "read" : "write";
  const contentType = request.headers.get("content-type");
  if (
    discovery
      ? contentType !== null
      : contentType?.toLowerCase() !== `application/x-${service}-request`
  )
    return yield* denied(415);
  const encoding = request.headers.get("content-encoding")?.toLowerCase();
  if (
    encoding !== undefined &&
    encoding !== "identity" &&
    !(encoding === "gzip" && !discovery && scope === "read")
  )
    return yield* denied(415);
  const length = request.headers.get("content-length");
  if (length !== null) {
    if (!/^[0-9]+(?![\s\S])/.test(length)) return yield* denied(400);
    // Compare decimal strings to avoid unbounded BigInt parsing of a header.
    const normalized = length.replace(/^0+/, "") || "0";
    const limit = MAX_PUSH_BYTES.toString();
    if (discovery && normalized !== "0") return yield* denied(400);
    if (
      scope === "write" &&
      (normalized.length > limit.length ||
        (normalized.length === limit.length && normalized > limit))
    )
      return yield* denied(413);
  }
  return {
    owner,
    name,
    service,
    discovery,
    suffix: discovery ? `/info/refs?service=${service}` : `/${service}`,
    scope,
  };
});

/** Stateless policy: every eligible operation authenticates and reads primary metadata anew. */
export function makeGitPolicy(
  credentials: Pick<GitCredentials["Service"], "authenticate">,
  metadata: Pick<RepositoryMetadataStore["Service"], "findAuthorized">,
  canonicalOrigin: string,
) {
  const origin = configuredOrigin(canonicalOrigin);
  return {
    authorize: Effect.fnUntraced(function* (
      request: Request,
    ): Effect.fn.Return<GitAuthorization, GitPolicyError> {
      const operation = yield* validate(request, origin);
      const authentication = yield* credentials
        .authenticate(request.headers.get("authorization"))
        .pipe(Effect.mapError(() => denied(503)));
      // Supplied invalid credentials never downgrade to anonymous public reads.
      if (authentication.kind === "invalid") return yield* denied(401);
      if (authentication.kind === "none" && operation.scope === "write") return yield* denied(401);
      const viewer = authentication.kind === "valid" ? authentication.userId : undefined;
      const repository = yield* metadata
        .findAuthorized(operation.owner, operation.name, viewer)
        .pipe(Effect.mapError(() => denied(503)));
      if (
        repository?.status !== "ready" ||
        (repository.ownerId !== viewer &&
          (operation.scope === "write" || repository.visibility !== "public"))
      )
        return yield* denied(authentication.kind === "none" ? 401 : 404);
      return {
        repository,
        service: operation.service,
        discovery: operation.discovery,
        suffix: operation.suffix,
        scope: operation.scope,
      };
    }),
  };
}

/** Never reflect causes, credential information, repository metadata or inbound headers. */
export function policyErrorResponse(error: GitPolicyError): Response {
  const bodies: Record<number, string> = {
    400: "Invalid Git request.\n",
    401: "Git authentication required.\n",
    404: "Repository unavailable.\n",
    405: "Git method not allowed.\n",
    413: "Git push exceeds the request limit.\n",
    415: "Unsupported Git request representation.\n",
    503: "Git service temporarily unavailable.\n",
  };
  const status = Object.hasOwn(bodies, error.status) ? error.status : 503;
  const headers = new Headers({
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-type": "text/plain; charset=utf-8",
  });
  if (status === 401) headers.set("www-authenticate", 'Basic realm="Simple Repos"');
  if (status === 503) headers.set("retry-after", "5");
  return new Response(bodies[status], { status, headers });
}
