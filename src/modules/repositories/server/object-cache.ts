/** Isolate-local, bounded storage of validated public immutable objects only.
 * No tokens, authorization, repository summaries, ref names or HTTP responses.
 * A scope is issued only inside the freshly authorized + verified binding boundary.
 */
export type ObjectCacheScope = {
  json(kind: "commit" | "tree", hash: string): unknown | undefined;
  putJson(kind: "commit" | "tree", hash: string, value: unknown): void;
  blob(hash: string, maximum: number): Blob | undefined;
  putBlob(hash: string, maximum: number, value: Blob): void;
};
type Entry = { value: string | Blob; bytes: number; expires: number };
export class PublicObjectCache {
  private readonly entries = new Map<string, Entry>();
  private bytes = 0;
  private stagedBytes = 0;
  constructor(
    private readonly limits = {
      entries: 128,
      bytes: 8 * 1024 * 1024,
      entryBytes: 512 * 1024,
      ttlMs: 300_000,
    },
    private readonly now = Date.now,
  ) {}
  private remove(key: string) {
    const entry = this.entries.get(key);
    if (entry) this.bytes -= entry.bytes;
    this.entries.delete(key);
  }
  private get(key: string): string | Blob | undefined {
    const entry = this.entries.get(key);
    if (!entry) return;
    if (entry.expires <= this.now()) {
      this.remove(key);
      return;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }
  private put(key: string, value: string | Blob) {
    const bytes =
      (typeof value === "string" ? new TextEncoder().encode(value).byteLength : value.size) +
      new TextEncoder().encode(key).byteLength;
    if (bytes > this.limits.entryBytes || bytes > this.limits.bytes || this.limits.entries < 1)
      return;
    this.remove(key);
    for (const [old, entry] of this.entries) if (entry.expires <= this.now()) this.remove(old);
    while (this.entries.size >= this.limits.entries || this.bytes + bytes > this.limits.bytes) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) return;
      this.remove(oldest);
    }
    this.entries.set(key, { value, bytes, expires: this.now() + this.limits.ttlMs });
    this.bytes += bytes;
  }
  /** Identity includes installation, authorized D1 repo/owner and verified provider incarnation. */
  scope(
    identity: readonly string[],
  ): ObjectCacheScope & { pending(): boolean; publish(): void; discard(): void } {
    const prefix = JSON.stringify(["git-objects-v1", ...identity]);
    const key = (kind: string, hash: string) => {
      if (prefix.length > 4096 || !/^[a-f0-9]{40}$/.test(hash))
        throw Error("Invalid immutable cache key");
      return JSON.stringify([prefix, kind, hash]);
    };
    // Stage only bounded public candidates. The coordinator rechecks visibility,
    // initialization and provider incarnation before publishing any of them.
    const staged = new Map<string, string | Blob>();
    let stagedBytes = 0;
    const stage = (key: string, value: string | Blob) => {
      const size =
        (typeof value === "string" ? new TextEncoder().encode(value).byteLength : value.size) +
        new TextEncoder().encode(key).byteLength;
      if (
        size > this.limits.entryBytes ||
        staged.size >= 16 ||
        this.stagedBytes + size > 1024 * 1024
      )
        return;
      if (!staged.has(key)) {
        staged.set(key, value);
        stagedBytes += size;
        this.stagedBytes += size;
      }
    };
    const discard = () => {
      this.stagedBytes -= stagedBytes;
      staged.clear();
      stagedBytes = 0;
    };
    return {
      discard,
      pending: () => staged.size > 0,
      publish: () => {
        try {
          for (const [key, value] of staged) this.put(key, value);
        } catch {
          /* optional cache */
        }
        discard();
      },
      json: (kind, hash) => {
        try {
          const value = staged.get(key(kind, hash)) ?? this.get(key(kind, hash));
          return typeof value === "string" ? JSON.parse(value) : undefined;
        } catch {
          return;
        }
      },
      putJson: (kind, hash, value) => {
        try {
          stage(key(kind, hash), JSON.stringify(value));
        } catch {
          /* cache failure never fails a read */
        }
      },
      blob: (hash, maximum) => {
        try {
          const value =
            staged.get(key(`blob:${maximum}`, hash)) ?? this.get(key(`blob:${maximum}`, hash));
          return value instanceof Blob && value.size <= maximum ? value.slice() : undefined;
        } catch {
          return;
        }
      },
      putBlob: (hash, maximum, value) => {
        try {
          if (value.size > maximum || value.size > this.limits.entryBytes) return;
          const copy = new Blob([value]);
          if (copy.size === value.size) stage(key(`blob:${maximum}`, hash), copy);
        } catch {
          /* optional cache */
        }
      },
    };
  }
}
export const publicObjects = new PublicObjectCache();
