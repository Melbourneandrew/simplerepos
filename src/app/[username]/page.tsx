import { Directory } from "@/modules/repositories/components/directory";
export default async function Profile({
  params,
  searchParams,
}: {
  params: Promise<{ username: string }>;
  searchParams: Promise<{ q?: string; cursor?: string }>;
}) {
  const { username } = await params;
  const q = await searchParams;
  return (
    <Directory
      owner={username}
      query={typeof q.q === "string" ? q.q : ""}
      cursor={typeof q.cursor === "string" ? q.cursor : undefined}
    />
  );
}
