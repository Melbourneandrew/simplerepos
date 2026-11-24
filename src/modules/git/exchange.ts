import { Effect, Schema } from "effect";
import type { RepositoryMetadata } from "../database/repository-metadata";
import type { ArtifactConfiguration } from "../repositories/domain/input";
import {
  ArtifactBudget,
  discoverRefs,
  withArtifact,
  withProviderToken,
} from "../repositories/server/artifacts";
import type { InitializationLease, makeInitialization } from "./initialization";
import {
  MAX_PUSH_REPORT_BYTES,
  PushCommandReader,
  type PushCommands,
  PushProtocolError,
  parsePushReport,
} from "./push-protocol";

export const MAX_PUSH_BYTES = 10 * 1024 * 1024;
export class GitExchangeError extends Schema.TaggedError<GitExchangeError>()("GitExchangeError", {
  status: Schema.Number,
}) {}
export type GitExchangeOperation = {
  repository: RepositoryMetadata;
  service: "git-upload-pack" | "git-receive-pack";
  discovery: boolean;
  suffix: string;
  scope: "read" | "write";
};
const unavailable = () => new GitExchangeError({ status: 503 });
const failure = (error: unknown) =>
  error instanceof GitExchangeError
    ? error
    : error instanceof PushProtocolError
      ? new GitExchangeError({ status: error.reason === "oversized" ? 413 : 400 })
      : unavailable();
export const gitHeaders = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};
export function exchangeErrorResponse(status = 503) {
  return new Response(
    status === 413
      ? "Git request too large.\n"
      : status === 400
        ? "Invalid Git request.\n"
        : "Git service temporarily unavailable; inspect refs before retrying a push.\n",
    {
      status,
      headers: {
        ...gitHeaders,
        "content-type": "text/plain; charset=utf-8",
        ...(status === 503 ? { "retry-after": "5" } : {}),
      },
    },
  );
}
const io = <A>(f: () => Promise<A>) => Effect.tryPromise({ try: f, catch: failure });
const sync = <A>(f: () => A) => Effect.try({ try: f, catch: failure });

/** HTTP bridge owns a supervised Effect until the streamed provider body ends or cancels.
 * hold MUST be the request's ctx.waitUntil in the Worker; returning Response alone
 * must not release the Artifacts capability/token still feeding its body. */
