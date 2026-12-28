/**
 * Files Handoff's own agents just moved, renamed or wrote in a watched
 * folder (routine-files.ts records them). The folder watcher skips them, so
 * a routine that files a PDF inside the folder it watches doesn't start
 * itself again (and an Undo doesn't either). Entries expire: a person who
 * later drops a new file at the same path is seen again.
 */
import { resolve } from "node:path";

/** How long an agent's write keeps the watcher away from that path. */
export const AGENT_WRITE_TTL_MS = 10 * 60_000;
/** Paths remembered at once (oldest dropped first). */
const MAX_ENTRIES = 5000;

const CASE_INSENSITIVE =
  process.platform === "win32" || process.platform === "darwin";

/** The key a path is remembered by (case-folded where the disk ignores case). */
export const pathKey = (path: string): string => {
  const absolute = resolve(path);
  return CASE_INSENSITIVE ? absolute.toLowerCase() : absolute;
};

export class AgentWrites {
  readonly #paths = new Map<string, number>();
  readonly #identities = new Map<string, number>();
  readonly #now: () => number;
  readonly #ttl: number;

  constructor(opts: { now?: () => number; ttlMs?: number } = {}) {
    this.#now = opts.now ?? Date.now;
    this.#ttl = opts.ttlMs ?? AGENT_WRITE_TTL_MS;
  }

  /** Remembers paths an agent wrote or moved files away from. */
  add(paths: readonly string[], identity?: string | null): void {
    const until = this.#now() + this.#ttl;
    for (const path of paths) {
      this.#paths.delete(pathKey(path));
      this.#paths.set(pathKey(path), until);
    }
    if (identity) {
      this.#identities.delete(identity);
      this.#identities.set(identity, until);
    }
    this.#trim();
  }

  /** An agent touched this path (or this exact file version) lately. */
  has(path: string, identity?: string | null): boolean {
    return (
      this.#fresh(this.#paths, pathKey(path)) ||
      (identity ? this.#fresh(this.#identities, identity) : false)
    );
  }

  #fresh(map: Map<string, number>, key: string): boolean {
    const until = map.get(key);
    if (until === undefined) {
      return false;
    }
    if (until < this.#now()) {
      map.delete(key);
      return false;
    }
    return true;
  }

  #trim(): void {
    for (const map of [this.#paths, this.#identities]) {
      while (map.size > MAX_ENTRIES) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) {
          break;
        }
        map.delete(oldest);
      }
    }
  }
}

/** The host's one registry (routine-files.ts writes, routine-watch.ts reads). */
export const agentWrites = new AgentWrites();
