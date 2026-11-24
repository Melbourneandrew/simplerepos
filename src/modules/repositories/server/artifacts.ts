import { Effect, Schema } from "effect";
import {
  MAX_ADVERTISEMENT_BYTES,
  OversizedAdvertisementError,
  parseAdvertisement,
  UnsupportedAdvertisementError,
} from "../../git/protocol";
import { ArtifactConfiguration } from "../domain/input";

export class ArtifactError extends Schema.TaggedError<ArtifactError>()("ArtifactError", {
  reason: Schema.Literals([
    "missing",
    "exists",
    "in_progress",
    "oversized",
    "unsupported",
    "mapping",
    "timeout",
    "budget",
    "unavailable",
  ]),
}) {}
const fail = (reason: ArtifactError["reason"]): never => {
  throw new ArtifactError({ reason });
};
const Code = Schema.Struct({ code: Schema.String });
export const artifactFailure = (error: unknown): ArtifactError => {
  if (error instanceof ArtifactError) return error;
  if (error instanceof OversizedAdvertisementError)
    return new ArtifactError({ reason: "oversized" });
  if (error instanceof UnsupportedAdvertisementError)
    return new ArtifactError({ reason: "unsupported" });
  const code = Schema.is(Code)(error) ? error.code : undefined;
  const reason =
    code === "NOT_FOUND"
      ? "missing"
      : code === "ALREADY_EXISTS"
        ? "exists"
        : code === "MEMORY_LIMIT"
          ? "oversized"
          : ["CREATE_IN_PROGRESS", "IMPORT_IN_PROGRESS", "FORK_IN_PROGRESS"].includes(code ?? "")
            ? "in_progress"
            : "unavailable";
  return new ArtifactError({ reason });
};

