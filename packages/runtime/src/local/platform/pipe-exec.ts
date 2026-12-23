/**
 * One host process behind the `ExecProcess` interface (no PTY), with
 * `node:child_process`. POSIX processes get their own process group, so
 * `kill()` also stops what a shell script started.
 */
import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import type { ExecHandle } from "./host-container.ts";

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

export const pipeExec = (
  program: string,
  args: string[],
  { cwd, env, options }: SpawnInput
): ExecHandle => {
  const stdoutMode = options.stdout ?? "pipe";
  const stderrMode = options.stderr ?? "pipe";
  const stdinMode = options.stdin === undefined ? "ignore" : "pipe";
  const child = spawn(program, args, {
    cwd,
    env,
    detached: !IS_WINDOWS,
    shell: IS_WINDOWS && WINDOWS_SCRIPT.test(program),
    windowsHide: true,
    stdio: [
      stdinMode,
      stdoutMode === "ignore" ? "ignore" : "pipe",
      stderrMode === "ignore" ? "ignore" : "pipe",
    ],
  });
  const done = new Promise<number>((resolve) => {
    child.once("error", () => resolve(-1));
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
  if (stderrMode === "combined" && child.stdout && child.stderr) {
    stdout = merge(child.stdout, child.stderr);
  } else {
    stdout = child.stdout
      ? (Readable.toWeb(child.stdout) as unknown as ReadableStream<Uint8Array>)
      : null;
    stderr = child.stderr
      ? (Readable.toWeb(child.stderr) as unknown as ReadableStream<Uint8Array>)
      : null;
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
      const [out, err, exitCode] = await Promise.all([
        collect(stdout),
        collect(stderr),
        done,
      ]);
      return { stdout: out, stderr: err, exitCode };
    },
    kill,
    resize: () => undefined,
  };
};
