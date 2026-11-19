import { convexBetterAuthReactStart } from "@convex-dev/better-auth/react-start";
import { env } from "@handoff/env/web-server";

// Server-only helpers (web-server env carries the server-only marker).
// - handler: proxies /api/auth/* to the Convex site URL (routes/api/auth/$.ts)
// - getToken: Convex JWT for the current request's session cookie (or undefined)
// - fetchAuthQuery/Mutation/Action: call Convex as the user from server functions
export const {
  handler,
  getToken,
  fetchAuthQuery,
  fetchAuthMutation,
  fetchAuthAction,
} = convexBetterAuthReactStart({
  convexUrl: env.VITE_CONVEX_URL,
  convexSiteUrl: env.VITE_CONVEX_SITE_URL,
});
