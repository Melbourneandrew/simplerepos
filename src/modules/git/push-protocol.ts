import { Schema } from "effect";
import { validRefName } from "./protocol";
export const MAX_PUSH_COMMAND_BYTES = 1024 * 1024;
export const MAX_PUSH_REPORT_BYTES = 1024 * 1024;
export const ZERO_OID = "0".repeat(40);
export class PushProtocolError extends Schema.TaggedError<PushProtocolError>()(
  "PushProtocolError",
  { reason: Schema.Literals(["malformed", "oversized", "unsupported"]) },
) {}
const fail = (reason: PushProtocolError["reason"]): never => {
  throw new PushProtocolError({ reason });
};
export type RefUpdate = { ref: string; oldOid: string; newOid: string };
export type PushCommands = {
  updates: RefUpdate[];
  capabilities: string[];
  prefixLength: number;
  report: "v1" | "v2" | null;
  sideband: boolean;
};
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const text = (bytes: Uint8Array) => {
  try {
    return decoder.decode(bytes);
  } catch {
    return fail("malformed");
  }
};
const oid = (value: string) => /^[a-fA-F0-9]{40}(?![\s\S])/.test(value);
function packet(
  bytes: Uint8Array,
  offset: number,
): { data: Uint8Array | null; next: number } | undefined {
  if (bytes.length - offset < 4) return undefined;
  const header = text(bytes.subarray(offset, offset + 4));
  if (!/^[a-fA-F0-9]{4}(?![\s\S])/.test(header)) return fail("malformed");
  const size = Number.parseInt(header, 16);
  if (size === 0) return { data: null, next: offset + 4 };
  if (size < 4 || size > 65520) return fail("malformed");
  if (offset + size > bytes.length) return undefined;
  return { data: bytes.subarray(offset + 4, offset + size), next: offset + size };
}
const line = (data: Uint8Array) => {
  const value = text(data);
  return value.endsWith("\n") ? value.slice(0, -1) : value;
};
/** Parse only through the command flush; incomplete input returns undefined.
 * PACK/push-options remain opaque and are forwarded unchanged by the transport.
 * Caller retains at most the command budget plus its current stream chunk. */
export function parsePushCommands(bytes: Uint8Array): PushCommands | undefined {
  let offset = 0;
  const updates: RefUpdate[] = [];
  let capabilities: string[] = [];
  const refs = new Set<string>();
  while (true) {
    if (offset + 4 > MAX_PUSH_COMMAND_BYTES) return fail("oversized");
    const record = packet(bytes, offset);
    if (!record) {
      if (bytes.length >= MAX_PUSH_COMMAND_BYTES) return fail("oversized");
      return undefined;
    }
    if (record.next > MAX_PUSH_COMMAND_BYTES) return fail("oversized");
    offset = record.next;
    if (record.data === null) {
      if (updates.length === 0) return fail("malformed");
      if (
        capabilities.some((cap) => cap.startsWith("object-format=") && cap !== "object-format=sha1")
      )
        return fail("unsupported");
      return {
        updates,
        capabilities,
        prefixLength: offset,
        report: capabilities.includes("report-status-v2")
          ? "v2"
          : capabilities.includes("report-status")
            ? "v1"
            : null,
        sideband: capabilities.includes("side-band-64k"),
      };
    }
    let value = line(record.data);
    if (updates.length === 0 && /^shallow [a-fA-F0-9]{40}(?![\s\S])/.test(value)) continue;
    if (value.startsWith("push-cert")) return fail("unsupported");
    const nul = value.indexOf("\0");
    if (nul >= 0) {
      if (updates.length > 0) return fail("malformed");
      // Native send-pack prefixes its capability buffer with one SP after NUL.
      // Accept that separator, not arbitrary whitespace or empty interior tokens.
      const rawCaps = value.slice(nul + 1);
      const caps = rawCaps.startsWith(" ") ? rawCaps.slice(1) : rawCaps;
      // Each capability is a printable ASCII token; ref names stay UTF-8.
      capabilities = rawCaps === "" ? [] : caps.split(" ");
      if (capabilities.some((cap) => !cap || !/^[\x21-\x7e]+(?![\s\S])/.test(cap)))
        return fail("malformed");
      if (new Set(capabilities).size !== capabilities.length) return fail("malformed");
      value = value.slice(0, nul);
    }
    const match = /^([a-fA-F0-9]{40}) ([a-fA-F0-9]{40}) (.+)$/s.exec(value);
    if (!match || !validRefName(match[3]) || refs.has(match[3])) return fail("malformed");
    const update = {
      oldOid: match[1].toLowerCase(),
      newOid: match[2].toLowerCase(),
      ref: match[3],
    };
    if (update.oldOid === ZERO_OID && update.newOid === ZERO_OID) return fail("malformed");
    refs.add(update.ref);
    updates.push(update);
  }
}
function completePackets(bytes: Uint8Array): Uint8Array[] {
  const records: Uint8Array[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const record = packet(bytes, offset);
    if (!record) return fail("malformed");
    offset = record.next;
    if (record.data === null) {
      if (offset !== bytes.length) return fail("malformed");
      return records;
    }
    records.push(record.data);
  }
  return fail("malformed");
}
export type RefResult = RefUpdate & { command: string; ok: boolean };
/** A complete report proves outcomes. Truncation/fatal sideband remains uncertain,
 * never an invented rejection or rollback. In receive-pack, channel ONE carries
 * the nested report; channel two is progress and channel three is fatal error. */
