/** Helpers around the native Durable Object container API (`ctx.container`). */

/** Key of the harness image in `ctx.container.images` (the Container's id). */
const HARNESS_IMAGE = "Harness";
const MAX_BUFFER_CHARS = 64_000;

export const getContainer = (ctx: DurableObjectState): Container => {
  const { container } = ctx;
  if (!container) {
    throw new Error("No container is attached to this Durable Object.");
  }
  return container;
};

const READY_ATTEMPTS = 20;
const READY_DELAY_MS = 500;

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A container whose `start()` leaves it usable at once (the local
 * HostContainer: the sandbox is a folder). It needs no readiness probe,
 * and must not get one: the probe runs `true`, which isn't a program on a
 * Windows computer without Git.
 */
const startsReady = (container: Container): boolean =>
  "startsReady" in container && container.startsReady === true;

/** `start()` returns before the container is ready; poll with a no-op exec. */
const waitUntilReady = async (
  container: Container,
  attempt = 1
): Promise<void> => {
  try {
    const process = await container.exec(["true"], {
      stdout: "ignore",
      stderr: "ignore",
    });
    await process.exitCode;
  } catch (error) {
    if (attempt >= READY_ATTEMPTS) {
      throw error;
    }
    await delay(READY_DELAY_MS);
    await waitUntilReady(container, attempt + 1);
  }
};

/**
 * Starts the harness container if it isn't running. No `entrypoint`: the
 * image's ENTRYPOINT is `sleep infinity` (locally `entrypoint` would be
 * appended to it as the Docker CMD).
 */
export const ensureStarted = async (
  container: Container,
  instance: ContainerStartupOptions["instance"] = "lite"
): Promise<void> => {
  if (container.running) {
    return;
  }
  const image = container.images[HARNESS_IMAGE];
  if (!image) {
    throw new Error(`Image "${HARNESS_IMAGE}" is not bound to this class.`);
  }
  container.start({ image, enableInternet: true, instance });
  if (startsReady(container)) {
    return;
  }
  await waitUntilReady(container);
};

/**
 * A pending `monitor()` keeps the Durable Object in memory (up to 15 min),
 * which keeps live exec handles (PTY / app-server) usable across requests.
 */
export const holdInMemory = (container: Container): void => {
  container.monitor().catch(() => undefined);
};

export interface CommandResult {
  exitCode: number;
  stdout: string;
}

const decoder = new TextDecoder();

/** Runs a short command without a PTY (stdin closed) and buffers stdout. */
export const runCommand = async (
  container: Container,
  cmd: string[],
  env: Record<string, string> = {}
): Promise<CommandResult> => {
  const process = await container.exec(cmd, { env, stderr: "ignore" });
  const output = await process.output();
  return { exitCode: output.exitCode, stdout: decoder.decode(output.stdout) };
};

export interface TimedResult {
  exitCode: number;
  stderr: string;
  stdout: string;
  timedOut: boolean;
}

export interface TimedOptions {
  cwd?: string;
  env?: Record<string, string>;
  /** Fed to the process' stdin (closed when the stream ends). */
  stdin?: ReadableStream<Uint8Array>;
  timeoutMs: number;
}

/**
 * Runs a command without a PTY, buffers stdout and stderr, and kills it once
 * `timeoutMs` passes (then `timedOut` is true and the output is dropped).
 */
export const runWithTimeout = async (
  container: Container,
  cmd: string[],
  { cwd, env = {}, stdin, timeoutMs }: TimedOptions
): Promise<TimedResult> => {
  const process = await container.exec(cmd, {
    env,
    stdout: "pipe",
    stderr: "pipe",
    ...(cwd ? { cwd } : {}),
    ...(stdin ? { stdin } : {}),
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });
  try {
    const output = await Promise.race([process.output(), expired]);
    if (output === "timeout") {
      try {
        process.kill();
      } catch {
        // Already exited.
      }
      return { exitCode: -1, stdout: "", stderr: "", timedOut: true };
    }
    return {
      exitCode: output.exitCode,
      stdout: decoder.decode(output.stdout),
      stderr: decoder.decode(output.stderr),
      timedOut: false,
    };
  } finally {
    clearTimeout(timer);
  }
};

export interface StreamOptions<T> {
  /** Consumes stdout (raw bytes; with `stderr: "combined"` both streams). */
  consume: (stdout: ReadableStream<Uint8Array>) => Promise<T>;
  cwd?: string;
  env?: Record<string, string>;
  /** With `stderr: "pipe"`: each piece of stderr as it arrives. */
  onStderr?: (text: string) => void;
  /** Kills the process when aborted. */
  signal?: AbortSignal;
  /** "pipe" keeps the last `stderrTailChars` of stderr separately. */
  stderr: "combined" | "pipe";
  stderrTailChars?: number;
  /** Fed to the process' stdin (closed when the stream ends). */
  stdin?: ReadableStream<Uint8Array>;
  timeoutMs: number;
}

