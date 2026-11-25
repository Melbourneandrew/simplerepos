"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { browserContext } from "../layout/server";
import { makeAccountCommands } from "./commands";
import type { FormState } from "./forms";

const commands = () =>
  makeAccountCommands(browserContext, async () => (await headers()).get("origin"));
export async function issueCredential(_previous: FormState, data: FormData): Promise<FormState> {
  return commands().issue(data);
}
export async function revokeCredential(data: FormData): Promise<void> {
  const ok = await commands().revoke(data);
  redirect(ok ? "/account?revoked=1" : "/account?error=revoke");
}
export async function createRepository(_previous: FormState, data: FormData): Promise<FormState> {
  const result = await commands().create(data);
  if (result.location) redirect(result.location);
  return result.state;
}
