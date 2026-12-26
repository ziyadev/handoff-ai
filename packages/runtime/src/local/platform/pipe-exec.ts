/**
 * One host process behind the `ExecProcess` interface (no PTY), with
 * `node:child_process`. POSIX processes get their own process group, so
 * `kill()` also stops what a shell script started.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { Readable, Writable } from "node:stream";
import { cmdLine, parseCmdShim } from "./command-line.ts";
import type { ExecHandle } from "./host-container.ts";
import { resolveNode } from "./host-env.ts";

const IS_WINDOWS = process.platform === "win32";
const WINDOWS_SCRIPT = /\.(?:cmd|bat)$/iu;
const SIGNALS: Record<number, NodeJS.Signals> = {
  1: "SIGHUP",
  2: "SIGINT",
  9: "SIGKILL",
  15: "SIGTERM",
};

export interface SpawnInput {
  cwd: string;
  env: Record<string, string>;
  options: ContainerExecOptions;
}

const toArrayBuffer = (chunks: Uint8Array[]): ArrayBuffer => {
  const buffer = Buffer.concat(chunks);
  return buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength
  ) as ArrayBuffer;
};

const collect = async (
  stream: ReadableStream<Uint8Array> | null
): Promise<ArrayBuffer> => {
  if (!stream) {
    return new ArrayBuffer(0);
  }
  const chunks: Uint8Array[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return toArrayBuffer(chunks);
};

/** stdout and stderr as one stream (`stderr: "combined"`). */
const merge = (a: Readable, b: Readable): ReadableStream<Uint8Array> => {
  let open = 2;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const ended = () => {
        open -= 1;
        if (open === 0) {
          controller.close();
        }
      };
      for (const stream of [a, b]) {
        stream.on("data", (chunk: Buffer) =>
          controller.enqueue(new Uint8Array(chunk))
        );
        stream.on("end", ended);
        stream.on("error", (error) => controller.error(error));
      }
    },
  });
};

/**
 * `stream`, except that when the process never started its error is why
 * (not the bare "The operation was aborted" of a pipe closed early).
 */
const explained = (
  stream: ReadableStream<Uint8Array>,
  done: Promise<number>,
  failure: () => Error | undefined
): ReadableStream<Uint8Array> => {
  const reader = stream.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done: finished, value } = await reader.read();
        if (finished) {
          controller.close();
        } else {
          controller.enqueue(value);
        }
      } catch (error) {
        await done;
        controller.error(failure() ?? error);
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
};

export interface Launch {
  args: string[];
  program: string;
  /** cmd.exe gets its command line as is (already quoted). */
  verbatim: boolean;
}

interface LaunchOptions {
  /** Default: this computer's. */
  platform?: NodeJS.Platform;
  /** Reads the `.cmd` file (tests). */
  read?: (path: string) => string;
}

const readText = (path: string): string => readFileSync(path, "utf8");

/**
 * Windows `.cmd`/`.bat`: an npm shim runs what it wraps directly (node or
 * Bun for a script); anything else goes through cmd.exe, quoted for it.
 */
export const windowsLaunch = (
  program: string,
  args: string[],
  env: Partial<Record<string, string>>,
  read: (path: string) => string = readText,
  platform: NodeJS.Platform = process.platform
): Launch => {
  let text = "";
  try {
    text = read(program);
  } catch {
    // Unreadable: cmd.exe still runs it.
  }
  const target = parseCmdShim(program, text);
  if (target?.script) {
    const runner = resolveNode(env.PATH ?? env.Path ?? "", { platform });
    return { program: runner, args: [target.path, ...args], verbatim: false };
  }
  if (target) {
    return { program: target.path, args, verbatim: false };
  }
  return {
    program: env.COMSPEC ?? "cmd.exe",
    args: ["/d", "/s", "/c", cmdLine(program, args)],
    verbatim: true,
  };
};

