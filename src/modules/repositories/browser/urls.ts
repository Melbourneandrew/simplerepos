import type { RevisionSelection } from "../server/reads";

export type Query = Record<string, string | string[] | undefined>;
export type Section = "code" | "tree" | "blob" | "branches" | "commits" | "commit";
export const segment = (value: string) =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
export const repositoryBase = (owner: string, name: string) =>
  `/${segment(owner)}/${segment(name)}`;
export function one(query: Query, key: string): string | undefined {
  const value = query[key];
  if (Array.isArray(value)) throw new Error("request");
  return value;
}
/** Next params and URLSearchParams are already decoded. Never decode them again. */
export function exactPath(path: readonly string[]): string[] {
  if (path.length > 32 || new TextEncoder().encode(path.join("/")).length > 2048)
    throw new Error("path_limit");
  if (path.some((part) => !part || part === "." || part === ".." || /[/\\\0]/u.test(part)))
    throw new Error("request");
  return [...path];
}
export function queryPath(query: Query): string[] {
  const value = query.path;
  return exactPath(value === undefined ? [] : Array.isArray(value) ? value : [value]);
}
export function parseView(view: string[], query: Query) {
  const section = (view[0] ?? "code") as Section;
  if (!["code", "tree", "blob", "branches", "commits", "commit"].includes(section))
    throw new Error("request");
  if ((section === "code" || section === "branches" || section === "commits") && view.length > 1)
    throw new Error("request");
  if (section === "commit" && (view.length !== 2 || !/^[a-f0-9]{40}$/.test(view[1])))
    throw new Error("request");
  const path =
    section === "tree" || section === "blob" ? exactPath(view.slice(1)) : queryPath(query);
  const rev = one(query, "rev");
  const branch = one(query, "ref");
  if (rev && !/^[a-f0-9]{40}$/.test(rev)) throw new Error("request");
  if (rev && branch) throw new Error("request");
  const selection: RevisionSelection =
    section === "commit"
      ? { kind: "commit", hash: view[1] }
      : rev
        ? { kind: "commit", hash: rev }
        : branch
          ? { kind: "branch", name: branch }
          : { kind: "default" };
  const branchView = one(query, "branchView");
  if (branchView !== undefined && (section !== "branches" || branchView !== "commits"))
    throw new Error("request");
  return { section, path, selection, cursor: one(query, "cursor"), branchView };
}
export function browserUrl(
  base: string,
  section: Section = "code",
  path: readonly string[] = [],
  revision?: string,
  options: { branch?: string; cursor?: string; commit?: string; branchView?: "commits" } = {},
) {
  const query = new URLSearchParams();
  if (revision) query.set("rev", revision);
  else if (options.branch) query.set("ref", options.branch);
  if (section === "branches" && options.branchView) query.set("branchView", options.branchView);
  if (options.cursor) query.set("cursor", options.cursor);
  const routePath = section === "tree" || section === "blob";
  if (!routePath) for (const part of path) query.append("path", part);
  const suffix =
    section === "code"
      ? ""
      : section === "commit"
        ? `/commit/${segment(options.commit ?? revision ?? "")}`
        : `/${section}${routePath && path.length ? `/${path.map(segment).join("/")}` : ""}`;
  return `${base}${suffix}${query.size ? `?${query}` : ""}`;
}
export function rawUrl(base: string, revision: string, path: readonly string[]) {
  const query = new URLSearchParams({ rev: revision });
  for (const part of path) query.append("path", part);
  return `${base}/raw?${query}`;
}
/** Resolve only repository-relative links, with exact segment encoding and a pinned SHA. */
export function markdownUrl(
  url: string,
  base: string,
  revision: string,
  directory: readonly string[],
): string | undefined {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Reject obfuscated URL schemes and control characters.
  if (/[\u0000-\u0020\u007f\\]/u.test(url)) return undefined;
  if (url.startsWith("#")) return url;
  if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url)) return url;
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith("//")) return undefined;
  const fragment = url.indexOf("#");
  const hash = fragment < 0 ? "" : url.slice(fragment);
  const pathname = (fragment < 0 ? url : url.slice(0, fragment)).split("?")[0];
  const parts = pathname.startsWith("/") ? [] : [...directory];
  try {
    for (const encoded of pathname.split("/")) {
      const part = decodeURIComponent(encoded);
      if (!part || part === ".") continue;
      if (part === "..") {
        if (!parts.length) return undefined;
        parts.pop();
      } else {
        exactPath([part]);
        parts.push(part);
      }
    }
    exactPath(parts);
  } catch {
    return undefined;
  }
  return browserUrl(base, "tree", parts, revision) + hash;
}

export function authorTimestamp(seconds: number): string {
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? `${seconds} Unix seconds` : date.toISOString();
}
