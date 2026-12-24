/**
 * The Cloudflare `Container` API on the user's computer. A "container" is a
 * sandbox directory; commands run as ordinary host processes. The paths the
 * runtime hard-codes for its Linux image (`/home/agent`, `/home/claude`,
 * `/home/codex`, `/tmp`) are rewritten into the sandbox in every argument,
 * environment value and working directory, so the same shell scripts run
 * unchanged. `destroy()` wipes the sandbox, like a container stop.
 */
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { hostEnv, resolveCommand, toShellPath } from "./host-env.ts";
import { pipeExec } from "./pipe-exec.ts";
import { ptyExec } from "./pty-exec.ts";

/** `sh`, `bash` (or `.../sh.exe`): programs that read POSIX paths. */
const SHELL_PROGRAM = /(?:^|[\\/])(?:ba)?sh(?:\.exe)?$/iu;

/** A host path for non-shell programs: forward slashes on Windows. */
const toNativePath = (path: string): string =>
  process.platform === "win32" ? path.replaceAll("\\", "/") : path;

const MAPPED_ROOTS = ["/home/agent", "/home/claude", "/home/codex", "/tmp"];
const PATH_PATTERN =
  /(?<prefix>^|[\s"'=:(<>,;|&`[{])(?<root>\/home\/(?:agent|claude|codex)|\/tmp)(?=$|[/\s"'):;,|&`\]}])/gu;

/** `file://` URLs (split out, kept as they are). */
const FILE_URL = /(?<url>file:\/\/[^\s"'`]*)/u;

export interface HostContainerOptions {
  /** Directories appended to PATH (fallback shims). */
  pathAfter: string[];
  /** Directories prepended to PATH (managed CLIs and shims). */
  pathBefore: string[];
  /** Resolves once the managed CLIs are installed (commands wait for it). */
  ready?: Promise<void>;
  root: string;
}

export type ExecHandle = ExecProcess & { done: Promise<number> };

export class HostContainer {
  readonly #options: HostContainerOptions;
  readonly #live = new Set<ExecHandle>();
  #running: boolean;
  #stopped: (() => void) | undefined;

  constructor(options: HostContainerOptions) {
    this.#options = options;
    this.#running = false;
  }

  get running(): boolean {
    return this.#running;
  }

  get images(): Record<string, string> {
    return this.#options.root ? { Harness: "host" } : {};
  }

  /** Host path of a container path (e.g. `/home/agent/work`). */
  hostPath(containerPath: string): string {
    return this.mapText(containerPath, false);
  }

  /**
   * Rewrites container paths into the sandbox. `shell`: for a POSIX shell's
   * own script (Git Bash on Windows wants `/c/...`); otherwise the host path,
   * with forward slashes on Windows so it also survives inside JSON or URLs.
   */
  mapText(text: string, shell = true): string {
    // A `file://` URL names a folder on the computer (a local repository's
    // clone URL, e.g. file:///C:/tmp/app): never rewritten into the sandbox.
    return text
      .split(FILE_URL)
      .map((part, index) =>
        index % 2 === 1 ? part : this.#mapPaths(part, shell)
      )
      .join("");
  }

  #mapPaths(text: string, shell: boolean): string {
    return text.replace(PATH_PATTERN, (...args) => {
      const groups = args.at(-1) as { prefix: string; root: string };
      const host = join(this.#options.root, groups.root);
      return `${groups.prefix}${shell ? toShellPath(host) : toNativePath(host)}`;
    });
  }

  /** A fresh container: anything a previous run left behind is wiped. */
  start(_options?: ContainerStartupOptions): void {
    if (!this.#running) {
      rmSync(this.#options.root, { recursive: true, force: true });
    }
    for (const dir of MAPPED_ROOTS) {
      mkdirSync(join(this.#options.root, dir), { recursive: true });
    }
    this.#running = true;
  }

  monitor(): Promise<void> {
    if (!this.#running) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const previous = this.#stopped;
      this.#stopped = () => {
        previous?.();
        resolve();
      };
    });
  }

  /** Kills every live process (app shutdown); the sandbox stays. */
  stopProcesses(): void {
    for (const handle of this.#live) {
      handle.kill();
    }
    this.#live.clear();
  }

  signal(signo: number): void {
    for (const handle of this.#live) {
      handle.kill(signo);
    }
  }

  destroy(): Promise<void> {
    this.stopProcesses();
    this.#running = false;
    rmSync(this.#options.root, { recursive: true, force: true });
    const stopped = this.#stopped;
    this.#stopped = undefined;
    stopped?.();
    return Promise.resolve();
  }

  async exec(
    cmd: string[],
    options: ContainerExecOptions = {}
  ): Promise<ExecProcess> {
    await this.#options.ready;
    if (!this.#running) {
      throw new Error("The container is not running.");
    }
    const env = hostEnv({
      home: this.hostPath("/home/agent"),
      tmp: this.hostPath("/tmp"),
      pathBefore: this.#options.pathBefore,
      pathAfter: this.#options.pathAfter,
      extra: Object.fromEntries(
        Object.entries(options.env ?? {}).map(([key, value]) => [
          key,
          this.mapText(value, false),
        ])
      ),
    });
    const [rawProgram, ...rawArgs] = cmd;
    if (!rawProgram) {
      throw new Error("Empty command.");
    }
    // Only a shell reads Git Bash paths (`/c/...`); node, git and the agent
    // CLIs need real Windows paths.
    const shell = SHELL_PROGRAM.test(rawProgram);
    const program = this.mapText(rawProgram, false);
    const args = rawArgs.map((part) => this.mapText(part, shell));
    const resolved = resolveCommand(program, env.PATH);
    const cwd = options.cwd
      ? this.hostPath(options.cwd)
      : this.hostPath("/home/agent");
    mkdirSync(cwd, { recursive: true });
    const handle = options.pty
      ? ptyExec(resolved, args, { cwd, env, options })
      : pipeExec(resolved, args, { cwd, env, options });
    this.#live.add(handle);
    handle.done.finally(() => this.#live.delete(handle));
    if (options.signal) {
      const abort = () => handle.kill();
      options.signal.addEventListener("abort", abort, { once: true });
      if (options.signal.aborted) {
        abort();
      }
    }
    return handle;
  }
}
