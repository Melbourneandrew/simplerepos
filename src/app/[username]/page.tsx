import { notFound } from "next/navigation";
import { Shell } from "@/modules/layout/shell";
import { RepoList } from "@/modules/repositories/components/repo-list";
import { repositories, viewer } from "@/modules/repositories/server/queries";
export default async function Profile({
  params,
  searchParams,
}: {
  params: Promise<{ username: string }>;
  searchParams: Promise<{ q?: string }>;
}) {
  const { username } = await params;
  const { q = "" } = await searchParams;
  const repos = (await repositories()).filter((r) => r.owner === username);
  if (!repos.length && username !== (await viewer())) notFound();
  return (
    <Shell active={username === (await viewer()) ? "yours" : undefined}>
      <RepoList repos={repos.filter((r) => r.name.includes(q))} username={username} query={q} />
    </Shell>
  );
}
