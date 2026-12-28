/**
 * Watches one folder for a folder routine (routine-watch.ts runs one per
 * routine). Works the same on Windows, macOS and Linux, local or network
 * disks: the folder is scanned on a timer and compared with what was there
 * before; `fs.watch` (recursive where the platform supports it) only makes
 * the next scan come sooner. A file counts once it stops changing for the
 * settle period (a download still being written, a copy in progress), and
 * temp / partial / hidden files never count (folder-rules.ts).
 *
 * What it saw is saved per routine (`<dataDir>/routines/watch-<id>.json`),
 * so after a restart files that arrived while Handoff was closed are
 * handled when the routine says so (`catchUp`), and never twice.
 *
 * Loops: files an agent moved or wrote are skipped (agent-writes.ts), and
 * so is a file that already started a run and was then moved or renamed
 * inside the folder (same inode, size and modified time).
 */
import type { Dirent, FSWatcher, Stats } from "node:fs";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  watch,
  writeFileSync,
} from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { AgentWrites } from "./agent-writes.ts";
import type { FileStamp, FileTypes, FolderChange } from "./folder-rules.ts";
import {
  baseName,
  eventKeyOf,
  fileMatcher,
  fileTypeName,
  identityOf,
  isIgnoredFile,
} from "./folder-rules.ts";

export interface FolderWatchConfig {
  catchUp: boolean;
  changes: FolderChange[];
  fileTypes: FileTypes;
  glob?: string;
  path: string;
  settleSeconds: number;
  subfolders: boolean;
}

export interface FolderEvent {
  change: FolderChange;
  /** The same change of the same file version has the same key. */
  eventKey: string;
  file: {
    change: FolderChange;
    folder: string;
    modifiedAt?: number;
    name: string;
    path: string;
    size?: number;
    type: string;
  };
  summary: string;
}

export type WatchState =
  | { state: "watching" }
  | { message: string; state: "error" };

export interface FolderWatcherOptions {
  agentWrites: AgentWrites;
  config: FolderWatchConfig;
  log?: (message: string) => void;
  now?: () => number;
  onEvent: (event: FolderEvent) => void;
  onState?: (state: WatchState) => void;
  /** Scan interval (ms); fs.watch makes scans come sooner. */
  pollMs?: number;
  /** Where the watcher's memory of the folder is saved; none in tests. */
  stateFile?: string;
}

/** Files scanned per folder (a runaway folder can't stall the host). */
export const MAX_FILES = 20_000;
/** Identities of handled files remembered (moved-file loop guard). */
const MAX_IDENTITIES = 5000;
const DEFAULT_POLL_MS = 2000;
/** After an fs.watch ping, scan this soon (several pings coalesce). */
const PING_DELAY_MS = 150;
const SAVE_DELAY_MS = 500;
const STATE_VERSION = 1;

interface Pending {
  since: number;
  stamp: FileStamp;
}

interface SavedState {
  identities: string[];
  known: Record<string, FileStamp>;
  path: string;
  version: number;
}

const stampOf = (stats: Stats): FileStamp => ({
  size: stats.size,
  mtimeMs: stats.mtimeMs,
  ino: Number(stats.ino),
  dev: Number(stats.dev),
});

const sameVersion = (a: FileStamp, b: FileStamp): boolean =>
  a.size === b.size && Math.round(a.mtimeMs) === Math.round(b.mtimeMs);

const CHANGE_WORDS: Record<FolderChange, string> = {
  added: "was added to",
  changed: "changed in",
  deleted: "was removed from",
};

/** Whether the platform's fs.watch can watch a whole tree. */
const RECURSIVE_WATCH =
  process.platform === "win32" ||
  process.platform === "darwin" ||
  process.platform === "linux";

export class FolderWatcher {
  readonly #opts: FolderWatcherOptions;
  readonly #config: FolderWatchConfig;
  readonly #matches: (name: string) => boolean;
  readonly #now: () => number;
  #known = new Map<string, FileStamp>();
  readonly #pending = new Map<string, Pending>();
  readonly #identities: string[] = [];
  readonly #identitySet = new Set<string>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #saveTimer: ReturnType<typeof setTimeout> | undefined;
  #fsWatcher: FSWatcher | undefined;
  #scanning: Promise<void> | undefined;
  #rescan = false;
  #stopped = false;
  #started = false;
  #lastState = "";

  constructor(opts: FolderWatcherOptions) {
    this.#opts = opts;
    this.#config = opts.config;
    this.#matches = fileMatcher(opts.config);
    this.#now = opts.now ?? Date.now;
  }

