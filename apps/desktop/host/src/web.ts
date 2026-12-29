import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { HOST, WEB_PORT, WEB_URL } from "./config.ts";
import { log } from "./log.ts";
import { answers, waitUntil } from "./net.ts";
import { withRetryingServe } from "./serve-retry.ts";

const STARTUP_TIMEOUT_MS = 30_000;
const POLL_MS = 200;

/**
 * Seconds a web request may stay silent (Bun's max). Bun's default is 10 s
 * and Nitro sets none: with many agents running, a page render or a sign-in
 * token waits on a busy Convex longer than that, and Bun then drops the
 * connection, an empty page or "connection reset" for the person.
 */
export const WEB_IDLE_TIMEOUT_S = 255;

/** The part of Bun.serve's options this file reads (no Bun types here). */
interface ServeOptions {
  idleTimeout?: number;
}

/** `options` with the web app's idle timeout, unless it sets its own. */
export const withIdleTimeout = <Options extends ServeOptions>(
  options: Options
): Options =>
  options.idleTimeout === undefined
    ? { ...options, idleTimeout: WEB_IDLE_TIMEOUT_S }
    : options;

/**
 * Starts the TanStack Start server (Nitro `bun` preset output) in this
 * process. Its VITE_* values (Convex URLs) were inlined at build time
 * (build-resources.ts); at runtime it only reads PORT / HOST / NODE_ENV.
 */
export const startWebServer = async (
  entry: string
): Promise<{ stop: () => void }> => {
  if (!existsSync(entry)) {
    throw new Error(`The web app is missing: ${entry}`);
  }
  process.env.NODE_ENV = "production";
  process.env.PORT = String(WEB_PORT);
  process.env.HOST = HOST;
  // Nitro's bun entry calls Bun.serve() when it is imported, without an
  // idle timeout; give it ours for that one call. A port the last host
  // (or a port check) still holds for a moment is retried (serve-retry.ts).
  const { servers } = await withRetryingServe(
    () => import(pathToFileURL(entry).href),
    {
      adjust: withIdleTimeout,
      onRetry: () => log("web", `port ${WEB_PORT} is busy; retrying`),
    }
  );
  const ready = await waitUntil(
    () => answers(WEB_URL),
    STARTUP_TIMEOUT_MS,
    POLL_MS
  );
  if (!ready) {
    throw new Error(`The web app did not answer on ${WEB_URL}.`);
  }
  log("web", `ready on ${WEB_URL}`);
  return {
    // Lets go of the port at once, open connections included.
    stop: () => {
      for (const server of servers) {
        server.stop(true);
      }
    },
  };
};
