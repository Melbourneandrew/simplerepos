import { Schema } from "effect";
export const RepoSchema = Schema.Struct({
  owner: Schema.String,
  name: Schema.String,
  description: Schema.String,
  visibility: Schema.Literals(["public", "private"]),
  language: Schema.String,
  updated: Schema.String,
  empty: Schema.optionalKey(Schema.Boolean),
});
export type Repo = typeof RepoSchema.Type;
