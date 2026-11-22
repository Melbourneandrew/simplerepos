export function gitOperation(
  method: string,
  path: string,
  service: string | null,
): "read" | "write" | null {
  if (method === "GET" && path === "info/refs" && service === "git-upload-pack") return "read";
  if (method === "GET" && path === "info/refs" && service === "git-receive-pack") return "write";
  if (method === "POST" && path === "git-upload-pack" && !service) return "read";
  if (method === "POST" && path === "git-receive-pack" && !service) return "write";
  return null;
}
export function parseRefs(bytes: Uint8Array) {
  const refs: { name: string; hash: string }[] = [];
  for (let pos = 0; pos + 4 <= bytes.length; ) {
    const size = parseInt(new TextDecoder().decode(bytes.slice(pos, pos + 4)), 16);
    if (!Number.isFinite(size)) break;
    if (size <= 2) {
      pos += 4;
      continue;
    }
    if (size < 4 || pos + size > bytes.length) break;
    const line = new TextDecoder()
      .decode(bytes.slice(pos + 4, pos + size))
      .split("\0")[0]
      .trim();
    const match = /^([0-9a-f]{40}) refs\/heads\/(.+)$/.exec(line);
    if (match) refs.push({ hash: match[1], name: match[2] });
    pos += size;
  }
  return refs;
}
