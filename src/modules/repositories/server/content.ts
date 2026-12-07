import { Effect, Schema } from "effect";
import { validRefName } from "../../git/protocol";
import type { ObjectCacheScope } from "./object-cache";

export class ContentError extends Schema.TaggedError<ContentError>()("ContentError", {
  reason: Schema.Literals([
    "missing_commit",
    "missing_path",
    "oversized",
    "unsupported",
    "unavailable",
    "timeout",
    "budget",
  ]),
  limit: Schema.optional(Schema.Struct({ resource: Schema.String, maximum: Schema.Number })),
}) {}

/** Owns provider error classification, request deadline and shared call budget. */
export type ReadCall = (<A>(operation: () => Promise<A>) => Effect.Effect<A, ContentError>) & {
  objects?: ObjectCacheScope;
};
export type ContentRepo = Pick<ArtifactsRepo, "readCommit" | "readTree" | "readBlob">;
export type HistoryRepo = Pick<ArtifactsRepo, "readCommit" | "log">;
export type ReadmeOutcome =
  | { kind: "absent" }
  | { kind: "ready"; name: string; text: string; markdown: boolean }
  | { kind: "failed"; name: string; error: ContentError };
export type RepositoryContent =
  | { kind: "directory"; entries: ArtifactsTreeEntry[]; readme: ReadmeOutcome }
  | { kind: "file"; name: string; hash: string; executable: boolean; text: string }
  | { kind: "symlink"; name: string; hash: string; target: string }
  | { kind: "submodule"; name: string; hash: string };
export type ContentResult = { commit: ArtifactsCommitMetadata; content: RepositoryContent };
export type RawResult = { blob: Blob; name: string };
export type HistoryResult = { commits: ArtifactsCommitMetadata[]; hasMore: boolean };

const METADATA_LIMIT = 256 * 1024;
const INLINE_LIMIT = 512 * 1024;
const RAW_LIMIT = 10 * 1024 * 1024;
const oversized = (resource: string, maximum: number) =>
  new ContentError({ reason: "oversized", limit: { resource, maximum } });
const unsupported = () => new ContentError({ reason: "unsupported" });
const Hash = Schema.String.check(Schema.isMaxLength(40), Schema.isPattern(/^[a-f0-9]{40}$/));
const Segment = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isPattern(/^(?!\.{1,2}$)[^/\\]+$/u),
  Schema.makeFilter((segment) => !segment.includes("\0")),
);
const Identity = Schema.Struct({ name: Schema.String, email: Schema.String });
const SafeInteger = Schema.Number.check(Schema.makeFilter(Number.isSafeInteger));
const Commit = Schema.Struct({
  hash: Hash,
  treeHash: Hash,
  message: Schema.String,
  author: Identity,
  committer: Identity,
  parents: Schema.Array(Hash),
  authoredAt: SafeInteger,
  committedAt: SafeInteger,
});
const Entry = Schema.Struct({
  name: Segment,
  mode: Schema.String,
  hash: Hash,
  type: Schema.Literals(["tree", "blob", "symlink", "gitlink", "exec"]),
}).check(
  Schema.makeFilter(
    (entry) =>
      ({
        tree: "40000",
        blob: "100644",
        exec: "100755",
        symlink: "120000",
        gitlink: "160000",
      })[entry.type] === entry.mode,
  ),
);
const decodeCommit = Schema.decodeUnknownEffect(Commit);
const decodeEntries = Schema.decodeUnknownEffect(Schema.Array(Entry));
const decodePath = Schema.decodeUnknownEffect(Schema.Array(Segment));
const decodeHash = Schema.decodeUnknownEffect(Hash);

// Exact JSON string byte count without serializing/allocating an oversized string.
function jsonStringBytes(text: string): number {
  let size = 2;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 34 || c === 92 || [8, 9, 10, 12, 13].includes(c)) size += 2;
    else if (c < 32) size += 6;
    else if (c < 128) size++;
    else if (c < 2048) size += 2;
    else if (
      c >= 0xd800 &&
      c <= 0xdbff &&
      text.charCodeAt(i + 1) >= 0xdc00 &&
      text.charCodeAt(i + 1) <= 0xdfff
    ) {
      size += 4;
      i++;
    } else size += c >= 0xd800 && c <= 0xdfff ? 6 : 3;
    if (size > METADATA_LIMIT) return size;
  }
  return size;
}