  /** Loads what it saw before, takes a first look, and starts watching. */
  async start(): Promise<void> {
    const saved = this.#load();
    const listing = await this.#list();
    if (listing && !(saved && this.#config.catchUp)) {
      // First time, or files from while it was off are not wanted: what's
      // there now is the starting point.
      this.#known = listing;
      this.#save();
    } else if (saved) {
      this.#known = new Map(Object.entries(saved.known));
    }
    this.#started = true;
    if (listing && saved && this.#config.catchUp) {
      await this.scan();
    }
    this.#watchFs();
    this.#schedule(this.#opts.pollMs ?? DEFAULT_POLL_MS);
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#fsWatcher?.close();
    if (this.#saveTimer) {
      clearTimeout(this.#saveTimer);
      this.#writeState();
    }
  }

  /** Scans now (tests, and after an fs.watch ping); waits for one in flight. */
  async scan(): Promise<void> {
    if (this.#scanning) {
      this.#rescan = true;
      await this.#scanning;
      return;
    }
    this.#scanning = this.#scanOnce().finally(() => {
      this.#scanning = undefined;
    });
    await this.#scanning;
    // biome-ignore lint/suspicious/noUnnecessaryConditions: set by a scan() call made while this one awaited.
    if (this.#rescan && !this.#stopped) {
      this.#rescan = false;
      await this.scan();
    }
  }

