import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { HOST, WEB_PORT, WEB_URL } from "./config.ts";
import { log } from "./log.ts";
import { answers, waitUntil } from "./net.ts";

const STARTUP_TIMEOUT_MS = 30_000;
const POLL_MS = 200;

/**
 * Starts the TanStack Start server (Nitro `bun` preset output) in this
 * process. Its VITE_* values (Convex URLs) were inlined at build time
 * (build-resources.ts); at runtime it only reads PORT / HOST / NODE_ENV.
 */
export const startWebServer = async (entry: string): Promise<void> => {
  if (!existsSync(entry)) {
    throw new Error(`The web app is missing: ${entry}`);
  }
  process.env.NODE_ENV = "production";
  process.env.PORT = String(WEB_PORT);
  process.env.HOST = HOST;
  // Nitro's bun entry calls Bun.serve() when it is imported.
  await import(pathToFileURL(entry).href);
  const ready = await waitUntil(
    () => answers(WEB_URL),
    STARTUP_TIMEOUT_MS,
    POLL_MS
  );
  if (!ready) {
    throw new Error(`The web app did not answer on ${WEB_URL}.`);
  }
  log("web", `ready on ${WEB_URL}`);
};
