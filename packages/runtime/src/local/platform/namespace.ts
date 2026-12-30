/**
 * Durable Object namespaces on the user's computer. `getByName` returns the
 * one live instance per name (created on first use), so a "stub" call is a
 * direct method call. Each object gets its SQLite storage, alarms (persisted,
 * rescheduled on restart, retried with backoff when `alarm()` throws, as on
 * Cloudflare), `waitUntil`, and optionally a host container.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { HostContainerOptions } from "./host-container.ts";
import { HostContainer } from "./host-container.ts";
import type { AlarmCapable } from "./local-object.ts";
import { LocalObject } from "./local-object.ts";
import { LocalStorage } from "./storage.ts";

const NAME_HASH_LENGTH = 8;
const UNSAFE_NAME = /[^A-Za-z0-9._-]+/gu;

export type DurableObjectClass<T> = new (
  ctx: DurableObjectState,
  env: never
) => T;

export interface NamespaceOptions {
  /** Container settings, or undefined for objects without a container. */
  container?: Omit<HostContainerOptions, "root"> & { sandboxesDir: string };
  dataDir: string;
  log: (message: string) => void;
}

const fileName = (name: string): string => {
  const hash = createHash("sha256")
    .update(name)
    .digest("hex")
    .slice(0, NAME_HASH_LENGTH);
  const readable = name.replace(UNSAFE_NAME, "_").slice(0, 80);
  return `${readable}-${hash}`;
};

export class LocalNamespace<T extends AlarmCapable> {
  readonly #cls: DurableObjectClass<T>;
  readonly #className: string;
  readonly #dir: string;
  readonly #options: NamespaceOptions;
  readonly #objects = new Map<string, LocalObject<T>>();
  #env: unknown;

  constructor(
    className: string,
    cls: DurableObjectClass<T>,
    options: NamespaceOptions
  ) {
    this.#className = className;
    this.#cls = cls;
    this.#options = options;
    this.#dir = join(options.dataDir, "objects", className);
    mkdirSync(this.#dir, { recursive: true });
  }

  /** The bindings object every instance gets (set once, before use). */
  bind(env: unknown): void {
    this.#env = env;
  }

  getByName(name: string): T {
    const existing = this.#objects.get(name);
    if (existing) {
      return existing.instance;
    }
    const file = fileName(name);
    const storage = new LocalStorage(join(this.#dir, `${file}.sqlite`));
    storage.kv.put("__name", name);
    const container = this.#options.container
      ? new HostContainer({
          root: join(
            this.#options.container.sandboxesDir,
            `${this.#className}-${file}`
          ),
          pathBefore: this.#options.container.pathBefore,
          pathAfter: this.#options.container.pathAfter,
          ready: this.#options.container.ready,
          ...(this.#options.container.cacheDir
            ? { cacheDir: this.#options.container.cacheDir }
            : {}),
          ...(this.#options.container.windowsTools
            ? { windowsTools: this.#options.container.windowsTools }
            : {}),
          ...(this.#options.container.agents
            ? { agents: this.#options.container.agents }
            : {}),
          ...(this.#options.container.files
            ? { files: this.#options.container.files }
            : {}),
        })
      : undefined;
    const object = new LocalObject(
      this.#cls,
      this.#env,
      `${this.#className}:${name}`,
      storage,
      container,
      this.#options.log
    );
    this.#objects.set(name, object);
    return object.instance;
  }

  /** Recreates every stored object that has an alarm pending (restart). */
  wakeScheduled(): number {
    let woken = 0;
    for (const entry of readdirSync(this.#dir)) {
      if (!entry.endsWith(".sqlite")) {
        continue;
      }
      const storage = new LocalStorage(join(this.#dir, entry));
      const name = storage.kv.get<string>("__name");
      const hasAlarm = storage.alarmTime() !== null;
      storage.close();
      if (name !== undefined && hasAlarm && !this.#objects.has(name)) {
        this.getByName(name);
        woken += 1;
      }
    }
    return woken;
  }

  shutdown(): void {
    for (const object of this.#objects.values()) {
      object.shutdown();
    }
    this.#objects.clear();
  }
}
