import type { RawResult } from "./content";

export const repositoryHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};
/** Only consume the authorized, size-checked result from RepositoryReads.raw. */
export function rawResponse(result: RawResult): Response {
  const filename = encodeURIComponent(result.name).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return new Response(result.blob, {
    headers: {
      ...repositoryHeaders,
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${filename}`,
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
