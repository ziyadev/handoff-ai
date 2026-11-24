import {
  clientPrefix,
  webClientSchema,
  webServerSchema,
} from "@handoff/env/schema";
import { createEnv } from "@t3-oss/env-core";
import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig, loadEnv } from "vite";

/**
 * Set by Alchemy (`alchemy.run.ts`, `Cloudflare.Website.Vite`) while it
 * builds the Cloudflare Worker: it injects its own Cloudflare Vite plugin,
 * which builds TanStack Start's SSR environment as the Worker bundle. Nitro
 * must stand down then; everywhere else (`vite dev`, a plain `vite build`)
 * the Nitro `bun` server is used as before.
 */
const isAlchemyCloudflareBuild =
  process.env.ALCHEMY_CLOUDFLARE_VITE_INJECTED === "1";

const config = defineConfig(({ mode }) => {
  // Fail fast on missing/invalid env before dev/build starts. import.meta.env
  // isn't populated at config time, so validate what Vite will load (.env,
  // .env.local, .env.[mode]...) plus the process env. SKIP_ENV_VALIDATION=1
  // skips it (e.g. CI lint jobs without env).
  if (!process.env.SKIP_ENV_VALIDATION) {
    createEnv({
      clientPrefix,
      client: webClientSchema,
      server: webServerSchema,
      isServer: true,
      runtimeEnv: { ...loadEnv(mode, process.cwd(), ""), ...process.env },
      emptyStringAsUndefined: true,
    });
  }

  return {
    resolve: { tsconfigPaths: true },
    // Required by @convex-dev/better-auth (TanStack Start guide).
    ssr: { noExternal: ["@convex-dev/better-auth"] },
    plugins: [
      devtools(),
      // https://tanstack.com/start/latest/docs/framework/react/guide/hosting#bun
      isAlchemyCloudflareBuild ? null : nitro({ preset: "bun" }),
      tailwindcss(),
      tanstackStart(),
      viteReact(),
    ],
  };
});

export default config;
