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

export const MAX_ADVERTISEMENT_BYTES = 1024 * 1024;
export const MAX_ADVERTISEMENT_BRANCHES = 1000;

export class MalformedAdvertisementError extends Error {
  readonly _tag = "MalformedAdvertisementError";
  constructor(message: string) {
    super(message);
    this.name = this._tag;
  }
}

export class OversizedAdvertisementError extends Error {
  readonly _tag = "OversizedAdvertisementError";
  constructor(readonly limit: "bytes" | "branches") {
    super(`Git advertisement exceeds the ${limit} limit`);
    this.name = this._tag;
  }
}

export class UnsupportedAdvertisementError extends Error {
  readonly _tag = "UnsupportedAdvertisementError";
  constructor(message: string) {
    super(message);
    this.name = this._tag;
  }
}

export type GitBranchRef = { name: string; hash: string };

function malformed(message: string): never {
  throw new MalformedAdvertisementError(message);
}

// git-check-ref-format rules; no trimming, normalization, or ASCII-only names.
export function validRefName(name: string): boolean {
  return (
    name.includes("/") &&
    // biome-ignore lint/suspicious/noControlCharactersInRegex: Git forbids ASCII controls in ref names.
    !/[\x00-\x20\x7f~^:?*[\\]/.test(name) &&
    !name.includes("..") &&
    !name.includes("@{") &&
    !name.endsWith(".") &&
    name.split("/").every((part) => part !== "" && !part.startsWith(".") && !part.endsWith(".lock"))
  );
}

function validateCapabilities(capabilities: string): void {
  if (!capabilities) malformed("Empty capability list");
  for (const token of capabilities.split(" ")) {
    // Unicode line/paragraph separators are legal in symref targets.
    const match = /^([A-Za-z0-9][A-Za-z0-9_-]*)(?:=(.+))?$/s.exec(token);
    if (!match) malformed("Invalid capability token");
    const [, key, value] = match;
    if (key === "symref") {
      if (!value) malformed("Missing symref capability value");
      const colon = value.indexOf(":");
      const source = value.slice(0, colon);
      const target = value.slice(colon + 1);
      if (
        colon === -1 ||
        (source !== "HEAD" && !validRefName(source)) ||
        !target.startsWith("refs/") ||
        !validRefName(target)
      )
        malformed("Invalid symref capability");
    } else if (value !== undefined && !/^[!-~]+$/.test(value)) {
      malformed("Invalid capability value");
    }
    if (token.startsWith("object-format=") && token !== "object-format=sha1") {
      throw new UnsupportedAdvertisementError("Only SHA-1 advertisements are supported");
    }
  }
}

/**
 * Parse a complete internal upload-pack v0/v1 advertisement (raw pkt-lines or
 * the Smart HTTP service preamble). No client negotiation is accepted here.
 * Returns only refs/heads, with their prefix removed and names unchanged.
 * API change: malformed/incomplete input now throws a typed error instead of
 * returning a partial/empty list. Complete flush-only advertisements and valid
 * capability sentinels represent empty repositories. Missing flushes still fail.
 */
export function parseAdvertisement(bytes: Uint8Array): {
  branches: GitBranchRef[];
  refs: GitBranchRef[];
} {
  if (bytes.byteLength > MAX_ADVERTISEMENT_BYTES) throw new OversizedAdvertisementError("bytes");
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let position = 0;
  function packet(): string | null {
    if (position + 4 > bytes.length) malformed("Missing or truncated packet header");
    let size = 0;
    for (let index = 0; index < 4; index++) {
      const byte = bytes[position + index];
      const digit =
        byte >= 48 && byte <= 57
          ? byte - 48
          : byte >= 65 && byte <= 70
            ? byte - 55
            : byte >= 97 && byte <= 102
              ? byte - 87
              : -1;
      if (digit < 0) malformed("Packet length must contain exactly four hex bytes");
      size = size * 16 + digit;
    }
    position += 4;
    if (size === 0) return null;
    if (size < 5 || size > 65520) malformed("Forbidden control or invalid packet length");
    if (position + size - 4 > bytes.length) malformed("Truncated packet payload");
    const payload = bytes.subarray(position, position + size - 4);
    position += size - 4;
    try {
      return decoder.decode(payload);
    } catch {
      return malformed("Invalid UTF-8 packet payload");
    }
  }

  let line = packet();
  if (line === "# service=git-upload-pack\n") {
    if (packet() !== null) malformed("Missing service preamble flush");
    line = packet();
  }
  if (line === "version 1\n" || line === "version 1") line = packet();
  else if (line?.startsWith("version ")) {
    throw new UnsupportedAdvertisementError("Only Git protocol v0/v1 is supported");
  }

  const branches: GitBranchRef[] = [];
  const refs: GitBranchRef[] = [];
  const seen = new Set<string>();
  let refCount = 0;
  let empty = false;
  while (line !== null) {
    if (empty) malformed("Refs follow the empty-repository sentinel");
    // The protocol permits one trailing LF, not general whitespace trimming.
    const record = line.endsWith("\n") ? line.slice(0, -1) : line;
    const nul = record.indexOf("\0");
    if (nul !== -1) {
      if (refCount !== 0 || record.indexOf("\0", nul + 1) !== -1) {
        malformed("Capabilities are only legal on the first ref");
      }
      validateCapabilities(record.slice(nul + 1));
    }
    const ref = nul === -1 ? record : record.slice(0, nul);
    // Capture all Unicode; validRefName below still rejects ASCII controls.
    const match = /^([0-9a-fA-F]+) (.+)$/s.exec(ref);
    if (!match) malformed("Invalid ref record");
    const [, hash, name] = match;
    if (hash.length === 64) {
      throw new UnsupportedAdvertisementError("Only SHA-1 object IDs are supported");
    }
    if (hash.length !== 40) malformed("Invalid SHA-1 object ID");
    if (name === "capabilities^{}") {
      if (refCount !== 0 || hash !== "0".repeat(40) || nul === -1) {
        malformed("Invalid empty-repository sentinel");
      }
      empty = true;
    } else {
      if (hash === "0".repeat(40)) malformed("Zero object ID outside empty sentinel");
      const peeled = name.startsWith("refs/tags/") && name.endsWith("^{}");
      const baseName = peeled ? name.slice(0, -3) : name;
      if (baseName !== "HEAD" && (!baseName.startsWith("refs/") || !validRefName(baseName))) {
        malformed("Invalid Git ref name");
      }
      if (peeled && !seen.has(baseName)) malformed("Peeled tag without an advertised tag");
      if (seen.has(name)) malformed("Duplicate ref name");
      seen.add(name);
      if (!peeled && name !== "HEAD") refs.push({ name, hash: hash.toLowerCase() });
      if (name.startsWith("refs/heads/")) {
        if (branches.length === MAX_ADVERTISEMENT_BRANCHES) {
          throw new OversizedAdvertisementError("branches");
        }
        branches.push({ name: name.slice("refs/heads/".length), hash });
      }
    }
    refCount++;
    line = packet();
  }
  if (position !== bytes.length) malformed("Trailing data after advertisement flush");
  return { branches, refs };
}

export function parseRefs(bytes: Uint8Array): GitBranchRef[] {
  return parseAdvertisement(bytes).branches;
}
