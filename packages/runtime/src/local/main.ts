/**
 * `bun run start:local`: the local runtime on its own (dev, without the
 * desktop app). Reads SERVICE_SECRET, CRED_KEY and CONVEX_SITE_URL from the
 * environment (packages/runtime/.env), data in ~/.handoff-dev unless
 * HANDOFF_DATA_DIR is set.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { startRuntime } from "./index.ts";

const DEFAULT_PORT = 1337;

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set (see packages/runtime/.env.example).`);
  }
  return value;
};

const runtime = await startRuntime({
  port: Number(process.env.PORT ?? DEFAULT_PORT),
  dataDir: process.env.HANDOFF_DATA_DIR ?? join(homedir(), ".handoff-dev"),
  serviceSecret: required("SERVICE_SECRET"),
  credKey: required("CRED_KEY"),
  convexSiteUrl: process.env.CONVEX_SITE_URL ?? "http://127.0.0.1:3211",
});

const stop = async (): Promise<void> => {
  await runtime.stop();
  process.exit(0);
};
// The runtime's stop also stops every agent it started (agent-registry.ts).
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, stop);
}
