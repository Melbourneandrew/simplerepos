import { RepositoryPage } from "@/modules/repositories/components/repository-page";

type Props = Parameters<typeof RepositoryPage>[0];
export async function generateMetadata({ params }: Props) {
  const { username, repo } = await params;
  return { title: `${username}/${repo}` };
}
export default RepositoryPage;
