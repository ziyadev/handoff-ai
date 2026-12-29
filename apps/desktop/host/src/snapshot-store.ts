/**
 * Copies of files kept so an agent's change can be undone (file-actions.ts):
 * the old content before an edit or overwrite, a deleted file, or a file an
 * Undo took away. One file per copy under `<dataDir>/activity-snapshots/`,
 * plus `index.json` that lists them. Bounded: copies older than
 * `maxAgeMs` go first, then the oldest until the store fits `maxBytes` and
 * `maxEntries`. A file over `maxFileBytes` is never copied (the caller
 * refuses the change or says it can't be undone).
 */
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const DAY_MS = 24 * 60 * 60 * 1000;

/** `<dataDir>/activity-snapshots`. */
export const ACTIVITY_SNAPSHOTS_DIR = "activity-snapshots";

export interface SnapshotLimits {
  /** Oldest copy kept. */
  maxAgeMs: number;
  /** All copies together. */
  maxBytes: number;
  /** Copies kept at most. */
  maxEntries: number;
  /** One file; bigger ones are never copied. */
  maxFileBytes: number;
}

export const DEFAULT_SNAPSHOT_LIMITS: SnapshotLimits = {
  maxAgeMs: 30 * DAY_MS,
  maxBytes: 1024 * 1024 * 1024,
  maxEntries: 5000,
  maxFileBytes: 100 * 1024 * 1024,
};

export interface SnapshotEntry {
  at: number;
  bytes: number;
  id: string;
  /** Where the copy came from (for the log; never trusted on restore). */
  path: string;
}

const SNAPSHOT_ID = /^[a-f0-9-]{36}$/u;

export const isSnapshotId = (id: string): boolean => SNAPSHOT_ID.test(id);

export class SnapshotStore {
  readonly dir: string;
  readonly limits: SnapshotLimits;
  readonly #now: () => number;
  #entries: SnapshotEntry[] | null = null;
  /** Index writes run one after another. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(
    dir: string,
    opts: { limits?: Partial<SnapshotLimits>; now?: () => number } = {}
  ) {
    this.dir = dir;
    this.limits = { ...DEFAULT_SNAPSHOT_LIMITS, ...opts.limits };
    this.#now = opts.now ?? Date.now;
  }

  get #indexPath(): string {
    return join(this.dir, "index.json");
  }

  async #load(): Promise<SnapshotEntry[]> {
    if (this.#entries) {
      return this.#entries;
    }
    try {
      const parsed: unknown = JSON.parse(
        await readFile(this.#indexPath, "utf8")
      );
      this.#entries = Array.isArray(parsed)
        ? parsed.filter(
            (entry): entry is SnapshotEntry =>
              typeof entry === "object" &&
              entry !== null &&
              typeof (entry as SnapshotEntry).id === "string" &&
              isSnapshotId((entry as SnapshotEntry).id) &&
              typeof (entry as SnapshotEntry).bytes === "number" &&
              typeof (entry as SnapshotEntry).at === "number"
          )
        : [];
    } catch {
      this.#entries = [];
    }
    return this.#entries;
  }

  #serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(work, work);
    this.#queue = next.catch(() => undefined);
    return next;
  }

  /** Whether a file this size can be kept. */
  fits(bytes: number): boolean {
    return bytes <= this.limits.maxFileBytes;
  }

  /** Copies `path` into the store; returns the copy's id. */
  save(path: string, bytes: number): Promise<string> {
    return this.#serial(async () => {
      if (!this.fits(bytes)) {
        throw new Error("too big to keep a copy");
      }
      await mkdir(this.dir, { recursive: true });
      const id = randomUUID();
      await copyFile(path, join(this.dir, id));
      const entries = await this.#load();
      entries.push({ id, bytes, at: this.#now(), path });
      await this.#prune(entries, id);
      await writeFile(this.#indexPath, JSON.stringify(entries));
      return id;
    });
  }

  /** The copy's path, or null when it was pruned (or never was). */
  async pathOf(id: string): Promise<string | null> {
    if (!isSnapshotId(id)) {
      return null;
    }
    const entries = await this.#load();
    return entries.some((entry) => entry.id === id) ? join(this.dir, id) : null;
  }

  async list(): Promise<SnapshotEntry[]> {
    return [...(await this.#load())];
  }

  /**
   * Drops copies past the limits, oldest first (`keep`, the copy just
   * made, always stays).
   */
  async #prune(entries: SnapshotEntry[], keep: string): Promise<void> {
    const cutoff = this.#now() - this.limits.maxAgeMs;
    entries.sort((a, b) => a.at - b.at);
    let total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
    const drop: SnapshotEntry[] = [];
    for (const entry of entries) {
      const over =
        entry.at < cutoff ||
        total > this.limits.maxBytes ||
        entries.length - drop.length > this.limits.maxEntries;
      if (!over) {
        break;
      }
      if (entry.id === keep) {
        continue;
      }
      drop.push(entry);
      total -= entry.bytes;
    }
    for (const entry of drop) {
      entries.splice(entries.indexOf(entry), 1);
      // biome-ignore lint/performance/noAwaitInLoops: a few files per save.
      await rm(join(this.dir, entry.id), { force: true });
    }
  }
}
