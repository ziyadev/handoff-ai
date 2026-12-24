import { createServer } from "node:net";
import { HOST } from "./config.ts";

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** True when nothing listens on `HOST:port` (we can bind it ourselves). */
export const isPortFree = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen({ port, host: HOST, exclusive: true }, () => {
      server.close(() => resolve(true));
    });
  });

/**
 * Polls `check` every `intervalMs` until it returns true (resolves true) or
 * `timeoutMs` passes (resolves false). An error thrown by `check` propagates.
 */
export const waitUntil = async (
  check: () => boolean | Promise<boolean>,
  timeoutMs: number,
  intervalMs: number
): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling, one check at a time
    if (await check()) {
      return true;
    }
    await sleep(intervalMs);
  }
  return false;
};

/** True once `url` answers at all (any HTTP status). */
export const answers = async (url: string): Promise<boolean> => {
  try {
    await fetch(url, { redirect: "manual" });
    return true;
  } catch {
    return false;
  }
};
