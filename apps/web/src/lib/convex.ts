// `VITE_CONVEX_URL` comes from apps/web/.env.local (see apps/web/.env.example).
// It is optional so the app still renders before a backend is configured.
export const convexUrl: string | undefined =
  import.meta.env.VITE_CONVEX_URL || undefined;

export const isConvexConfigured = convexUrl !== undefined;
