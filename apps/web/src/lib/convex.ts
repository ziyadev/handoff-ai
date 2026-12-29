import { env } from "@handoff/env/web-client";
import { isPhoneCompanion } from "#/lib/phone.ts";

// Validated by @handoff/env (required since auth runs through Convex).
// Set in apps/web/.env.local, see apps/web/.env.example.
export const convexUrl: string = env.VITE_CONVEX_URL;

/**
 * Where this page's Convex client connects. On a paired phone the desktop's
 * phone gateway serves the app and forwards Convex on the same origin
 * (apps/desktop/host/src/phone-gateway.ts): 127.0.0.1 would be the phone.
 */
export const clientConvexUrl = (): string =>
  isPhoneCompanion() ? window.location.origin : convexUrl;
