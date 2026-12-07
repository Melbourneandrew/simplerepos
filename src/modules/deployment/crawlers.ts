/** Early, advisory-UA cost control; not authentication or a spoof-proof bot firewall. */
export const BULK_CRAWLERS = [
  "GPTBot",
  "meta-externalagent",
  "GoogleOther",
  "ClaudeBot",
  "Bytespider",
  "CCBot",
  "Amazonbot",
  "MJ12bot",
] as const;

// Match complete product tokens (with optional /version), not substrings,
// similarly named search/user agents, or a crawler name embedded in a URL.
const bulkProduct = new RegExp(`(?:^|[\\s(;])(?:${BULK_CRAWLERS.join("|")})(?=$|[\\s/;)])`, "i");

export const ROBOTS_TEXT = `${BULK_CRAWLERS.map((name) => `User-agent: ${name}`).join("\n")}
Disallow: /

User-agent: *
Disallow: /*/*/commits
Disallow: /*/*/commit/
Disallow: /*/*/branches
Disallow: /*/*/raw
Disallow: /*/*/tree
Disallow: /*/*/blob
Disallow: /*/*.git
Disallow: /*?rev=
Disallow: /*?*&rev=
Disallow: /*?ref=
Disallow: /*?*&ref=
Disallow: /*?path=
Disallow: /*?*&path=
`;

const headers = {
  "content-type": "text/plain; charset=utf-8",
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

/** Call only after host validation, before compatibility routing, Next or data. */
export function crawlerResponse(request: Request): Response | undefined {
  if (new URL(request.url).pathname === "/robots.txt" && ["GET", "HEAD"].includes(request.method))
    return new Response(request.method === "HEAD" ? null : ROBOTS_TEXT, { headers });
  if (bulkProduct.test(request.headers.get("user-agent") ?? ""))
    return new Response(request.method === "HEAD" ? null : "Bulk crawler access denied.\n", {
      status: 403,
      headers,
    });
}
