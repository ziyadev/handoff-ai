/**
 * Bun plugin that resolves `cloudflare:workers` to the local stand-in, for
 * running the runtime on the user's computer (`Bun.plugin`, at startup) and
 * for bundling it (`Bun.build({ plugins: [cloudflareShimPlugin] })`).
 */
import { join } from "node:path";
import { DurableObject } from "./platform/cloudflare-workers.ts";

const SHIM = join(import.meta.dirname, "platform", "cloudflare-workers.ts");
const CLOUDFLARE_WORKERS = /^cloudflare:workers$/u;

interface PluginBuilder {
  /** Runtime plugins only: a virtual module. */
  module?: (
    specifier: string,
    callback: () => { exports: Record<string, unknown>; loader: "object" }
  ) => void;
  onResolve: (
    options: { filter: RegExp },
    callback: () => { path: string }
  ) => void;
}

export const cloudflareShimPlugin = {
  name: "handoff-cloudflare-shim",
  setup(build: PluginBuilder): void {
    if (build.module) {
      try {
        build.module("cloudflare:workers", () => ({
          exports: { DurableObject },
          loader: "object",
        }));
        return;
      } catch {
        // Bun.build has module() but refuses it: resolve to the file instead.
      }
    }
    build.onResolve({ filter: CLOUDFLARE_WORKERS }, () => ({ path: SHIM }));
  },
};

let registered = false;

/** Registers the plugin with the running Bun (once). */
export const registerCloudflareShim = (): void => {
  const bun = (globalThis as { Bun?: { plugin: (p: unknown) => void } }).Bun;
  if (registered || !bun) {
    return;
  }
  bun.plugin(cloudflareShimPlugin);
  registered = true;
};
