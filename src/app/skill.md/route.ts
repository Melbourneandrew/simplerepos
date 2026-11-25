import { guidanceResponse } from "@/modules/guidance/http";

export const dynamic = "force-static";

export function GET() {
  return guidanceResponse();
}

export function HEAD() {
  return guidanceResponse(true);
}
