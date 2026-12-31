import { existsSync } from "node:fs";
import { join } from "node:path";
import { CONVEX_SITE_URL, HOST, RUNTIME_PORT } from "./config.ts";
import { log } from "./log.ts";

/** Under `<resources>`: `@playwright/mcp`'s cli (build-resources.ts). */
export const BROWSER_MCP_CLI =
  "browser-tools/node_modules/@playwright/mcp/cli.js";

/** Under `<resources>`: Handoff's browser extension, unpacked (build-resources.ts). */
export const BROWSER_EXTENSION_DIR = "browser-extension";

export interface LocalRuntime {
  /** Stop: no agent acts in an app until the person turns it back on. */
  desktopStop: () => { paused: boolean; stopped: boolean; using?: string };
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
  /**
   * An agent started, changed or stopped using an app on this computer: the
   * shell shows the "Agent is using <app>" bar (src-tauri desktop.rs).
   */
  onDesktopState?: (
    state: { paused: boolean; stopped: boolean; using?: string },
    overlayUrl: string | undefined
  ) => void;
  /** A run failed: its class and harness only (crash reports). */
  onRunFailure?: (note: { errorClass: string; harness: string }) => void;
  /** `<resources>`: the bundled browser tools live under it. */
  resourcesDir?: string;
  serviceSecret: string;
}): Promise<LocalRuntime | undefined> => {
  if (process.env.HANDOFF_WITHOUT_RUNTIME === "1") {
    log(
      "runtime",
      "HANDOFF_WITHOUT_RUNTIME=1: the local runtime is not started"
    );
    return;
  }
  const { onRunFailure, startRuntime } = await import("@handoff/runtime/local");
  onRunFailure(opts.onRunFailure);
  // The Browser's MCP server (Playwright MCP), shipped in the bundle
  // (build-resources.ts copyBrowserTools); from source, node_modules.
  const mcpCli = opts.resourcesDir
    ? join(opts.resourcesDir, BROWSER_MCP_CLI)
    : undefined;
  const extensionDir = opts.resourcesDir
    ? join(opts.resourcesDir, BROWSER_EXTENSION_DIR)
    : undefined;
  const browser = {
    ...(mcpCli && existsSync(mcpCli) ? { mcpCli } : {}),
    ...(extensionDir && existsSync(extensionDir) ? { extensionDir } : {}),
  };
  const runtime = await startRuntime({
    port: RUNTIME_PORT,
    hostname: HOST,
    dataDir: opts.dataDir,
    serviceSecret: opts.serviceSecret,
    credKey: opts.credKey,
    convexSiteUrl: CONVEX_SITE_URL,
    log: (message: string) => log("runtime", message),
    ...(Object.keys(browser).length > 0 ? { browser } : {}),
    ...(opts.extraRoutes ? { extraRoutes: opts.extraRoutes } : {}),
    ...(opts.onDesktopState
      ? { desktop: { onState: opts.onDesktopState } }
      : {}),
  });
  log("runtime", `ready on ${runtime.url}`);
  return runtime;
};
