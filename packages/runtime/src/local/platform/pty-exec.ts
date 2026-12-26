/**
 * One host process in a pseudo-terminal (Bun's `terminal` spawn option),
 * behind the `ExecProcess` interface: stdout is the terminal's output,
 * writes to stdin go to the terminal. Windows has no PTY here: the process
 * falls back to pipes.
 */
import type { ExecHandle } from "./host-container.ts";
import type { SpawnInput } from "./pipe-exec.ts";
import { pipeExec } from "./pipe-exec.ts";
import { lowerPriority } from "./process-tree.ts";

interface BunTerminal {
  close: () => void;
  resize: (cols: number, rows: number) => void;
  write: (data: string | Uint8Array) => void;
}

interface BunSubprocess {
  exited: Promise<number>;
  kill: (signal?: number) => void;
  pid: number;
  terminal?: BunTerminal;
}

interface BunRuntime {
  spawn: (
    cmd: string[],
    options: {
      cwd: string;
      env: Record<string, string>;
      terminal: {
        cols: number;
        data: (terminal: BunTerminal, data: Uint8Array) => void;
        rows: number;
      };
    }
  ) => BunSubprocess;
}

const DEFAULT_COLS = 120;
const DEFAULT_ROWS = 40;

const bunRuntime = (): BunRuntime | undefined =>
  (globalThis as { Bun?: BunRuntime }).Bun;

export const ptyExec = (
  program: string,
  args: string[],
  input: SpawnInput
): ExecHandle => {
  const bun = bunRuntime();
  if (!bun || process.platform === "win32") {
    return pipeExec(program, args, input);
  }
  const size = typeof input.options.pty === "object" ? input.options.pty : {};
  let output: ReadableStreamDefaultController<Uint8Array> | undefined;
  const stdout = new ReadableStream<Uint8Array>({
    start(controller) {
      output = controller;
    },
  });
  const child = bun.spawn([program, ...args], {
    cwd: input.cwd,
    env: input.env,
    terminal: {
      cols: size.cols ?? DEFAULT_COLS,
      rows: size.rows ?? DEFAULT_ROWS,
      data: (_terminal, data) => output?.enqueue(new Uint8Array(data)),
    },
  });
  lowerPriority(child.pid);
  const done = child.exited.then(
    (code) => {
      try {
        output?.close();
      } catch {
        // Already closed.
      }
      return code;
    },
    () => -1
  );
  const stdin = new WritableStream<Uint8Array | string>({
    write(chunk) {
      child.terminal?.write(chunk);
    },
  });
  return {
    pid: child.pid,
    isPty: true,
    stdin: input.options.stdin === "pipe" ? stdin : null,
    stdout,
    stderr: null,
    exitCode: done,
    done,
    output: async () => {
      const chunks: Uint8Array[] = [];
      for await (const chunk of stdout) {
        chunks.push(chunk);
      }
      const buffer = Buffer.concat(chunks);
      return {
        stdout: buffer.buffer.slice(
          buffer.byteOffset,
          buffer.byteOffset + buffer.byteLength
        ) as ArrayBuffer,
        stderr: new ArrayBuffer(0),
        exitCode: await done,
      };
    },
    kill: (signal?: number) => {
      try {
        child.kill(signal ?? 9);
      } catch {
        // Already exited.
      }
    },
    resize: (cols, rows) => child.terminal?.resize(cols, rows),
  };
};
