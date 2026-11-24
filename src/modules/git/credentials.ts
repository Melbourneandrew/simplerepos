import { Context, Effect, Layer, Option, Schema } from "effect";
import { hash, randomToken } from "../auth/server/security";
import { Persistence } from "../database/persistence";

export class GitCredentialUnavailable extends Schema.TaggedError<GitCredentialUnavailable>()(
  "GitCredentialUnavailable",
  {},
) {}
export class GitCredentialError extends Schema.TaggedError<GitCredentialError>()(
  "GitCredentialError",
  {
    reason: Schema.Literals([
      "unauthorized",
      "request",
      "not_found",
      "credential_active",
      "credential_rate",
    ]),
  },
) {}
export type GitAuthentication =
  | { kind: "none" }
  | { kind: "invalid" }
  | { kind: "valid"; userId: string; username: string };
export type GitCredentialPersistence = Pick<
  Persistence["Service"],
  "issueCredential" | "credentials" | "credential" | "revokeCredential"
>;
export type GitCredentialMetadata = Effect.Success<
  ReturnType<GitCredentialPersistence["issueCredential"]>
>["credential"];
export type GitCredentialIssue =
  | { created: true; credential: GitCredentialMetadata; secret: string }
  | { created: false; credential: GitCredentialMetadata };

// Absolute end assertions deliberately avoid JavaScript's `$` trailing-newline exception.
const RequestKey = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,128}(?![\s\S])/));
const Header = Schema.String.check(
  Schema.isMaxLength(512),
  Schema.isPattern(/^Basic +[A-Za-z0-9+/]+={0,2}(?![\s\S])/i),
);
const BasicPair = Schema.Struct({
  username: Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{1,37}[a-z0-9](?![\s\S])/i)),
  secret: Schema.String.check(Schema.isPattern(/^sr_[a-f0-9]{64}(?![\s\S])/)),
});
const parseBasic = (authorization: string) => {
  if (Option.isNone(Schema.decodeUnknownOption(Header)(authorization))) return undefined;
  const encoded = authorization.slice(authorization.indexOf(" ")).trimStart();
  try {
    const decoded = atob(encoded);
    // atob alone accepts noncanonical padding/unused bits and whitespace.
    if (btoa(decoded) !== encoded) return undefined;
    const colon = decoded.indexOf(":");
    if (colon === -1) return undefined;
    const pair = Schema.decodeUnknownOption(BasicPair)({
      username: decoded.slice(0, colon),
      secret: decoded.slice(colon + 1),
    });
    return Option.isSome(pair)
      ? { username: pair.value.username.toLowerCase(), secret: pair.value.secret }
      : undefined;
  } catch {
    return undefined;
  }
};
const unavailable = () => new GitCredentialUnavailable({});
const owner = (ownerId: string | undefined) =>
  ownerId
    ? Effect.succeed(ownerId)
    : Effect.fail(new GitCredentialError({ reason: "unauthorized" }));
const mutationError = (error: { reason: string }) => {
  switch (error.reason) {
    case "not_found":
    case "credential_active":
    case "credential_rate":
      return new GitCredentialError({ reason: error.reason });
    default:
      return unavailable();
  }
};

/** ownerId must come from a trusted primary browser session, never form input. */
export function makeGitCredentials(
  persistence: GitCredentialPersistence,
  clock: () => number = Date.now,
) {
  return {
    issue: Effect.fnUntraced(function* (
      ownerId: string | undefined,
      requestKey: unknown,
    ): Effect.fn.Return<GitCredentialIssue, GitCredentialError | GitCredentialUnavailable> {
      const userId = yield* owner(ownerId);
      const key = yield* Schema.decodeUnknownEffect(RequestKey)(requestKey).pipe(
        Effect.mapError(() => new GitCredentialError({ reason: "request" })),
      );
      const material = yield* Effect.tryPromise({
        try: async () => {
          const secret = `sr_${randomToken()}`;
          return { secret, tokenHash: await hash(secret), id: crypto.randomUUID() };
        },
        catch: unavailable,
      });
      const result = yield* persistence
        .issueCredential(
          {
            id: material.id,
            userId,
            name: "Git HTTPS",
            tokenHash: material.tokenHash,
            requestKey: key,
          },
          clock(),
        )
        .pipe(Effect.mapError(mutationError));
      // A replay's freshly generated material is discarded, never returned or stored.
      return result.created
        ? { created: true, credential: result.credential, secret: material.secret }
        : { created: false, credential: result.credential };
    }),
    list: Effect.fnUntraced(function* (ownerId: string | undefined) {
      const userId = yield* owner(ownerId);
      return yield* persistence.credentials(userId, clock()).pipe(Effect.mapError(mutationError));
    }),
    revoke: Effect.fnUntraced(function* (ownerId: string | undefined, credentialId: unknown) {
      const userId = yield* owner(ownerId);
      const id = yield* Schema.decodeUnknownEffect(RequestKey)(credentialId).pipe(
        Effect.mapError(() => new GitCredentialError({ reason: "request" })),
      );
      return yield* persistence
        .revokeCredential(userId, id, clock())
        .pipe(Effect.mapError(mutationError));
    }),
    authenticate: Effect.fnUntraced(function* (
      authorization: string | null,
    ): Effect.fn.Return<GitAuthentication, GitCredentialUnavailable> {
      if (authorization === null) return { kind: "none" };
      const pair = parseBasic(authorization);
      if (!pair) return { kind: "invalid" };
      const tokenHash = yield* Effect.tryPromise({
        try: () => hash(pair.secret),
        catch: unavailable,
      });
      const user = yield* persistence
        .credential(pair.username, tokenHash, clock())
        .pipe(Effect.mapError(unavailable));
      return user
        ? { kind: "valid", userId: user.id, username: user.username }
        : { kind: "invalid" };
    }),
  };
}
export class GitCredentials extends Context.Service<
  GitCredentials,
  ReturnType<typeof makeGitCredentials>
>()("simplerepos/git/GitCredentials") {
  static layer(clock: () => number = Date.now) {
    return Layer.effect(
      GitCredentials,
      Effect.map(Persistence, (persistence) => makeGitCredentials(persistence, clock)),
    );
  }
}
