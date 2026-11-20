/**
 * `ClaudeHome` Durable Object, one per `${organizationId}:${userId}`: the
 * user's long-lived harness container. `claude auth login` writes its
 * credentials into `/home/claude` inside it; we never read them.
 *
 * Phase 1 persistence: the container is kept alive with the maximum
 * inactivity timeout (6h, refreshed on every use). When it stops, the disk
 * and the login are gone and status reports "not connected". Follow-up:
 * snapshot the home to R2 / a container directory snapshot.
 */
import { DurableObject } from "cloudflare:workers";
import { ClaudeLogin, logout, readAuthStatus } from "./claude.ts";
import { ensureStarted, getContainer, holdInMemory } from "./container.ts";
import type { Env } from "./env.ts";
import { logWarning } from "./redact.ts";
import type { Account, ApiError } from "./types.ts";
import { errorMessage } from "./types.ts";

const INACTIVITY_TIMEOUT_MS = 6 * 60 * 60 * 1000;

export type SubmitResult =
  | { kind: "connected"; account?: Account }
  | { kind: "retry"; error: ApiError; authorizeUrl: string }
  | { kind: "failed"; error: ApiError };

const invalidCode = (message: string): ApiError => ({
  code: "invalid_code",
  message,
});

export class ClaudeHome extends DurableObject<Env> {
  private login?: { attemptId: string; driver: ClaudeLogin };

  private async container(): Promise<Container> {
    const container = getContainer(this.ctx);
    await ensureStarted(container);
    await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);
    return container;
  }

  /** Spawns `claude auth login` in a PTY; returns the authorize URL. */
  async beginLogin(attemptId: string): Promise<string> {
    this.endLogin();
    const container = await this.container();
    holdInMemory(container);
    const driver = await ClaudeLogin.spawn(container);
    this.login = { attemptId, driver };
    return driver.authorizeUrl;
  }

  isLoginAlive(attemptId: string): boolean {
    return this.login?.attemptId === attemptId && this.login.driver.alive;
  }

  /** Pastes the code into the same PTY, then confirms with `auth status`. */
  async submitCode(attemptId: string, code: string): Promise<SubmitResult> {
    const { login } = this;
    if (login?.attemptId !== attemptId || !login.driver.alive) {
      return {
        kind: "failed",
        error: { code: "internal", message: "The login process is gone." },
      };
    }
    try {
      const outcome = await login.driver.submit(code);
      if (outcome.kind === "ok") {
        this.endLogin();
        const status = await readAuthStatus(await this.container());
        return status.loggedIn
          ? { kind: "connected", account: status.account }
          : {
              kind: "failed",
              error: { code: "internal", message: "Claude is not logged in." },
            };
      }
      if (outcome.kind === "incomplete") {
        return {
          kind: "retry",
          error: invalidCode("Paste the full code, including the # part."),
          authorizeUrl: login.driver.authorizeUrl,
        };
      }
      if (outcome.kind === "timeout") {
        this.endLogin();
        return {
          kind: "failed",
          error: { code: "timeout", message: "Claude did not answer in time." },
        };
      }
      // The CLI exits on a rejected code; PKCE state is per process, so a
      // retry needs a fresh `auth login` and a new authorize URL.
      const authorizeUrl = await this.beginLogin(attemptId);
      return {
        kind: "retry",
        error: invalidCode(`Claude rejected the code: ${outcome.reason}`),
        authorizeUrl,
      };
    } catch (error) {
      logWarning("claude submit failed:", errorMessage(error));
      this.endLogin();
      return {
        kind: "failed",
        error: { code: "internal", message: "Claude login failed." },
      };
    }
  }

  /** Kills the PTY (only the given attempt's, when an id is passed). */
  endLogin(attemptId?: string): void {
    if (!this.login || (attemptId && this.login.attemptId !== attemptId)) {
      return;
    }
    this.login.driver.close();
    this.login = undefined;
  }

  async status(): Promise<{ connected: boolean; account?: Account }> {
    const container = getContainer(this.ctx);
    if (!container.running) {
      return { connected: false };
    }
    const status = await readAuthStatus(await this.container());
    return status.loggedIn
      ? { connected: true, account: status.account }
      : { connected: false };
  }

  /** Logs Claude out inside the user's home. */
  async disconnect(): Promise<void> {
    this.endLogin();
    const container = getContainer(this.ctx);
    if (container.running) {
      await logout(container);
    }
  }
}