export const validateCommit = Effect.fnUntraced(function* (input: ArtifactsCommitMetadata) {
  // Guard counts/individual string lengths before schema copies or byte accounting.
  if (Array.isArray(input?.parents) && input.parents.length > METADATA_LIMIT / 43)
    return yield* oversized("commit_metadata_bytes", METADATA_LIMIT);
  for (const text of [
    input?.message,
    input?.author?.name,
    input?.author?.email,
    input?.committer?.name,
    input?.committer?.email,
  ]) {
    if (typeof text === "string" && text.length > METADATA_LIMIT)
      return yield* oversized("commit_metadata_bytes", METADATA_LIMIT);
  }
  const commit = yield* decodeCommit(input, { onExcessProperty: "error" }).pipe(
    Effect.mapError(unsupported),
  );
  // Fixed field punctuation is counted using only an empty bounded skeleton.
  const skeleton = {
    ...commit,
    hash: "",
    treeHash: "",
    message: "",
    author: { name: "", email: "" },
    committer: { name: "", email: "" },
    parents: [],
  };
  let bytes = JSON.stringify(skeleton).length;
  for (const text of [
    commit.hash,
    commit.treeHash,
    commit.message,
    commit.author.name,
    commit.author.email,
    commit.committer.name,
    commit.committer.email,
  ])
    bytes += jsonStringBytes(text) - 2;
  bytes +=
    commit.parents.reduce((total, parent) => total + jsonStringBytes(parent), 0) +
    Math.max(0, commit.parents.length - 1);
  if (bytes > METADATA_LIMIT) return yield* oversized("commit_metadata_bytes", METADATA_LIMIT);
  return { ...commit, parents: [...commit.parents] };
});

/** Read validated immutable commit metadata without fetching trees or README content. */
export const readCommitDetails = Effect.fnUntraced(function* (
  repo: Pick<ArtifactsRepo, "readCommit">,
  call: ReadCall,
  hash: string,
): Effect.fn.Return<ArtifactsCommitMetadata, ContentError> {
  yield* decodeHash(hash).pipe(Effect.mapError(unsupported));
  const cached = call.objects?.json("commit", hash);
  const input =
    cached === undefined
      ? yield* call(() => repo.readCommit(hash))
      : (cached as ArtifactsCommitMetadata);
  if (input === null) return yield* new ContentError({ reason: "missing_commit" });
  const commit = yield* validateCommit(input);
  if (commit.hash !== hash) return yield* unsupported();
  if (cached === undefined) call.objects?.putJson("commit", hash, commit);
  return commit;
});
const readTree = Effect.fnUntraced(function* (repo: ContentRepo, call: ReadCall, hash: string) {
  yield* decodeHash(hash).pipe(Effect.mapError(unsupported));
  const cached = call.objects?.json("tree", hash);
  const input =
    cached === undefined
      ? yield* call(() => repo.readTree(hash))
      : (cached as ArtifactsTreeEntry[]);
  if (input === null) return yield* new ContentError({ reason: "missing_path" });
  if (Array.isArray(input) && input.length > 1000)
    return yield* oversized("directory_entries", 1000);
  // Reject huge names before allocating decoded entries; every entry must be navigable.
  if (Array.isArray(input))
    for (const entry of input) {
      if (typeof entry?.name === "string" && entry.name.length > 2048)
        return yield* oversized("path_bytes", 2048);
    }
  const entries = yield* decodeEntries(input, { onExcessProperty: "error" }).pipe(
    Effect.mapError(unsupported),
  );
  const names = new Set<string>();
  for (const entry of entries) {
    if (names.has(entry.name)) return yield* unsupported();
    if (new TextEncoder().encode(entry.name).length > 2048)
      return yield* oversized("path_bytes", 2048);
    names.add(entry.name);
  }
  if (cached === undefined) call.objects?.putJson("tree", hash, entries);
  return entries.map((entry) => ({ ...entry }));
});
const locate = Effect.fnUntraced(function* (
  repo: ContentRepo,
  call: ReadCall,
  hash: string,
  path: readonly string[],
) {
  if (path.length > 32) return yield* oversized("path_segments", 32);
  if (path.some((part) => typeof part === "string" && part.length > 2048))
    return yield* oversized("path_bytes", 2048);
  const segments = yield* decodePath(path).pipe(Effect.mapError(unsupported));
  let bytes = Math.max(0, segments.length - 1);
  for (const segment of segments) bytes += new TextEncoder().encode(segment).length;
  if (bytes > 2048) return yield* oversized("path_bytes", 2048);
  const commit = yield* readCommitDetails(repo, call, hash);
  let entry: ArtifactsTreeEntry = { name: "", hash: commit.treeHash, type: "tree", mode: "40000" };
  for (const segment of segments) {
    if (entry.type !== "tree") return yield* unsupported();
    const entries = yield* readTree(repo, call, entry.hash);
    const next = entries.find((candidate) => candidate.name === segment);
    if (!next) return yield* new ContentError({ reason: "missing_path" });
    entry = next;
  }
  return { commit, entry };
});
const readBlob = Effect.fnUntraced(function* (
  repo: ContentRepo,
  call: ReadCall,
  hash: string,
  maximum: number,
) {
  yield* decodeHash(hash).pipe(Effect.mapError(unsupported));
  const cached = call.objects?.blob(hash, maximum);
  const blob = cached ?? (yield* call(() => repo.readBlob(hash)));
  if (blob === null) return yield* new ContentError({ reason: "missing_path" });
  if (!(blob instanceof Blob) || !Number.isSafeInteger(blob.size) || blob.size < 0)
    return yield* unsupported();
  // Binding has already allocated the whole Blob. This bounds subsequent processing only.
  if (blob.size > maximum) return yield* oversized("blob_bytes", maximum);
  return blob;
});
const readText = Effect.fnUntraced(function* (repo: ContentRepo, call: ReadCall, hash: string) {
  const blob = yield* readBlob(repo, call, hash, INLINE_LIMIT);
  const bytes = yield* Effect.tryPromise({
    try: () => blob.arrayBuffer(),
    catch: () => new ContentError({ reason: "unavailable" }),
  });
  if (bytes.byteLength !== blob.size) return yield* unsupported();
  const text = yield* Effect.try({
    try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    catch: unsupported,
  });
  if (text.includes("\0")) return yield* unsupported();
  if (call.objects?.blob(hash, INLINE_LIMIT) === undefined)
    call.objects?.putBlob(hash, INLINE_LIMIT, blob);
  return text;
});