/** Request-local provider-call and wall-clock budget; never an authorization cache. */
export class ArtifactBudget {
  readonly controller = new AbortController();
  readonly deadline: number;
  calls = 0;
  constructor(
    readonly milliseconds = 15_000,
    readonly maxCalls = 64,
  ) {
    this.deadline = performance.now() + milliseconds;
  }
  get remaining() {
    return Math.max(0, this.deadline - performance.now());
  }
  // End provider waits slightly before the scope deadline so a typed optional
  // README failure can be returned with its already-read listing, without a race
  // against scope interruption. This margin never extends the 15-second limit.
  get operationRemaining() {
    return Math.max(0, this.remaining - Math.min(10, this.milliseconds / 10));
  }
  async wait<A>(operation: () => Promise<A>): Promise<A> {
    if (this.operationRemaining <= 0) return fail("timeout");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            this.controller.abort();
            reject(new ArtifactError({ reason: "timeout" }));
          }, this.operationRemaining);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  async run<A>(operation: () => Promise<A>): Promise<A> {
    if (this.calls >= this.maxCalls) return fail("budget");
    this.calls++;
    return this.wait(operation);
  }
  call = <A>(operation: () => Promise<A>) =>
    Effect.tryPromise({ try: () => this.run(operation), catch: artifactFailure });
  // Cleanup does not exceed the same call/deadline budget. A scoped token's
  // requested 60-second TTL bounds a cleanup failure; bootstrap cleanup is not optional.
  cleanup = (operation: () => Promise<unknown>) =>
    Effect.suspend(() =>
      this.operationRemaining > 0 && this.calls < this.maxCalls
        ? this.call(operation).pipe(Effect.ignore)
        : Effect.void,
    );
}
const Name = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}(?![\s\S])/));
const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256));
const Mapping = Schema.Struct({
  id: Id,
  name: Name,
  remote: Schema.String.check(Schema.isMaxLength(1024)),
});
declare const verifiedArtifactRemote: unique symbol;
export type ArtifactRemote = string & { readonly [verifiedArtifactRemote]: true };
export function verifiedRemote(
  configuration: ArtifactConfiguration,
  name: string,
  info: unknown,
): ArtifactRemote {
  if (
    !Schema.is(ArtifactConfiguration)(configuration) ||
    !Schema.is(Name)(name) ||
    !Schema.is(Mapping)(info)
  )
    return fail("mapping");
  const expected = `https://${configuration.accountId}.artifacts.cloudflare.net/git/${configuration.namespace}/${name}.git`;
  // Exact comparison rejects userinfo, ports, encodings, redirects, query/fragment,
  // alternative accounts/namespaces and the binding's HTTP loopback dev remotes.
  if (info.name !== name || info.remote !== expected) return fail("mapping");
  return expected as ArtifactRemote;
}
const attempt = <A>(operation: () => A) => Effect.try({ try: operation, catch: artifactFailure });
async function acquire(binding: Pick<Artifacts, "get">, name: string, budget: ArtifactBudget) {
  let abandoned = false;
  let acquired: ArtifactsRepo | undefined;
  try {
    return await budget.run(async () => {
      const repo = await binding.get(name);
      if (abandoned) {
        repo[Symbol.dispose]();
        return fail("timeout");
      }
      acquired = repo;
      return repo;
    });
  } catch (error) {
    abandoned = true;
    acquired?.[Symbol.dispose]();
    throw error;
  }
}
export const withArtifact = Effect.fn("withArtifact")(function* <A, E>(
  binding: Pick<Artifacts, "get">,
  configuration: ArtifactConfiguration,
  name: string,
  budget: ArtifactBudget,
  use: (
    repo: ArtifactsRepo,
    remote: ArtifactRemote,
    info: ArtifactsRepoInfo,
  ) => Effect.Effect<A, E>,
) {
  // Validate configuration and opaque name before asking the binding for a handle.
  yield* attempt(() =>
    verifiedRemote(configuration, name, {
      id: "validation",
      name,
      remote: `https://${configuration.accountId}.artifacts.cloudflare.net/git/${configuration.namespace}/${name}.git`,
    }),
  );
  return yield* Effect.acquireUseRelease(
    Effect.tryPromise({ try: () => acquire(binding, name, budget), catch: artifactFailure }),
    (repo) =>
      Effect.gen(function* () {
        const info = yield* budget.call(() => repo.info());
        const remote = yield* attempt(() => verifiedRemote(configuration, name, info));
        return yield* use(repo, remote, info).pipe(
          Effect.timeoutOrElse({
            duration: budget.remaining,
            orElse: () => {
              budget.controller.abort();
              return Effect.fail(new ArtifactError({ reason: "timeout" }));
            },
          }),
        );
      }),
    (repo) => Effect.sync(() => repo[Symbol.dispose]()),
  );
});
const ScopedToken = Schema.Struct({
  id: Id,
  plaintext: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
  scope: Schema.Literals(["read", "write"]),
  expiresAt: Schema.String.check(Schema.isMaxLength(128)),
});
export function providerAuthorization(
  token: unknown,
  scope: "read" | "write",
  startedAt: number,
  now = Date.now(),
): string {
  if (!Schema.is(ScopedToken)(token) || token.scope !== scope) return fail("unavailable");
  const expiration = Date.parse(token.expiresAt);
  // Artifacts documents a full token with ?expires=unix-seconds. HTTP Basic
  // consumes only the secret portion; no assumed secret prefix or fixed length.
  const match = /^([\x21-\x7e]+)\?expires=([0-9]+)(?![\s\S])/.exec(token.plaintext);
  if (
    !match ||
    match[1].includes("?expires=") ||
    !Number.isFinite(expiration) ||
    expiration <= now ||
    expiration > startedAt + 61_000 ||
    Math.abs(Number(match[2]) * 1000 - expiration) >= 1000
  )
    return fail("unavailable");
  return `Basic ${btoa(`x:${match[1]}`)}`;
}
export const withProviderToken = Effect.fn("withProviderToken")(function* <A, E>(
  repo: ArtifactsRepo,
  budget: ArtifactBudget,
  scope: "read" | "write",
  use: (authorization: string) => Effect.Effect<A, E>,
) {
  const startedAt = Date.now();
  return yield* Effect.acquireUseRelease(
    budget.call(() => repo.createToken(scope, 60)),
    (token) =>
      Effect.gen(function* () {
        const authorization = yield* attempt(() => providerAuthorization(token, scope, startedAt));
        return yield* use(authorization);
      }),
    (token) =>
      Schema.is(Schema.Struct({ id: Id }))(token)
        ? budget.cleanup(() => repo.revokeToken(token.id))
        : Effect.void,
  );
});
export async function boundedAdvertisement(response: Response, budget: ArtifactBudget) {
  if (!response.body) return fail("unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const next = await budget.wait(() => reader.read());
      if (next.done) break;
      length += next.value.byteLength;
      if (length > MAX_ADVERTISEMENT_BYTES) return fail("oversized");
      chunks.push(next.value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}
export const discoverRefs = Effect.fn("discoverRefs")(function* (
  repo: ArtifactsRepo,
  remote: ArtifactRemote,
  budget: ArtifactBudget,
  fetcher: typeof fetch = fetch,
) {
  return yield* withProviderToken(repo, budget, "read", (authorization) =>
    Effect.gen(function* () {
      const response = yield* budget.call(() =>
        fetcher(`${remote}/info/refs?service=git-upload-pack`, {
          method: "GET",
          redirect: "manual",
          signal: budget.controller.signal,
          headers: {
            Authorization: authorization,
            "Git-Protocol": "version=1",
            Accept: "application/x-git-upload-pack-advertisement",
            "Accept-Encoding": "identity",
          },
        }),
      );
      if (
        response.status !== 200 ||
        response.headers.get("content-type")?.split(";", 1)[0].trim() !==
          "application/x-git-upload-pack-advertisement" ||
        ![null, "identity"].includes(response.headers.get("content-encoding"))
      ) {
        void response.body?.cancel().catch(() => {});
        return yield* new ArtifactError({ reason: "unavailable" });
      }
      const bytes = yield* Effect.tryPromise({
        try: () => boundedAdvertisement(response, budget),
        catch: artifactFailure,
      });
      return yield* attempt(() =>
        parseAdvertisement(bytes)
          .refs.map((ref) => ({ ...ref, hash: ref.hash.toLowerCase() }))
          .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
      );
    }),
  );
});
export const discoverBranches = Effect.fn("discoverBranches")(function* (
  repo: ArtifactsRepo,
  remote: ArtifactRemote,
  budget: ArtifactBudget,
  fetcher: typeof fetch = fetch,
) {
  const refs = yield* discoverRefs(repo, remote, budget, fetcher);
  return refs
    .filter((ref) => ref.name.startsWith("refs/heads/"))
    .map((ref) => ({ ...ref, name: ref.name.slice(11) }));
});
const TokenList = Schema.Struct({
  total: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  tokens: Schema.Array(
    Schema.Struct({ id: Id, state: Schema.Literals(["active", "expired", "revoked"]) }),
  ).check(Schema.isMaxLength(64)),
});
export const ensureArtifact = Effect.fn("ensureArtifact")(function* <E>(
  binding: Pick<Artifacts, "get" | "create">,
  configuration: ArtifactConfiguration,
  name: string,
  description: string,
  budget: ArtifactBudget,
  ready: () => Effect.Effect<boolean, E>,
) {
  const inspect = (expectedId?: string) =>
    withArtifact(binding, configuration, name, budget, (repo, _remote, info) =>
      Effect.gen(function* () {
        if (expectedId && info.id !== expectedId)
          return yield* new ArtifactError({ reason: "mapping" });
        // get() rejects CREATE_IN_PROGRESS; a successful handle denotes completed
        // provisioning, including its initial token. Read token IDs BEFORE the primary
        // ready check. Another reconciler can mark ready meanwhile: never revoke a
        // normal transport token issued after that transition.
        const listed = yield* budget.call(() => repo.listTokens());
        if (yield* ready()) return;
        const tokens = yield* attempt(() => {
          if (!Schema.is(TokenList)(listed) || listed.total !== listed.tokens.length)
            return fail("unavailable");
          return listed.tokens.filter((token) => token.state === "active");
        });
        for (const token of tokens) yield* budget.call(() => repo.revokeToken(token.id));
      }),
    );
  return yield* inspect().pipe(
    Effect.catch((error) => {
      if (!(error instanceof ArtifactError) || error.reason !== "missing")
        return Effect.fail(error);
      return Effect.gen(function* () {
        if (yield* ready()) return yield* new ArtifactError({ reason: "unavailable" });
        const created = yield* budget
          .call(() => binding.create(name, { description, readOnly: false }))
          .pipe(
            Effect.catch((failure) =>
              failure.reason === "exists" ? Effect.succeed(undefined) : Effect.fail(failure),
            ),
          );
        if (created) yield* attempt(() => verifiedRemote(configuration, name, created));
        return yield* inspect(created?.id);
      });
    }),
  );
});
