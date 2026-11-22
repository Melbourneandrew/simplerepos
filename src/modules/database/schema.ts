import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const createdAt = () => text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`);
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  accessSub: text("access_sub").notNull().unique(),
  username: text("username").notNull().unique(),
  email: text("email").notNull(),
  createdAt: createdAt(),
});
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
    status: text("status", { enum: ["creating", "ready", "failed"] })
      .notNull()
      .default("creating"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("repos_owner_name").on(t.ownerId, t.name),
    index("repos_owner").on(t.ownerId),
    check("repos_visibility", sql`${t.visibility} in ('public','private')`),
    check("repos_status", sql`${t.status} in ('creating','ready','failed')`),
  ],
);
export const sessions = sqliteTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    accessSub: text("access_sub").notNull(),
    email: text("email").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [index("sessions_expiry").on(t.expiresAt)],
);
export const tokens = sqliteTable("tokens", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: integer("expires_at").notNull(),
  createdAt: createdAt(),
});
