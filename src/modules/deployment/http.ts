/** This boundary runs before Next, including static assets and public guidance. */
export function canonicalRequest(request: Request, canonicalOrigin: string): boolean {
  try {
    const canonical = new URL(canonicalOrigin),
      url = new URL(request.url);
    return (
      canonical.protocol === "https:" &&
      canonical.origin === canonicalOrigin &&
      url.origin === canonical.origin &&
      !url.username &&
      !url.password &&
      (request.headers.get("host") === null ||
        request.headers.get("host")?.toLowerCase() === canonical.host)
    );
  } catch {
    return false;
  }
}
export function protectResponse(response: Response, path: string): Response {
  const headers = new Headers(response.headers);
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "no-referrer");
  if (
    !path.startsWith("/_next/static/") &&
    !["/llms.txt", "/skill.md", "/SKILL.md"].includes(path)
  ) {
    headers.set("cache-control", "private, no-store");
    headers.set("pragma", "no-cache");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
