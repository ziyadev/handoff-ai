import { isAbsolute, join, resolve } from "node:path";

/** Fixed desktop ports (docs/desktop-local-design.md), all on 127.0.0.1. */
export const HOST = "127.0.0.1";
export const CONVEX_PORT = 13_210;
export const CONVEX_SITE_PORT = 13_211;
export const WEB_PORT = 14_000;
export const RUNTIME_PORT = 14_337;

export const CONVEX_URL = `http://${HOST}:${CONVEX_PORT}`;
export const CONVEX_SITE_URL = `http://${HOST}:${CONVEX_SITE_PORT}`;
export const WEB_URL = `http://${HOST}:${WEB_PORT}`;
export const RUNTIME_URL = `http://${HOST}:${RUNTIME_PORT}`;

/** `--instance-name` of the bundled Convex backend; `/instance_name` answers it. */
export const CONVEX_INSTANCE_NAME = "handoff-desktop";

/** Line the Tauri shell waits for on stdout before it opens the app. */
export const READY_PREFIX = "HANDOFF_READY";
/** Progress lines shown on the loading screen. */
export const STATUS_PREFIX = "HANDOFF_STATUS";

const EXE_SUFFIX = process.platform === "win32" ? ".exe" : "";

export interface HostPaths {
  /** `<resources>/convex-local-backend[.exe]` */
  convexBinary: string;
  /** Per-user state: `<dataDir>/convex`, `secrets.json`, `logs/`, runtime data. */
  dataDir: string;
  /** `<resources>/convex-push.json`: the prebuilt Convex functions. */
  pushRequest: string;
  /** Read-only files shipped with the app (Tauri resource dir). */
  resourcesDir: string;
  /** `<resources>/web/server/index.mjs`: TanStack Start (Nitro bun preset). */
  webEntry: string;
}

const readFlag = (name: string): string | undefined => {
  const prefix = `--${name}=`;
  const arg = process.argv.find((value) => value.startsWith(prefix));
  return arg ? arg.slice(prefix.length) : undefined;
};

const requirePath = (flag: string, envName: string): string => {
  const value = readFlag(flag) ?? process.env[envName];
  if (!value) {
    throw new Error(
      `${envName} is not set (or pass --${flag}=<path>). The desktop app sets it; run the host by hand with both HANDOFF_DATA_DIR and HANDOFF_RESOURCES_DIR.`
    );
  }
  return isAbsolute(value) ? value : resolve(value);
};

export const resolvePaths = (): HostPaths => {
  const dataDir = requirePath("data-dir", "HANDOFF_DATA_DIR");
  const resourcesDir = requirePath("resources-dir", "HANDOFF_RESOURCES_DIR");
  return {
    dataDir,
    resourcesDir,
    convexBinary: join(resourcesDir, `convex-local-backend${EXE_SUFFIX}`),
    pushRequest: join(resourcesDir, "convex-push.json"),
    webEntry: join(resourcesDir, "web", "server", "index.mjs"),
  };
};