/**
 * How to spawn a host program without a shell: a Windows `.cmd`/`.bat` by
 * `windowsLaunch` (spawn it with `windowsVerbatimArguments: verbatim`),
 * anything else as is.
 */
export const hostLaunch = (
  program: string,
  args: string[],
  env: Partial<Record<string, string>>,
  { platform = process.platform, read = readText }: LaunchOptions = {}
): Launch =>
  platform === "win32" && WINDOWS_SCRIPT.test(program)
    ? windowsLaunch(program, args, env, read, platform)
    : { program, args, verbatim: false };

/** Why a process couldn't start, in words (ENOENT -> not installed). */
export const spawnFailure = (program: string, error: Error): Error => {
  const { code } = error as NodeJS.ErrnoException;
  const reason =
    code === "ENOENT"
      ? "it isn't installed on this computer, or it isn't on PATH"
      : error.message;
  return new Error(`Couldn't start \`${program}\`: ${reason}.`, {
    cause: error,
  });
};

export const pipeExec = (
  program: string,
  args: string[],
  { cwd, env, options }: SpawnInput
): ExecHandle => {
  const stdoutMode = options.stdout ?? "pipe";
  const stderrMode = options.stderr ?? "pipe";
  const stdinMode = options.stdin === undefined ? "ignore" : "pipe";
  const launch = hostLaunch(program, args, env);
  let failure: Error | undefined;
  const child = spawn(launch.program, launch.args, {
    cwd,
    env,
    detached: !IS_WINDOWS,
    windowsHide: true,
    windowsVerbatimArguments: launch.verbatim,
    stdio: [
      stdinMode,
      stdoutMode === "ignore" ? "ignore" : "pipe",
      stderrMode === "ignore" ? "ignore" : "pipe",
    ],
  });
  const done = new Promise<number>((resolve) => {
    child.once("error", (error) => {
      failure = spawnFailure(program, error);
      resolve(-1);
    });
    child.once("close", (code, signal) => {
      resolve(code ?? (signal ? 128 + (Number(signal) || 9) : -1));
    });
  });
  if (options.stdin instanceof ReadableStream && child.stdin) {
    Readable.fromWeb(options.stdin as never)
      .on("error", () => child.stdin?.destroy())
      .pipe(child.stdin)
      .on("error", () => undefined);
  }
  let stdout: ReadableStream<Uint8Array> | null = null;
  let stderr: ReadableStream<Uint8Array> | null = null;
  const toWeb = (stream: Readable | null): ReadableStream<Uint8Array> | null =>
    stream
      ? explained(
          Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>,
          done,
          () => failure
        )
      : null;
  if (stderrMode === "combined" && child.stdout && child.stderr) {
    stdout = explained(merge(child.stdout, child.stderr), done, () => failure);
  } else {
    stdout = toWeb(child.stdout);
    stderr = toWeb(child.stderr);
  }
  const kill = (signal?: number): void => {
    const name = SIGNALS[signal ?? 9] ?? "SIGKILL";
    try {
      if (!IS_WINDOWS && child.pid) {
        process.kill(-child.pid, name);
      } else {
        child.kill(name);
      }
    } catch {
      // Already exited.
    }
  };
  return {
    pid: child.pid ?? -1,
    isPty: false,
    stdin:
      options.stdin === "pipe" && child.stdin
        ? (Writable.toWeb(child.stdin) as WritableStream)
        : null,
    stdout,
    stderr,
    exitCode: done,
    done,
    output: async () => {
      try {
        const [out, err, exitCode] = await Promise.all([
          collect(stdout),
          collect(stderr),
          done,
        ]);
        return { stdout: out, stderr: err, exitCode };
      } catch (error) {
        // A process that never started closes its pipes early ("The
        // operation was aborted"): say why it didn't start instead.
        await done;
        throw failure ?? error;
      }
    },
    kill,
    resize: () => undefined,
  };
};
