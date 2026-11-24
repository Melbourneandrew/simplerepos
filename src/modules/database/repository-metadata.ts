import { and, asc, eq, gt, or, sql } from "drizzle-orm";
import { Context, Effect, Layer, Schema } from "effect";
import { database } from "./client";
import { repos, repositoryInitializations, users } from "./schema";

export class MetadataError extends Schema.TaggedError<MetadataError>()("MetadataError", {
  reason: Schema.Literals(["unavailable", "unauthenticated"]),
}) {}
export type DirectoryScope =
  | { kind: "public" }
  | { kind: "mine" }
  | { kind: "owner"; owner: string };
export type DirectoryPosition = { owner: string; name: string };
export type RepositoryMetadata = typeof repos.$inferSelect & { owner: string };
const publicFields = {
  owner: users.username,
  name: repos.name,
  description: repos.description,
  visibility: repos.visibility,
  createdAt: repos.createdAt,
};
export function makeRepositoryMetadata(binding: D1Database) {
  const db = database(binding);
  const boundary = <A>(read: () => Promise<A>) =>
    Effect.tryPromise({
      try: read,
      catch: (error) =>
        error instanceof MetadataError ? error : new MetadataError({ reason: "unavailable" }),
    });
  return {
    findAuthorized: (owner: string, name: string, viewerId?: string) =>
      boundary(async () => {
        const row = await db
          .select({ repository: repos, owner: users.username })
          .from(repos)
          .innerJoin(users, eq(repos.ownerId, users.id))
          .where(
            and(
              eq(users.username, owner),
              eq(repos.name, name),
              eq(repos.status, "ready"),
              viewerId
                ? or(eq(repos.visibility, "public"), eq(repos.ownerId, viewerId))
                : eq(repos.visibility, "public"),
            ),
          )
          .get();
        return row ? { ...row.repository, owner: row.owner } : undefined;
      }),
    owner: (username: string) =>
      boundary(() =>
        db
          .select({ username: users.username })
          .from(users)
          .where(eq(users.username, username))
          .get(),
      ),
    request: (ownerId: string, requestKey: string) =>
      boundary(() =>
        db
          .select()
          .from(repos)
          .where(and(eq(repos.ownerId, ownerId), eq(repos.requestKey, requestKey)))
          .get(),
      ),
    reservation: (ownerId: string, name: string) =>
      boundary(() =>
        db
          .select()
          .from(repos)
          .where(and(eq(repos.ownerId, ownerId), eq(repos.name, name)))
          .get(),
      ),
    pending: (ownerId: string) =>
      boundary(() =>
        db
          .select()
          .from(repos)
          .where(and(eq(repos.ownerId, ownerId), sql`${repos.status} != 'ready'`))
          .orderBy(repos.name)
          .limit(10)
          .all(),
      ),
    initialization: (repoId: string) =>
      boundary(() =>
        db
          .select()
          .from(repositoryInitializations)
          .where(eq(repositoryInitializations.repoId, repoId))
          .get(),
      ),
    directory: (
      scope: DirectoryScope,
      viewerId: string | undefined,
      query: string,
      after?: DirectoryPosition,
    ) =>
      boundary(async () => {
        if (scope.kind === "mine" && !viewerId)
          throw new MetadataError({ reason: "unauthenticated" });
        const needle = query.trim();
        const pattern = `%${needle.replace(/[\\%_]/g, "\\$&")}%`;
        // SQLite LIKE folds ASCII only. Keep it as a literal candidate filter,
        // broaden Unicode candidates, then apply Unicode-aware literal matching.
        const unicodeQuery = /[^\u0020-\u007e]/.test(needle);
        const candidates =
          needle.length > 180
            ? sql`0`
            : !needle || unicodeQuery
              ? undefined
              : sql`(
        (${users.username} || '/' || ${repos.name}) LIKE ${pattern} ESCAPE '\\'
        OR ${repos.description} LIKE ${pattern} ESCAPE '\\'
        OR ${repos.description} GLOB '*[^ -~]*')`;
        const matcher =
          needle.length > 180
            ? undefined
            : new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
        const visible =
          scope.kind === "mine"
            ? eq(repos.ownerId, viewerId ?? "")
            : scope.kind === "owner" && viewerId
              ? or(eq(repos.visibility, "public"), eq(repos.ownerId, viewerId))
              : eq(repos.visibility, "public");
        const rows: {
          owner: string;
          name: string;
          description: string;
          visibility: "public" | "private";
          createdAt: string;
        }[] = [];
        let position = after;
        // Installation capacity is 100 and ready names are immutable. Bounded
        // keyset batches also permit Unicode post-filtering without partial pages.
        for (let batch = 0; batch < 4; batch++) {
          const page = await db
            .select(publicFields)
            .from(repos)
            .innerJoin(users, eq(repos.ownerId, users.id))
            .where(
              and(
                eq(repos.status, "ready"),
                visible,
                candidates,
                scope.kind === "owner" ? eq(users.username, scope.owner) : undefined,
                position
                  ? or(
                      gt(users.username, position.owner),
                      and(eq(users.username, position.owner), gt(repos.name, position.name)),
                    )
                  : undefined,
              ),
            )
            .orderBy(asc(users.username), asc(repos.name))
            .limit(51)
            .all();
          for (const row of page) {
            if (
              matcher &&
              (matcher.test(`${row.owner}/${row.name}`) || matcher.test(row.description))
            )
              rows.push(row);
            if (rows.length === 51)
              return {
                repositories: rows.slice(0, 50),
                next: { owner: rows[49].owner, name: rows[49].name },
              };
          }
          if (page.length < 51) return { repositories: rows, next: undefined };
          position = page[page.length - 1];
        }
        throw new MetadataError({ reason: "unavailable" });
      }),
  };
}
export class RepositoryMetadataStore extends Context.Service<
  RepositoryMetadataStore,
  ReturnType<typeof makeRepositoryMetadata>
>()("simplerepos/database/RepositoryMetadataStore") {
  static layer(binding: D1Database) {
    return Layer.succeed(RepositoryMetadataStore, makeRepositoryMetadata(binding));
  }
}
