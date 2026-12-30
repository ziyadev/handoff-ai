/**
 * The Cloudflare `Container` API on the user's computer. A "container" is a
 * sandbox directory; commands run as ordinary host processes. The paths the
 * runtime hard-codes for its Linux image (`/home/agent`, `/home/claude`,
 * `/home/codex`, `/tmp`) are rewritten into the sandbox in every argument,
 * environment value and working directory, so the same shell scripts run
 * unchanged. `destroy()` wipes the sandbox, like a container stop.
 */
import { mkdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { PresentedFile } from "../../presented-files.ts";
import type { FileAllowlist } from "../files.ts";
import { presentFiles } from "../files.ts";
import type { ToolsStatus } from "../tools.ts";
import { isManagedCli, MANAGED_CLIS } from "../tools.ts";
import { windowsToolsFailure } from "../windows-tools.ts";
import type { AgentRegistry } from "./agent-registry.ts";
import { applyEnvPrefix, parseEnvPrefix } from "./command-line.ts";
import {
  hostEnv,
  resolveCommand,
  resolveNode,
  toShellPath,
} from "./host-env.ts";
import { pipeExec } from "./pipe-exec.ts";
import type { ProcessSpan } from "./process-tree.ts";
import {
  groupAlive,
  reapTrees,
  wipeDirectory,
  wipeDirectorySync,
} from "./process-tree.ts";
import { ptyExec } from "./pty-exec.ts";

/** `sh`, `bash` (or `.../sh.exe`): programs that read POSIX paths. */
const SHELL_PROGRAM = /(?:^|[\\/])(?:ba)?sh(?:\.exe)?$/iu;

/** A host path for non-shell programs: forward slashes on Windows. */
const toNativePath = (path: string): string =>
  process.platform === "win32" ? path.replaceAll("\\", "/") : path;

/**
 * POSIX programs the runtime starts (its scripts' `sh`, `git`, `mkdir`, ...):
 * on Windows they come from Handoff's own tools (windows-tools.ts), and a
 * run waits for them on first start.
 */
const POSIX_TOOL =
  /^(?:git|sh|bash|env|tar|true|false|test|sleep|cat|mkdir|rm|cp|mv|ls|sed|grep|awk|find|xargs|head|tail|wc|sort|tr|cut|base64|sha256sum|chmod|touch|dirname|basename|printf|echo)$/u;

/** How long a teardown waits for killed processes to exit. */
const EXIT_WAIT_MS = 5000;

const MAPPED_ROOTS = ["/home/agent", "/home/claude", "/home/codex", "/tmp"];
/** The agent's work tree: a folder on the computer when one is mounted. */
const WORK_DIR = "/home/agent/work";
const PATH_PATTERN =
  /(?<prefix>^|[\s"'=:(<>,;|&`[{])(?<root>\/home\/agent\/work|\/home\/(?:agent|claude|codex)|\/tmp)(?=$|[/\s"'):;,|&`\]}])/gu;

/** `file://` URLs (split out, kept as they are). */
const FILE_URL = /(?<url>file:\/\/[^\s"'`]*)/u;

export interface HostContainerOptions {
  /** Where the runtime records live agents (agent-registry.ts). */
  agents?: AgentRegistry;
  /** The app's shared cache folder (package managers, browsers; host-env.ts). */
  cacheDir?: string;
  /** Where files a reply presents may come from (local/files.ts). */
  files?: FileAllowlist;
  /** Directories appended to PATH (fallback shims). */
  pathAfter: string[];
  /** Directories prepended to PATH (managed CLIs and shims). */
  pathBefore: string[];
  /**
   * The background install of the pinned CLIs missing on this computer. Only
   * a command for one of them that isn't on PATH yet waits for it.
   */
  ready?: Promise<ToolsStatus>;
  root: string;
  /**
   * Windows: Handoff's own POSIX tools. `ensure` installs them (or waits for
   * the install under way) and resolves with why it failed, if it did.
   */
  windowsTools?: {
    dirs: string[];
    ensure: () => Promise<string | undefined>;
  };
}

export type ExecHandle = ExecProcess & { done: Promise<number> };

export class HostContainer {
  readonly #options: HostContainerOptions;
  readonly #live = new Set<ExecHandle>();
  /**
   * Every process this sandbox started since its last wipe: what they left
   * running (a crashed agent's render) is reaped when the sandbox goes.
   */
  readonly #started = new Map<number, ProcessSpan>();
  #running: boolean;
  #stopped: (() => void) | undefined;
  /** A folder on the computer used as `/home/agent/work` (direct folders). */
  #workFolder: string | undefined;

  /**
   * `start()` is synchronous: the sandbox is usable at once, so callers
   * skip the readiness probe a real container needs (container.ts). The
   * probe ran `true`, which a Windows computer without Git doesn't have.
   */
  readonly startsReady = true;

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

  /**
   * Makes `/home/agent/work` the user's own folder (a direct folder: the
   * agent works in it in place, no clone). Cleared by `destroy()`; the
   * folder is never inside the sandbox, so wiping the sandbox never
   * touches it.
   */
  mountWorkFolder(hostFolder: string | undefined): void {
    this.#workFolder = hostFolder;
    if (hostFolder) {
      // A registered folder the agent works in: what it makes there may be shown.
      this.#options.files?.addRoot(hostFolder);
    }
  }

  /**
   * The files a reply links or mentions that exist in this sandbox, the
   * mounted folder or another allowed root (presented-files.ts). Container
   * paths (`/home/agent/work/x`) are read as their host paths; files in the
   * sandbox are copied out for `threadId` (local/files.ts).
   */
  presentFiles(text: string, threadId?: string): PresentedFile[] {
    const { files } = this.#options;
    if (!files) {
      return [];
    }
    return presentFiles(files, text, {
      extraRoots: [
        this.#options.root,
        ...(this.#workFolder ? [this.#workFolder] : []),
      ],
      mapPath: (path) => this.hostPath(path),
      ...(threadId ? { threadId } : {}),
    });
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
      const host =
        groups.root === WORK_DIR && this.#workFolder
          ? this.#workFolder
          : join(this.#options.root, groups.root);
      return `${groups.prefix}${shell ? toShellPath(host) : toNativePath(host)}`;
    });
  }

  /** A fresh container: anything a previous run left behind is wiped. */
  start(_options?: ContainerStartupOptions): void {
    if (!this.#running) {
      // Renamed aside at once, removed in the background: a large leftover
      // sandbox never blocks the app's process.
      wipeDirectorySync(this.#options.root);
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

  /**
   * Stops every process (and what they started, also what outlived its
   * parent), then wipes the sandbox in the background: Windows keeps the
   * files of a process that is just exiting locked (EBUSY) for a moment,
   * so the removal retries instead of failing the teardown.
   */
  async destroy(): Promise<void> {
    const live = [...this.#live];
    this.stopProcesses();
    this.#running = false;
    this.#workFolder = undefined;
    await Promise.race([
      Promise.allSettled(live.map((handle) => handle.done)),
      new Promise((resolve) => setTimeout(resolve, EXIT_WAIT_MS)),
    ]);
    const started = [...this.#started.entries()];
    this.#started.clear();
    await reapTrees(started);
    for (const [pid] of started) {
      this.#options.agents?.untrack(pid);
    }
    const stopped = this.#stopped;
    this.#stopped = undefined;
    stopped?.();
    await wipeDirectory(this.#options.root);
  }

  /**
   * The program's path on PATH. A harness CLI that isn't there may be
   * installing (first start): wait for that, then look again. Throws a
   * readable error for a program that isn't on this computer.
   */
  async #resolve(program: string, path: string): Promise<string> {
    const found = (candidate: string): boolean =>
      candidate !== program || isAbsolute(program) || program.includes("/");
    if (program === "node") {
      return resolveNode(path);
    }
    const posixTool = process.platform === "win32" && POSIX_TOOL.test(program);
    const { windowsTools } = this.#options;
    if (posixTool && windowsTools) {
      // Handoff's own copy, never whatever the computer has (WSL's bash in
      // System32, another Git): the runtime's scripts are written for it.
      const own = () => resolveCommand(program, windowsTools.dirs.join(";"));
      let mine = own();
      if (!found(mine)) {
        const failure = await windowsTools.ensure();
        mine = own();
        if (!found(mine) && failure) {
          throw new Error(windowsToolsFailure(program, failure));
        }
      }
      if (found(mine)) {
        return mine;
      }
    }
    let resolved = resolveCommand(program, path);
    if (found(resolved)) {
      return resolved;
    }
    let failure: string | undefined;
    if (isManagedCli(program) && this.#options.ready) {
      ({ failure } = await this.#options.ready);
      resolved = resolveCommand(program, path);
      if (found(resolved)) {
        return resolved;
      }
    }
    if (isManagedCli(program)) {
      const { label, pkg } = MANAGED_CLIS[program];
      throw new Error(
        `${label} isn't installed on this computer (no \`${program}\` on PATH). ${failure ?? `Install it (npm install -g ${pkg}) and try again.`}`
      );
    }
    if (program === "agy") {
      throw new Error(
        "Google Antigravity CLI isn't installed on this computer (no `agy` on PATH). Install it from antigravity.google/download, run `agy login`, and try again."
      );
    }
    throw new Error(
      `Couldn't start \`${program}\`: it isn't installed on this computer, or it isn't on PATH.`
    );
  }

  /**
   * Windows: Claude Code's bash is Handoff's own (windows-tools.ts), not
   * whichever Git it would find on PATH.
   */
  #ownBash(): Record<string, string> {
    const bin = this.#options.windowsTools?.dirs.at(-1);
    return bin ? { CLAUDE_CODE_GIT_BASH_PATH: join(bin, "bash.exe") } : {};
  }

  async exec(
    cmd: string[],
    options: ContainerExecOptions = {}
  ): Promise<ExecProcess> {
    if (!this.#running) {
      throw new Error("The container is not running.");
    }
    const baseEnv = hostEnv({
      home: this.hostPath("/home/agent"),
      tmp: this.hostPath("/tmp"),
      ...(this.#options.cacheDir ? { cache: this.#options.cacheDir } : {}),
      pathBefore: this.#options.pathBefore,
      pathAfter: this.#options.pathAfter,
      extra: {
        ...this.#ownBash(),
        ...Object.fromEntries(
          Object.entries(options.env ?? {}).map(([key, value]) => [
            key,
            this.mapText(value, false),
          ])
        ),
      },
    });
    // `env -u ...` (clean-env prefixes) applied here: Windows has no `env`.
    const prefix = parseEnvPrefix(cmd);
    const env = {
      ...(prefix
        ? applyEnvPrefix(baseEnv, prefix, process.platform === "win32")
        : baseEnv),
      // Marks it (and what it starts) as ours, should the runtime die.
      ...this.#options.agents?.env,
    };
    const [rawProgram, ...rawArgs] = prefix?.cmd ?? cmd;
    if (!rawProgram) {
      throw new Error("Empty command.");
    }
    // Only a shell reads Git Bash paths (`/c/...`); node, git and the agent
    // CLIs need real Windows paths.
    const shell = SHELL_PROGRAM.test(rawProgram);
    const program = this.mapText(rawProgram, false);
    const args = rawArgs.map((part) => this.mapText(part, shell));
    const resolved = await this.#resolve(program, env.PATH);
    const cwd = options.cwd
      ? this.hostPath(options.cwd)
      : this.hostPath("/home/agent");
    mkdirSync(cwd, { recursive: true });
    const handle = options.pty
      ? ptyExec(resolved, args, { cwd, env, options })
      : pipeExec(resolved, args, { cwd, env, options });
    this.#live.add(handle);
    const { pid } = handle;
    const span: ProcessSpan = { startedAt: Date.now() };
    if (pid > 0) {
      this.#started.set(pid, span);
      this.#options.agents?.track(pid, resolved, span.startedAt);
    }
    handle.done.finally(() => {
      this.#live.delete(handle);
      span.endedAt = Date.now();
      // Nothing it started outlived it: nothing to reap later.
      if (pid > 0 && !groupAlive(pid)) {
        this.#started.delete(pid);
        this.#options.agents?.untrack(pid);
      }
    });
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
