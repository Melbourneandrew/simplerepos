import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

const createdAt = () => text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`);
export const LEGACY_ISSUER = "urn:simplerepos:legacy-unverified";
export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    accessSub: text("access_sub").notNull(),
    accessIssuer: text("access_issuer").notNull().default(LEGACY_ISSUER),
    username: text("username").notNull().unique(),
    email: text("email").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("users_identity").on(t.accessIssuer, t.accessSub),
    uniqueIndex("users_username_canonical").on(sql`lower(${t.username})`),
  ],
);
export const repos = sqliteTable(
  "repos",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    visibility: text("visibility", { enum: ["public", "private"] })
      .notNull()
      .default("private"),
    artifactName: text("artifact_name").notNull().unique(),
    requestKey: text("request_key"),
    defaultBranch: text("default_branch"),
    status: text("status", { enum: ["creating", "ready", "failed"] })
      .notNull()
      .default("creating"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("repos_owner_name").on(t.ownerId, t.name),
    uniqueIndex("repos_owner_name_canonical").on(t.ownerId, sql`lower(${t.name})`),
    uniqueIndex("repos_request").on(t.ownerId, t.requestKey),
    index("repos_owner").on(t.ownerId),
    check("repos_visibility", sql`${t.visibility} in ('public','private')`),
    check("repos_status", sql`${t.status} in ('creating','ready','failed')`),
  ],
);
export const sessions = sqliteTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id").references(() => users.id),
    revokedAt: integer("revoked_at"),
    accessSub: text("access_sub").notNull(),
    email: text("email").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [index("sessions_expiry").on(t.expiresAt)],
);
export const tokens = sqliteTable(
  "tokens",
  {
    requestKey: text("request_key"),
    revokedAt: integer("revoked_at"),
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: integer("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("tokens_request").on(t.userId, t.requestKey)],
);

export const onboardingProofs = sqliteTable(
  "onboarding_proofs",
  {
    tokenHash: text("token_hash").primaryKey(),
    accessIssuer: text("access_issuer").notNull(),
    accessSub: text("access_sub").notNull(),
    email: text("email").notNull(),
    expiresAt: integer("expires_at").notNull(),
    consumedUserId: text("consumed_user_id").references(() => users.id),
  },
  (t) => [index("onboarding_expiry").on(t.expiresAt)],
);

export const quotaWindows = sqliteTable(
  "quota_windows",
  {
    kind: text("kind", { enum: ["account", "repository", "credential"] }).notNull(),
    scope: text("scope").notNull(),
    hour: integer("hour").notNull(),
    used: integer("used").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.kind, t.scope, t.hour] }),
    check("quota_positive", sql`${t.used} > 0`),
  ],
);

export const repositoryInitializations = sqliteTable(
  "repository_initializations",
  {
    repoId: text("repo_id")
      .primaryKey()
      .references(() => repos.id),
    operationId: text("operation_id").notNull().unique(),
    candidates: text("candidates").notNull(),
    evidence: text("evidence"),
    status: text("status", { enum: ["pending", "uncertain", "complete"] }).notNull(),
    startedAt: integer("started_at").notNull(),
  },
  (t) => [check("initialization_status", sql`${t.status} in ('pending','uncertain','complete')`)],
);

// Retain terminal request identity after confirmed-absent capacity release.
export const releasedRepositoryRequests = sqliteTable(
  "released_repository_requests",
  {
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id),
    requestKey: text("request_key").notNull(),
    repositoryId: text("repository_id").notNull(),
    artifactName: text("artifact_name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.ownerId, t.requestKey] })],
);

export const loginIntents = sqliteTable(
  "login_intents",
  {
    tokenHash: text("token_hash").primaryKey(),
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [index("login_intents_expiry").on(t.expiresAt)],
);
