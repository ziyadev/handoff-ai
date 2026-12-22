import { convexBetterAuthReactStart } from "@convex-dev/better-auth/react-start";
import { env } from "@handoff/env/web-server";

/** A cached token with less time left than this is replaced with a new one. */
const MIN_TOKEN_LIFE_SECONDS = 60;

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
  // Better Auth keeps the 15-minute Convex token in a cookie; reading it there
  // saves a round trip to Convex before every page load. Signing in or out
  // replaces or clears that cookie. The active workspace isn't in the token
  // (queries read it from the session row), so switching needs no new one. A
  // session revoked elsewhere is caught in routes/_app.tsx.
  jwtCache: {
    enabled: true,
    // Added to the token's expiry, so negative: renew early, never late.
    expirationToleranceSeconds: -MIN_TOKEN_LIFE_SECONDS,
    // The helpers retry with a new token unless this returns true.
    isAuthError: () => false,
  },
});