const readReadme = Effect.fnUntraced(function* (
  repo: ContentRepo,
  call: ReadCall,
  entries: ArtifactsTreeEntry[],
): Effect.fn.Return<ReadmeOutcome, never> {
  const rank = (name: string) =>
    ["readme.md", "readme.markdown", "readme"].indexOf(name.toLowerCase());
  const candidate = entries
    .filter((entry) => rank(entry.name) !== -1)
    .sort(
      (a, b) => rank(a.name) - rank(b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    )[0];
  if (!candidate) return { kind: "absent" };
  return yield* (
    candidate.type === "blob" || candidate.type === "exec"
      ? readText(repo, call, candidate.hash)
      : Effect.fail(unsupported())
  ).pipe(
    Effect.map(
      (text): ReadmeOutcome => ({
        kind: "ready",
        name: candidate.name,
        text,
        markdown: rank(candidate.name) !== 2,
      }),
    ),
    Effect.catch((error) =>
      Effect.succeed<ReadmeOutcome>({ kind: "failed", name: candidate.name, error }),
    ),
  );
});

/** Paths are already decoded once by the caller; percent signs are literal Git names. */
export const readContent = Effect.fnUntraced(function* (
  repo: ContentRepo,
  call: ReadCall,
  commitHash: string,
  path: readonly string[],
): Effect.fn.Return<ContentResult, ContentError> {
  const { commit, entry } = yield* locate(repo, call, commitHash, path);
  let content: RepositoryContent;
  if (entry.type === "tree") {
    const entries = yield* readTree(repo, call, entry.hash);
    // README preview is only a root-directory convenience; failures preserve the listing.
    const readme =
      path.length === 0 ? yield* readReadme(repo, call, entries) : { kind: "absent" as const };
    content = { kind: "directory", entries, readme };
  } else if (entry.type === "gitlink")
    content = { kind: "submodule", name: entry.name, hash: entry.hash };
  else {
    const text = yield* readText(repo, call, entry.hash);
    content =
      entry.type === "symlink"
        ? { kind: "symlink", name: entry.name, hash: entry.hash, target: text }
        : {
            kind: "file",
            name: entry.name,
            hash: entry.hash,
            executable: entry.type === "exec",
            text,
          };
  }
  return { commit, content };
});

/** Raw downloads only accept regular/executable files, never symlinks or gitlinks. */
export const readRaw = Effect.fnUntraced(function* (
  repo: ContentRepo,
  call: ReadCall,
  commitHash: string,
  path: readonly string[],
): Effect.fn.Return<RawResult, ContentError> {
  const { entry } = yield* locate(repo, call, commitHash, path);
  if (entry.type !== "blob" && entry.type !== "exec") return yield* unsupported();
  const blob = yield* readBlob(repo, call, entry.hash, RAW_LIMIT);
  if (call.objects?.blob(entry.hash, RAW_LIMIT) === undefined)
    call.objects?.putBlob(entry.hash, RAW_LIMIT, blob);
  return { blob, name: entry.name };
});

function sameCommit(a: ArtifactsCommitMetadata, b: ArtifactsCommitMetadata): boolean {
  return (
    a.hash === b.hash &&
    a.treeHash === b.treeHash &&
    a.message === b.message &&
    a.author.name === b.author.name &&
    a.author.email === b.author.email &&
    a.committer.name === b.committer.name &&
    a.committer.email === b.committer.email &&
    a.authoredAt === b.authoredAt &&
    a.committedAt === b.committedAt &&
    a.parents.length === b.parents.length &&
    a.parents.every((parent, index) => parent === b.parents[index])
  );
}

export const readHistory = Effect.fnUntraced(function* (
  repo: HistoryRepo,
  call: ReadCall,
  commitHash: string,
  offset: number,
): Effect.fn.Return<HistoryResult, ContentError> {
  yield* Schema.decodeUnknownEffect(SafeInteger.check(Schema.isGreaterThanOrEqualTo(0)))(
    offset,
  ).pipe(Effect.mapError(unsupported));
  const pinned = yield* readCommitDetails(repo, call, commitHash);
  const input = yield* call(() => repo.log({ ref: pinned.hash, offset, limit: 51 }));
  if (!Array.isArray(input)) return yield* unsupported();
  if (input.length > 51) return yield* oversized("history_entries", 51);
  const commits: ArtifactsCommitMetadata[] = [];
  const hashes = new Set<string>();
  for (const item of input) {
    const commit = yield* validateCommit(item);
    if (commit.hash === pinned.hash && !sameCommit(commit, pinned)) return yield* unsupported();
    if (hashes.has(commit.hash)) return yield* unsupported();
    const previous = commits.at(-1);
    if (previous && previous.parents[0] !== commit.hash) return yield* unsupported();
    hashes.add(commit.hash);
    // Also validate the lookahead's outgoing edge, which has no adjacent returned commit.
    if (commit.parents[0] && hashes.has(commit.parents[0])) return yield* unsupported();
    commits.push(commit);
  }
  if (offset === 0 && commits[0]?.hash !== pinned.hash) return yield* unsupported();
  // A short page must end at the first-parent root, not silently truncate history.
  if (commits.length > 0 && commits.length < 51 && commits.at(-1)?.parents.length !== 0)
    return yield* unsupported();
  return { commits: commits.slice(0, 50), hasMore: commits.length === 51 };
});

/** Native binding resolves an exact branch freshly, without a transport token. */
export const resolveBranchCommit = Effect.fnUntraced(function* (
  repo: Pick<ArtifactsRepo, "log">,
  call: ReadCall,
  branch: string,
) {
  const ref = `refs/heads/${branch}`;
  if (!validRefName(ref) || new TextEncoder().encode(ref).byteLength > 65516) return undefined;
  const input = yield* call(() => repo.log({ ref, limit: 1 }));
  if (!Array.isArray(input) || input.length > 1) return yield* unsupported();
  if (!input.length) return undefined;
  const commit = yield* validateCommit(input[0]);
  if (call.objects?.json("commit", commit.hash) === undefined)
    call.objects?.putJson("commit", commit.hash, commit);
  return commit.hash;
});
