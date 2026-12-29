/**
 * Binding the host's fixed ports (the runtime's :14337, the web app's
 * :14000) right after a previous host let go of them can fail for a moment:
 * an updated app starts while the old host is still exiting, or something
 * probes the port by binding it (a port check, a test). Bun.serve then
 * throws "Failed to start server. Is port … in use?" and the whole app fails
 * to start. These retry the bind briefly instead.
 */

/** How long a busy port is retried before the error is final. */
export const SERVE_RETRY_MS = 3000;
export const SERVE_RETRY_EVERY_MS = 100;

const IN_USE = /in use|EADDRINUSE/iu;

/** True for Bun.serve's (and node:net's) "the port is taken" error. */
export const isPortInUse = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const { code, message } = error as { code?: unknown; message?: unknown };
  return (
    code === "EADDRINUSE" ||
    (typeof message === "string" && IN_USE.test(message))
  );
};

export interface ServeRetryOptions {
  everyMs?: number;
  now?: () => number;
  onRetry?: (error: unknown) => void;
  retryMs?: number;
  /** Waits between attempts; blocking, as Bun.serve is synchronous. */
  sleepSync: (ms: number) => void;
}

/**
 * `serve`, retried for up to `retryMs` while its port is taken. Any other
 * error, or a port still taken after that, is thrown as is.
 */
export const retryingServe =
  <Options, Server>(
    serve: (options: Options) => Server,
    {
      sleepSync,
      onRetry,
      retryMs = SERVE_RETRY_MS,
      everyMs = SERVE_RETRY_EVERY_MS,
      now = Date.now,
    }: ServeRetryOptions
  ) =>
  (options: Options): Server => {
    const deadline = now() + retryMs;
    const attempt = (first: boolean): Server => {
      try {
        return serve(options);
      } catch (error) {
        if (!isPortInUse(error) || now() >= deadline) {
          throw error;
        }
        if (first) {
          onRetry?.(error);
        }
        sleepSync(everyMs);
        return attempt(false);
      }
    };
    return attempt(true);
  };

/** A server Bun.serve made, as far as stopping it goes. */
export interface StoppableServer {
  stop: (closeActive?: boolean) => unknown;
}

interface BunGlobal {
  serve: (options: Record<string, unknown>) => StoppableServer;
  sleepSync: (ms: number) => void;
}

/**
 * Runs `start` with Bun.serve retrying a busy port (retryingServe), and
 * `adjust` applied to its options; returns what `start` returned and every
 * server it made, so the caller can stop them.
 */
export const withRetryingServe = async <T>(
  start: () => Promise<T>,
  {
    adjust = (options) => options,
    onRetry,
  }: {
    adjust?: (options: Record<string, unknown>) => Record<string, unknown>;
    onRetry?: (error: unknown) => void;
  } = {}
): Promise<{ result: T; servers: StoppableServer[] }> => {
  const bun = (globalThis as unknown as { Bun: BunGlobal }).Bun;
  const { serve } = bun;
  const servers: StoppableServer[] = [];
  const retrying = retryingServe(
    (options: Record<string, unknown>) => serve.call(bun, options),
    { sleepSync: (ms) => bun.sleepSync(ms), onRetry }
  );
  bun.serve = (options) => {
    const server = retrying(adjust(options));
    servers.push(server);
    return server;
  };
  try {
    return { result: await start(), servers };
  } finally {
    bun.serve = serve;
  }
};
