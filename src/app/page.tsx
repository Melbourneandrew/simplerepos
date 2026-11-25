import { Directory } from "@/modules/repositories/components/directory";
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; cursor?: string; scope?: string }>;
}) {
  const q = await searchParams;
  return (
    <Directory
      query={typeof q.q === "string" ? q.q : ""}
      cursor={typeof q.cursor === "string" ? q.cursor : undefined}
      mine={q.scope === "mine"}
    />
  );
}
