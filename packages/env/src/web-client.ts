import { createEnv } from "@t3-oss/env-core";
import { clientPrefix, webClientSchema } from "./schema.ts";

/**
 * Public env for apps/web, safe to import anywhere (components, loaders, server code).
 * Values come from apps/web/.env.local and are inlined by Vite at build time.
 */
export const env = createEnv({
  clientPrefix,
  client: webClientSchema,
  server: {},
  // Explicit keys (not a spread of import.meta.env) so Vite only inlines what we use.
  runtimeEnv: {
    VITE_CONVEX_URL: import.meta.env.VITE_CONVEX_URL,
    VITE_CONVEX_SITE_URL: import.meta.env.VITE_CONVEX_SITE_URL,
    VITE_SITE_URL: import.meta.env.VITE_SITE_URL,
  },
  emptyStringAsUndefined: true,
});
