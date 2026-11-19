// Start's import protection: importing this module from client code fails the
// production build (and is mocked with a warning in dev).
import "@tanstack/react-start/server-only";
import { createEnv } from "@t3-oss/env-core";
import { clientPrefix, webClientSchema, webServerSchema } from "./schema.ts";

/**
 * Server env for the TanStack Start server (server functions, server routes).
 * Includes the public VITE_* vars too, so server code can read everything from one place.
 */
export const env = createEnv({
  clientPrefix,
  client: webClientSchema,
  server: webServerSchema,
  isServer: true,
  runtimeEnv: {
    ...process.env,
    VITE_CONVEX_URL: import.meta.env.VITE_CONVEX_URL,
    VITE_CONVEX_SITE_URL: import.meta.env.VITE_CONVEX_SITE_URL,
  },
  emptyStringAsUndefined: true,
});
