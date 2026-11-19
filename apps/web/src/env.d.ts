/// <reference types="vite/client" />

// Don't read import.meta.env / process.env directly; import validated values
// from `@handoff/env/web-client` (anywhere) or `@handoff/env/web-server`
// (server-only code). Schemas live in packages/env/src/schema.ts.
interface ImportMetaEnv {
  readonly VITE_CONVEX_SITE_URL?: string;
  readonly VITE_CONVEX_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
