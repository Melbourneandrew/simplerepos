"use server";
import { Effect } from "effect";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { prepareRepository, validateRepositoryName } from "../domain/create-repository";
import { repositories, viewer } from "./queries";
export async function createPreviewRepository(data: FormData) {
  const [owner, repos] = await Promise.all([viewer(), repositories()]);
  const result = await Effect.runPromise(
    prepareRepository(
      {
        name: String(data.get("name") || "")
          .trim()
          .toLowerCase(),
        description: String(data.get("description") || "").trim(),
        visibility: data.get("visibility") || "private",
      },
      owner,
      repos,
    ).pipe(
      Effect.match({
        onFailure: (error) => ({ ok: false as const, reason: error.reason }),
        onSuccess: (repo) => ({ ok: true as const, repo }),
      }),
    ),
  );
  if (!result.ok) redirect(`/new?error=${result.reason}`);
  const created = [...repos.filter((r) => r.empty), result.repo];
  const value = JSON.stringify(created);
  if (new TextEncoder().encode(encodeURIComponent(value)).length > 3500)
    redirect("/new?error=limit");
  (await cookies()).set("preview_repos", value, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 86400,
  });
  redirect(`/${owner}/${result.repo.name}`);
}
export async function createPreviewAccount(data: FormData) {
  const result = await Effect.runPromise(
    validateRepositoryName(
      String(data.get("username") || "")
        .trim()
        .toLowerCase(),
    ).pipe(
      Effect.match({
        onFailure: () => ({ ok: false as const }),
        onSuccess: (username) => ({ ok: true as const, username }),
      }),
    ),
  );
  if (!result.ok) redirect("/signup?error=name");
  (await cookies()).set("preview_username", result.username, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 86400,
  });
  redirect("/new");
}