export function makeGitExchange(
  initialization: ReturnType<typeof makeInitialization>,
  artifacts: Pick<Artifacts, "get">,
  configuration: ArtifactConfiguration,
  options: { fetcher?: typeof fetch; budget?: () => ArtifactBudget } = {},
) {
  const fetcher = options.fetcher ?? fetch;
  return function respond<E>(
    request: Request,
    authorization: Effect.Effect<GitExchangeOperation, E>,
    hold: (task: Promise<unknown>) => void,
    policyFailure: (error: E) => Response,
  ): Promise<Response> {
    const budget = options.budget?.() ?? new ArtifactBudget(60_000);
    const scopedFetch: typeof fetch = async (target, init) => {
      const result = await fetcher(target, init);
      if (budget.controller.signal.aborted || budget.remaining <= 0) {
        void result.body?.cancel().catch(() => {});
        throw unavailable();
      }
      return result;
    };
    let publish!: (response: Response) => void;
    let published = false;
    const response = new Promise<Response>((resolve) => {
      publish = (value) => {
        if (!published) {
          published = true;
          resolve(value);
        }
      };
    });
    let input: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let requestFailure: GitExchangeError | undefined;
    let upstreamReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let breakResponse: (() => void) | undefined;
    let disconnected!: () => void;
    const disconnect = new Promise<never>((_, reject) => {
      disconnected = () => {
        budget.controller.abort();
        breakResponse?.();
        reject(unavailable());
      };
    });
    // The disconnect promise is installed in the Effect race below; also handle
    // immediate cancellation before the scheduled fiber starts.
    void disconnect.catch(() => {});
    request.signal.addEventListener("abort", disconnected, { once: true });
    if (request.signal.aborted) disconnected();
    const program = Effect.gen(function* () {
      const operation = yield* authorization.pipe(
        Effect.catch((error) => {
          publish(policyFailure(error));
          return Effect.succeed(undefined);
        }),
      );
      if (!operation) return;
      if (budget.controller.signal.aborted) return yield* unavailable();
      const push = !operation.discovery && operation.scope === "write";
      let count = 0;
      let inputFinished = operation.discovery;
      let inputDone!: () => void;
      const inputCompletion = new Promise<void>((resolve) => {
        inputDone = resolve;
      });
      if (operation.discovery) inputDone();
      if (!operation.discovery) {
        if (!request.body) return yield* new GitExchangeError({ status: 400 });
        input = request.body.getReader();
      }
      const readInput = async () => {
        if (!input) throw unavailable();
        const reader = input;
        const next = await budget.wait(() => reader.read());
        if (next.done) {
          inputFinished = true;
          inputDone();
        } else {
          count += next.value.byteLength;
          if (push && count > MAX_PUSH_BYTES) {
            budget.controller.abort();
            requestFailure = new GitExchangeError({ status: 413 });
            throw requestFailure;
          }
        }
        return next;
      };
      let parsed: { commands: PushCommands; prefix: Uint8Array; remainder: Uint8Array } | undefined;
      if (push) {
        const prefix = new PushCommandReader();
        while (!parsed) {
          const next = yield* io(readInput);
          if (next.done) {
            yield* sync(() => prefix.finish());
            return yield* new GitExchangeError({ status: 400 });
          }
          parsed = yield* sync(() => prefix.append(next.value));
        }
      }
      const first = parsed;
      yield* withArtifact(
        artifacts,
        configuration,
        operation.repository.artifactName,
        budget,
        (repo, remote) =>
          Effect.gen(function* () {
            // Discovery remains available during uncertainty, including owner ls-remote.
            // Only a new push with no established default needs initialization serialization.
            const refs =
              push && operation.repository.defaultBranch === null
                ? yield* discoverRefs(repo, remote, budget, scopedFetch)
                : undefined;
            yield* withProviderToken(repo, budget, operation.scope, (providerAuthorization) =>
              Effect.gen(function* () {
                let lease: InitializationLease | undefined;
                if (first && refs)
                  lease = yield* initialization.begin(operation.repository, first.prefix, refs);
                const chunks = first
                  ? [first.prefix, first.remainder].filter((chunk) => chunk.length > 0)
                  : [];
                const body = operation.discovery
                  ? undefined
                  : new ReadableStream<Uint8Array>(
                      {
                        async pull(controller) {
                          try {
                            const chunk = chunks.shift();
                            if (chunk) {
                              controller.enqueue(chunk);
                              return;
                            }
                            const next = await readInput();
                            if (next.done) controller.close();
                            else controller.enqueue(next.value);
                          } catch (error) {
                            controller.error(failure(error));
                            budget.controller.abort();
                          }
                        },
                        cancel() {
                          void input?.cancel().catch(() => {});
                        },
                      },
                      { highWaterMark: 0 },
                    );
                const mime = `application/x-${operation.service}-${operation.discovery ? "advertisement" : "result"}`;
                const headers = new Headers({
                  authorization: providerAuthorization,
                  accept: mime,
                  "accept-encoding": "identity",
                });
                if (!operation.discovery)
                  headers.set("content-type", `application/x-${operation.service}-request`);
                if (
                  request.headers.get("content-encoding")?.toLowerCase() === "gzip" &&
                  operation.service === "git-upload-pack" &&
                  !operation.discovery
                )
                  headers.set("content-encoding", "gzip");
                const negotiation = request.headers.get("git-protocol");
                if (negotiation) headers.set("git-protocol", negotiation);
                // No client Authorization, cookies, hop-by-hop headers, content length,
                // forwarding metadata, Access assertions, or arbitrary provider paths.
                const init: RequestInit & { duplex?: "half" } = {
                  method: operation.discovery ? "GET" : "POST",
                  headers,
                  body,
                  redirect: "manual",
                  signal: budget.controller.signal,
                  ...(body ? { duplex: "half" as const } : {}),
                };
                const upstream = yield* budget.call(() =>
                  scopedFetch(`${remote}${operation.suffix}`, init),
                );
                if (
                  upstream.status !== 200 ||
                  upstream.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !==
                    mime ||
                  ![null, "identity"].includes(upstream.headers.get("content-encoding")) ||
                  !upstream.body
                ) {
                  void upstream.body?.cancel().catch(() => {});
                  return yield* new GitExchangeError({
                    status: upstream.status === 413 ? 413 : 503,
                  });
                }
                const reader = upstream.body.getReader();
                upstreamReader = reader;
                if (push && first) {
                  // receive-pack returns a bounded status report, not a pack. Buffer only
                  // that report so malformed/incomplete outcomes cannot acknowledge success.
                  const buffer = new Uint8Array(MAX_PUSH_REPORT_BYTES);
                  let length = 0;
                  while (true) {
                    const next = yield* io(() => budget.wait(() => reader.read()));
                    if (next.done) break;
                    if (length + next.value.length > buffer.length) return yield* unavailable();
                    buffer.set(next.value, length);
                    length += next.value.length;
                  }
                  if (!inputFinished) yield* io(() => budget.wait(() => inputCompletion));
                  const bytes = buffer.slice(0, length);
                  if (first.commands.report) {
                    yield* Effect.try({
                      try: () => parsePushReport(bytes, first.commands),
                      catch: unavailable,
                    });
                    if (lease) yield* initialization.report(lease, bytes);
                  } else if (lease) {
                    const observed = yield* discoverRefs(repo, remote, budget, scopedFetch);
                    yield* initialization.reconcile(operation.repository, observed);
                  }
                  publish(
                    new Response(bytes, { headers: { ...gitHeaders, "content-type": mime } }),
                  );
                  return;
                }
                let completed!: () => void, failed!: () => void;
                const completion = new Promise<void>((resolve, reject) => {
                  completed = resolve;
                  failed = () => reject(unavailable());
                });
                void completion.catch(() => {});
                let closed = false;
                const stream = new ReadableStream<Uint8Array>(
                  {
                    start(controller) {
                      breakResponse = () => {
                        if (!closed) {
                          closed = true;
                          controller.error(unavailable());
                          failed();
                        }
                      };
                    },
                    async pull(controller) {
                      try {
                        const next = await budget.wait(() => reader.read());
                        if (closed) return;
                        if (next.done) {
                          closed = true;
                          controller.close();
                          completed();
                        } else controller.enqueue(next.value);
                      } catch {
                        breakResponse?.();
                      }
                    },
                    cancel() {
                      closed = true;
                      budget.controller.abort();
                      void upstreamReader?.cancel().catch(() => {});
                      failed();
                    },
                  },
                  { highWaterMark: 0 },
                );
                publish(new Response(stream, { headers: { ...gitHeaders, "content-type": mime } }));
                yield* io(() => completion);
              }),
            );
          }),
      );
    });
    const task = Effect.runPromise(
      program.pipe(
        Effect.raceFirst(io(() => disconnect)),
        Effect.timeoutOrElse({
          duration: budget.remaining,
          orElse: () => Effect.fail(unavailable()),
        }),
        Effect.catch((error) => {
          breakResponse?.();
          publish(
            exchangeErrorResponse(
              requestFailure?.status ?? (error instanceof GitExchangeError ? error.status : 503),
            ),
          );
          return Effect.void;
        }),
      ),
    )
      .catch(() => {
        breakResponse?.();
        publish(exchangeErrorResponse());
      })
      .finally(() => {
        budget.controller.abort();
        request.signal.removeEventListener("abort", disconnected);
        void input?.cancel().catch(() => {});
        if (!input && request.body && !request.body.locked)
          void request.body.cancel().catch(() => {});
        void upstreamReader?.cancel().catch(() => {});
      });
    hold(task);
    return response;
  };
}
