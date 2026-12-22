"use server";
import { Effect } from "effect";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { browserContext } from "@/modules/layout/server";
import { repositoryBase } from "../browser/urls";
import { normalizeRepositoryName } from "../domain/input";
import type { Target } from "./settings";

export async function changeRepository(
  target: Target,
  intent: "toggle" | "remove",
  data: FormData,
) {
  const context = await browserContext();
  const { viewer } = context;
  if (
    !viewer ||
    !target ||
    typeof target.id !== "string" ||
    typeof target.name !== "string" ||
    !(data instanceof FormData) ||
    (await Effect.runPromise(
      normalizeRepositoryName(target.name).pipe(Effect.orElseSucceed(() => null)),
    )) !== target.name ||
    (await headers()).get("origin") !== context.canonicalOrigin ||
    !["toggle", "remove"].includes(intent) ||
    !["private", "public"].includes(target.visibility)
  )
    notFound();
  const url = `${repositoryBase(viewer.username, target.name)}/settings`;
  if (intent === "toggle" && target.visibility === "private" && data.get("publish") !== "yes")
    redirect(`${url}?error=publish`);
  if (intent === "remove" && data.get("confirm") !== `${viewer.username}/${target.name}`)
    redirect(`${url}?error=name`);
  const ok = await Effect.runPromise(
    context.settings[intent](viewer.id, target).pipe(Effect.isSuccess),
  );
  revalidatePath("/", "layout");
  if (!ok) redirect(`${url}?error=retry`);
  redirect(intent === "remove" ? "/?scope=mine" : url);
}