  #schedule(ms: number): void {
    // biome-ignore lint/suspicious/noUnnecessaryConditions: stop() sets it between timer ticks.
    if (this.#stopped) {
      return;
    }
    clearTimeout(this.#timer);
    this.#timer = setTimeout(async () => {
      try {
        await this.scan();
      } catch (error) {
        this.#opts.log?.(`scan failed: ${String(error)}`);
      }
      this.#schedule(this.#opts.pollMs ?? DEFAULT_POLL_MS);
    }, ms);
  }

  #watchFs(): void {
    try {
      this.#fsWatcher = watch(
        this.#config.path,
        { recursive: this.#config.subfolders && RECURSIVE_WATCH },
        () => this.#schedule(PING_DELAY_MS)
      );
      this.#fsWatcher.on("error", () => {
        // Polling carries on (network disks, a removed folder).
        this.#fsWatcher?.close();
        this.#fsWatcher = undefined;
      });
    } catch {
      // No fs.watch here: polling alone.
    }
  }

  #setState(state: WatchState): void {
    const key = JSON.stringify(state);
    if (key !== this.#lastState) {
      this.#lastState = key;
      this.#opts.onState?.(state);
    }
  }

  /** Every file in the folder (and its subfolders, if wanted), or null if it's gone. */
  async #list(): Promise<Map<string, FileStamp> | null> {
    const root = this.#config.path;
    try {
      const top = await stat(root);
      if (!top.isDirectory()) {
        this.#setState({
          state: "error",
          message: "That path isn't a folder any more.",
        });
        return null;
      }
    } catch {
      this.#setState({
        state: "error",
        message:
          "The folder isn't there any more (moved, renamed or on a disk that's not connected).",
      });
      return null;
    }
    const files = new Map<string, FileStamp>();
    await this.#walk(root, files);
    this.#setState({ state: "watching" });
    return files;
  }

  /** Adds the folder's matching files to `files` (subfolders when wanted). */
  async #walk(dir: string, files: Map<string, FileStamp>): Promise<void> {
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.size >= MAX_FILES) {
        return;
      }
      const full = join(dir, entry.name);
      const rel = relative(this.#config.path, full);
      if (isIgnoredFile(rel)) {
        continue;
      }
      if (entry.isDirectory() && this.#config.subfolders) {
        // biome-ignore lint/performance/noAwaitInLoops: one folder at a time keeps the disk calm.
        await this.#walk(full, files);
      } else if (entry.isFile() && this.#matches(entry.name)) {
        try {
          files.set(rel, stampOf(await stat(full)));
        } catch {
          // Gone between readdir and stat: the next scan sees it right.
        }
      }
    }
  }

  /**
   * One file seen in a scan: true when it settled just now (and was
   * committed); waits while it is new or still changing.
   */
  #settle(rel: string, stamp: FileStamp, now: number): boolean {
    const known = this.#known.get(rel);
    if (known && sameVersion(known, stamp)) {
      this.#pending.delete(rel);
      return false;
    }
    const settleMs = Math.max(0, this.#config.settleSeconds) * 1000;
    const pending = this.#pending.get(rel);
    if (!(pending && sameVersion(pending.stamp, stamp))) {
      // New, or still being written: wait until it stops changing.
      this.#pending.set(rel, { since: now, stamp });
      if (settleMs > 0) {
        return false;
      }
    }
    const since = this.#pending.get(rel)?.since ?? now;
    if (now - since < settleMs) {
      return false;
    }
    this.#pending.delete(rel);
    this.#known.set(rel, stamp);
    this.#emit(known ? "changed" : "added", rel, stamp);
    return true;
  }

  async #scanOnce(): Promise<void> {
    // biome-ignore lint/suspicious/noUnnecessaryConditions: start() and stop() set them between scans.
    if (!this.#started || this.#stopped) {
      return;
    }
    const listing = await this.#list();
    if (!listing) {
      return;
    }
    const now = this.#now();
    let changed = false;
    for (const [rel, stamp] of listing) {
      changed = this.#settle(rel, stamp, now) || changed;
    }
    for (const [rel, stamp] of this.#known) {
      if (!listing.has(rel)) {
        this.#known.delete(rel);
        this.#pending.delete(rel);
        changed = true;
        this.#emit("deleted", rel, stamp);
      }
    }
    for (const rel of this.#pending.keys()) {
      if (!listing.has(rel)) {
        this.#pending.delete(rel);
      }
    }
    if (changed) {
      this.#save();
    }
  }

  #rememberIdentity(identity: string | null): void {
    if (!identity || this.#identitySet.has(identity)) {
      return;
    }
    this.#identities.push(identity);
    this.#identitySet.add(identity);
    while (this.#identities.length > MAX_IDENTITIES) {
      const dropped = this.#identities.shift();
      if (dropped) {
        this.#identitySet.delete(dropped);
      }
    }
  }

  #emit(change: FolderChange, rel: string, stamp: FileStamp): void {
    const path = join(this.#config.path, rel);
    const identity = identityOf(stamp);
    const byAgent = this.#opts.agentWrites.has(path, identity);
    // A file that already started a run, moved or renamed inside the folder.
    const handled =
      change !== "deleted" &&
      identity !== null &&
      this.#identitySet.has(identity);
    if (change !== "deleted") {
      this.#rememberIdentity(identity);
    }
    if (byAgent || handled || !this.#config.changes.includes(change)) {
      return;
    }
    const name = baseName(rel);
    const folder = baseName(this.#config.path);
    const where = rel.includes(sep) ? rel.slice(0, rel.lastIndexOf(sep)) : "";
    this.#opts.onEvent({
      change,
      eventKey: eventKeyOf(change, rel, stamp),
      summary: `${name} ${CHANGE_WORDS[change]} ${where ? `${folder}${sep}${where}` : folder}`,
      file: {
        change,
        folder: this.#config.path,
        name,
        path,
        type: fileTypeName(name),
        ...(change === "deleted"
          ? {}
          : { size: stamp.size, modifiedAt: Math.round(stamp.mtimeMs) }),
      },
    });
  }

  #load(): SavedState | null {
    const file = this.#opts.stateFile;
    if (!(file && existsSync(file))) {
      return null;
    }
    try {
      const saved = JSON.parse(readFileSync(file, "utf8")) as SavedState;
      if (saved.version !== STATE_VERSION || saved.path !== this.#config.path) {
        return null;
      }
      for (const identity of saved.identities) {
        this.#rememberIdentity(identity);
      }
      return saved;
    } catch {
      return null;
    }
  }

  #save(): void {
    if (!this.#opts.stateFile || this.#saveTimer) {
      return;
    }
    this.#saveTimer = setTimeout(() => {
      this.#saveTimer = undefined;
      this.#writeState();
    }, SAVE_DELAY_MS);
  }

  #writeState(): void {
    const file = this.#opts.stateFile;
    if (!file) {
      return;
    }
    const state: SavedState = {
      version: STATE_VERSION,
      path: this.#config.path,
      known: Object.fromEntries(this.#known),
      identities: this.#identities,
    };
    try {
      mkdirSync(join(file, ".."), { recursive: true });
      // Write then rename: a crash mid-write never leaves half a file.
      writeFileSync(`${file}.tmp`, JSON.stringify(state));
      renameSync(`${file}.tmp`, file);
    } catch (error) {
      this.#opts.log?.(`saving watch state failed: ${String(error)}`);
    }
  }
}
