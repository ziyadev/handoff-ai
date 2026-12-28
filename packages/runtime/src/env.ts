import type { BrowserTurn } from "./browser-spec.ts";
import type { LoginSession } from "./login-session.ts";
import type { RepoPrep } from "./repo-prep.ts";
import type { TaskRunner } from "./runner.ts";
import type { HostLogins, RunHarnessId } from "./types.ts";
import type { UserVault } from "./vault.ts";

/**
 * Worker bindings, declared by hand to mirror `env` in `alchemy.run.ts`.
 * (`Cloudflare.InferEnv<typeof Worker>` recurses forever once Durable Objects
 * call each other through their stubs.)
 */
/** The local runtime's browser (local/browser.ts BrowserService). */
export interface BrowserBinding {
  /** The bearer token in `turn`'s server (redacted from transcripts). */
  readonly secret: string;
  turn: (harnessId: RunHarnessId, plan: boolean) => BrowserTurn;
}

export interface Env {
  /**
   * Local runtime only: the Handoff browser runs of a role that may use it
   * get (docs/browser.md). The Cloudflare Worker has none.
   */
  BROWSER?: BrowserBinding;
  /** Legacy Claude home archives; only ever deleted (`legacy-home.ts`). */
  CLAUDE_HOMES: R2Bucket;
  CONVEX_SITE_URL: string;
  CRED_KEY: string;
  /** Set with `HOST_LOGINS` (`local/host-logins.ts`). */
  HOST_LOGIN_PROVIDER?: HostLogins;
  /**
   * Local runtime only: "1" = harnesses run on the logins already on the
   * user's computer (`HOST_LOGIN_PROVIDER`), not on vault credentials.
   */
  HOST_LOGINS?: string;
  LOGIN: DurableObjectNamespace<LoginSession>;
  /** One per repository: builds its sandbox snapshot (`repo-prep.ts`). */
  REPO_PREP: DurableObjectNamespace<RepoPrep>;
  /** Repository sandbox snapshots (`repo-snapshots/v1/...`). */
  REPO_SNAPSHOTS: R2Bucket;
  RUNNER: DurableObjectNamespace<TaskRunner>;
  SERVICE_SECRET: string;
  VAULT: DurableObjectNamespace<UserVault>;
}

/** The host-login provider when this runtime uses the computer's own logins. */
export const hostLoginsOf = (env: Env): HostLogins | undefined =>
  env.HOST_LOGINS === "1" ? env.HOST_LOGIN_PROVIDER : undefined;
