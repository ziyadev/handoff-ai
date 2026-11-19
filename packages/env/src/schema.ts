import { z } from "zod";

// Plain zod shapes, shared by the runtime env modules and by
// apps/web/vite.config.ts (which validates with Vite's `loadEnv` at dev/build
// start, before any app code runs).

/** Public vars. Must start with `VITE_`; Vite inlines them into the client AND server bundles at build time. */
export const webClientSchema = {
  /** Convex client URL, e.g. https://<deployment>.convex.cloud (= CONVEX_URL in packages/backend/.env.local). */
  VITE_CONVEX_URL: z.url(),
  /** Convex HTTP actions URL, e.g. https://<deployment>.convex.site (= CONVEX_SITE_URL). The TanStack Start server proxies /api/auth/* here. */
  VITE_CONVEX_SITE_URL: z.url(),
};

/** Server-only vars read by the TanStack Start server (Nitro) via `process.env`. Never prefix these with `VITE_`. */
export const webServerSchema = {
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
};

export const clientPrefix = "VITE_";
