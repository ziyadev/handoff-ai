import { CONVEX_SITE_URL, HOST, RUNTIME_PORT } from "./config.ts";
import { log } from "./log.ts";

export interface LocalRuntime {
  stop: () => Promise<void>;
  url: string;
}

/**
 * Starts the local runtime (harness runs + `/llm` gateway) in this process,
 * per the `startRuntime` contract in docs/desktop-local-design.md.
 *
 * `HANDOFF_WITHOUT_RUNTIME=1` skips it (builds made with
 * `build-resources --without-runtime`, to debug the rest of the stack).
 */
export const startLocalRuntime = async (opts: {
  credKey: string;
  dataDir: string;
  extraRoutes?: (request: Request) => Promise<Response | undefined>;
  serviceSecret: string;
}): Promise<LocalRuntime | undefined> => {
  if (process.env.HANDOFF_WITHOUT_RUNTIME === "1") {
    log(
      "runtime",
      "HANDOFF_WITHOUT_RUNTIME=1: the local runtime is not started"
    );
    return;
  }
  const { startRuntime } = await import("@handoff/runtime/local");
  const runtime = await startRuntime({
    port: RUNTIME_PORT,
    hostname: HOST,
    dataDir: opts.dataDir,
    serviceSecret: opts.serviceSecret,
    credKey: opts.credKey,
    convexSiteUrl: CONVEX_SITE_URL,
    log: (message: string) => log("runtime", message),
    ...(opts.extraRoutes ? { extraRoutes: opts.extraRoutes } : {}),
  });
  log("runtime", `ready on ${runtime.url}`);
  return runtime;
};