export function parsePushReport(
  bytes: Uint8Array,
  commands: PushCommands,
): { unpacked: boolean; results: RefResult[] } {
  if (bytes.length > MAX_PUSH_REPORT_BYTES) return fail("oversized");
  if (!commands.report) return fail("unsupported");
  let report = bytes;
  if (commands.sideband) {
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (const record of completePackets(bytes)) {
      if (record.length === 0 || ![1, 2, 3].includes(record[0]) || record[0] === 3)
        return fail("malformed");
      if (record[0] === 1) {
        const data = record.subarray(1);
        chunks.push(data);
        length += data.length;
      }
    }
    report = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      report.set(chunk, offset);
      offset += chunk.length;
    }
  }
  const lines = completePackets(report).map(line);
  const unpack = lines.shift();
  if (!unpack?.startsWith("unpack ") || unpack.length === 7 || /[\r\n\0]/.test(unpack))
    return fail("malformed");
  const unpacked = unpack === "unpack ok";
  const requested = new Map(commands.updates.map((update) => [update.ref, update]));
  const results: RefResult[] = [];
  let current: RefResult | undefined;
  let options = new Set<string>();
  for (const value of lines) {
    if (value.startsWith("option ")) {
      if (commands.report !== "v2" || !current?.ok) return fail("malformed");
      const match = /^option (refname|old-oid|new-oid|forced-update)(?: (.+))?$/s.exec(value);
      if (!match || options.has(match[1])) return fail("unsupported");
      options.add(match[1]);
      if (match[1] === "refname") {
        if (!match[2] || !validRefName(match[2])) return fail("malformed");
        current.ref = match[2];
      } else if (match[1] === "forced-update") {
        if (match[2] !== undefined) return fail("malformed");
      } else {
        if (!match[2] || !oid(match[2])) return fail("malformed");
        if (match[1] === "old-oid") current.oldOid = match[2].toLowerCase();
        else current.newOid = match[2].toLowerCase();
      }
      continue;
    }
    const ok = /^ok (.+)$/s.exec(value);
    const ng = /^ng ([^ ]+) (.+)$/s.exec(value);
    const ref = ok?.[1] ?? ng?.[1];
    if (!ref || !validRefName(ref) || !requested.has(ref) || /[\r\n\0]/.test(value))
      return fail("malformed");
    const update = requested.get(ref);
    if (!update) return fail("malformed");
    current = { ...update, command: ref, ok: !!ok };
    options = new Set();
    results.push(current);
  }
  const seen = new Set<string>();
  const outcomes = new Map<string, { ok: boolean }>();
  for (const result of results) {
    if (seen.has(result.ref) || (!unpacked && result.ok)) return fail("malformed");
    seen.add(result.ref);
    const previous = outcomes.get(result.command);
    if (previous && (commands.report !== "v2" || !result.ok || !previous.ok))
      return fail("malformed");
    outcomes.set(result.command, { ok: result.ok });
  }
  if (outcomes.size !== requested.size) return fail("malformed");
  return { unpacked, results };
}

/** Linear, fixed-allocation prefix collection, including one-byte stream chunks.
 * The transport counts ALL request bytes separately against the push-body limit. */
export class PushCommandReader {
  private readonly buffer = new Uint8Array(MAX_PUSH_COMMAND_BYTES);
  private written = 0;
  private scanned = 0;
  private complete = false;
  append(
    chunk: Uint8Array,
  ): { commands: PushCommands; prefix: Uint8Array; remainder: Uint8Array } | undefined {
    if (this.complete) return fail("malformed");
    const previous = this.written;
    const count = Math.min(chunk.length, this.buffer.length - previous);
    this.buffer.set(chunk.subarray(0, count), previous);
    this.written += count;
    const available = this.buffer.subarray(0, this.written);
    while (this.scanned < this.written) {
      const record = packet(available, this.scanned);
      if (!record) break;
      this.scanned = record.next;
      if (record.data === null) {
        const prefix = this.buffer.subarray(0, this.scanned);
        const commands = parsePushCommands(prefix);
        if (!commands) return fail("malformed");
        this.complete = true;
        return { commands, prefix, remainder: chunk.subarray(this.scanned - previous) };
      }
    }
    if (this.written === this.buffer.length) return fail("oversized");
    return undefined;
  }
  finish(): void {
    if (!this.complete) fail("malformed");
  }
}
