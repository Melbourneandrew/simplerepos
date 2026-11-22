import { Shell } from "@/modules/layout/shell";
import { RepoList } from "@/modules/repositories/components/repo-list";
import { repositories } from "@/modules/repositories/server/queries";
export default async function Home({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const [{ q = "" }, repos] = await Promise.all([searchParams, repositories()]);
  return (
    <Shell home active="all">
      <RepoList
        repos={repos.filter((r) =>
          `${r.name} ${r.description}`.toLowerCase().includes(q.toLowerCase()),
        )}
        query={q}
      />
    </Shell>
  );
}
