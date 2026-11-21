import type { LoginSession } from "./login-session.ts";
import type { TaskRunner } from "./runner.ts";
import type { UserVault } from "./vault.ts";

/**
 * Worker bindings, declared by hand to mirror `env` in `alchemy.run.ts`.
 * (`Cloudflare.InferEnv<typeof Worker>` recurses forever once Durable Objects
 * call each other through their stubs.)
 */
export interface Env {
  /** Legacy Claude home archives; only ever deleted (`legacy-home.ts`). */
  CLAUDE_HOMES: R2Bucket;
  CONVEX_SITE_URL: string;
  CRED_KEY: string;
  LOGIN: DurableObjectNamespace<LoginSession>;
  RUNNER: DurableObjectNamespace<TaskRunner>;
  SERVICE_SECRET: string;
  VAULT: DurableObjectNamespace<UserVault>;
}
