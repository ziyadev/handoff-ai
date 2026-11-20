import type { ClaudeHome } from "./claude-home.ts";
import type { LoginSession } from "./login-session.ts";
import type { UserVault } from "./vault.ts";

/**
 * Worker bindings, declared by hand to mirror `env` in `alchemy.run.ts`.
 * (`Cloudflare.InferEnv<typeof Worker>` recurses forever once Durable Objects
 * call each other through their stubs.)
 */
export interface Env {
  CLAUDE_HOME: DurableObjectNamespace<ClaudeHome>;
  /** Encrypted per-user Claude home archives (`home-store.ts`). */
  CLAUDE_HOMES: R2Bucket;
  CONVEX_SITE_URL: string;
  CRED_KEY: string;
  LOGIN: DurableObjectNamespace<LoginSession>;
  SERVICE_SECRET: string;
  VAULT: DurableObjectNamespace<UserVault>;
}
