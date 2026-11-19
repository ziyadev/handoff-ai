import { env } from "@handoff/env/web-client";

// Validated by @handoff/env (required since auth runs through Convex).
// Set in apps/web/.env.local, see apps/web/.env.example.
export const convexUrl: string = env.VITE_CONVEX_URL;