export interface StreamResult<T> {
  /** Set when `consume` threw (the process was killed then). */
  consumeError?: unknown;
  exitCode: number;
  stderrTail: string;
  timedOut: boolean;
  value?: T;
}

const DEFAULT_STDERR_TAIL = 16_000;

/** Decodes a stream and keeps only its last `max` chars. */
export const readTail = async (
  stream: ReadableStream<Uint8Array> | null,
  max: number,
  onText?: (text: string) => void
): Promise<string> => {
  if (!stream) {
    return "";
  }
  const textDecoder = new TextDecoder();
  let text = "";
  try {
    for await (const chunk of stream) {
      const decoded = textDecoder.decode(chunk, { stream: true });
      onText?.(decoded);
      text += decoded;
      if (text.length > max * 2) {
        text = text.slice(text.length - max);
      }
    }
  } catch {
    // Killed or the container stopped; keep what arrived.
  }
  return text.length > max ? text.slice(text.length - max) : text;
};

/**
 * Runs a command without a PTY and hands its stdout stream to `consume`
 * (binary-safe, nothing buffered here). Kills the process on timeout, on
 * `signal` abort, or when `consume` throws.
 */
export const runStreaming = async <T>(
  container: Container,
  cmd: string[],
  options: StreamOptions<T>
): Promise<StreamResult<T>> => {
  const { cwd, env = {}, signal, stderr, stdin, timeoutMs } = options;
  const process = await container.exec(cmd, {
    env,
    stdout: "pipe",
    stderr,
    ...(cwd ? { cwd } : {}),
    ...(stdin ? { stdin } : {}),
  });
  const kill = (): void => {
    try {
      process.kill();
    } catch {
      // Already exited.
    }
  };
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    kill();
  }, timeoutMs);
  signal?.addEventListener("abort", kill, { once: true });
  if (signal?.aborted) {
    kill();
  }
  let consumeError: unknown;
  const { stdout } = process;
  try {
    const [value, exitCode, stderrTail] = await Promise.all([
      stdout
        ? options.consume(stdout).catch((error: unknown) => {
            consumeError = error ?? new Error("Output consumer failed.");
            kill();
          })
        : Promise.resolve(undefined),
      process.exitCode.catch(() => -1),
      stderr === "pipe"
        ? readTail(
            process.stderr,
            options.stderrTailChars ?? DEFAULT_STDERR_TAIL,
            options.onStderr
          )
        : Promise.resolve(""),
    ]);
    return {
      exitCode,
      stderrTail,
      timedOut,
      ...(value === undefined ? {} : { value }),
      ...(consumeError === undefined ? {} : { consumeError }),
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", kill);
  }
};

/**
 * Accumulates a process' output (bounded) and lets callers wait for a
 * pattern to show up. `wait` only looks at text appended after `mark()`.
 */
export class OutputBuffer {
  private text = "";
  private offset = 0;
  private closed = false;
  private readonly listeners = new Set<() => void>();

  get isClosed(): boolean {
    return this.closed;
  }

  append(chunk: string): void {
    this.text += chunk;
    if (this.text.length > MAX_BUFFER_CHARS) {
      const drop = this.text.length - MAX_BUFFER_CHARS;
      this.text = this.text.slice(drop);
      this.offset = Math.max(0, this.offset - drop);
    }
    this.notify();
  }

  close(): void {
    this.closed = true;
    this.notify();
  }

  /** Only text written after this call is visible to `wait`. */
  mark(): void {
    this.offset = this.text.length;
  }

  /** Text since the last `mark()`. */
  recent(): string {
    return this.text.slice(this.offset);
  }

  /**
   * Resolves with the first non-undefined `probe(recent())` result, or with
   * undefined once the stream closes or `timeoutMs` passes.
   */
  wait<T>(
    probe: (text: string) => T | undefined,
    timeoutMs: number
  ): Promise<T | undefined> {
    return new Promise((resolve) => {
      const check = (): void => {
        const found = probe(this.recent());
        if (found !== undefined || this.closed) {
          finish(found);
        }
      };
      const finish = (value: T | undefined): void => {
        clearTimeout(timer);
        this.listeners.delete(check);
        resolve(value);
      };
      const timer = setTimeout(() => finish(undefined), timeoutMs);
      this.listeners.add(check);
      check();
    });
  }

  private notify(): void {
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}

/** Pumps a byte stream into an `OutputBuffer` until it ends. */
export const pump = async (
  stream: ReadableStream<Uint8Array> | null,
  buffer: OutputBuffer
): Promise<void> => {
  if (!stream) {
    buffer.close();
    return;
  }
  const textDecoder = new TextDecoder();
  try {
    for await (const chunk of stream) {
      buffer.append(textDecoder.decode(chunk, { stream: true }));
    }
  } catch {
    // The process was killed or the container stopped; treat as EOF.
  } finally {
    buffer.close();
  }
};
