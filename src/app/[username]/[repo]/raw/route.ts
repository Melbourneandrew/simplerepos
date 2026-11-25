import { browserContext } from "@/modules/layout/server";
import { repositoryRaw } from "@/modules/repositories/browser/raw";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export async function GET(
  request: Request,
  { params }: { params: Promise<{ username: string; repo: string }> },
) {
  return repositoryRaw(request, await params, browserContext);
}
