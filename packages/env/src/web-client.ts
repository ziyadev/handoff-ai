// Public env for apps/web, safe to import anywhere (components, loaders, server
// code). Values come from apps/web/.env.local and are inlined by Vite at build
// time. The full zod schema (schema.ts) checks them when dev or a build starts
// (apps/web/vite.config.ts) and again on the server (web-server.ts); here, in
// every page's first bundle, a small check catches a build that skipped it.

const requireUrl = (name: string, value: string | undefined): string => {
  if (!(value && URL.canParse(value))) {
    throw new Error(
      `Invalid environment variable ${name}: expected a URL, got ${value ? `"${value}"` : "nothing"}. Set it in apps/web/.env.local (see apps/web/.env.example).`
    );
  }
  return value;
};

export const env = {
  VITE_CONVEX_URL: requireUrl(
    "VITE_CONVEX_URL",
    import.meta.env.VITE_CONVEX_URL
  ),
  VITE_CONVEX_SITE_URL: requireUrl(
    "VITE_CONVEX_SITE_URL",
    import.meta.env.VITE_CONVEX_SITE_URL
  ),
  VITE_SITE_URL: requireUrl(
    "VITE_SITE_URL",
    import.meta.env.VITE_SITE_URL || "http://localhost:4000"
  ),
} as const;
