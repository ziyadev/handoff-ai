/**
 * `ClaudeHome` Durable Object, one per `${organizationId}:${userId}`: the
 * user's harness container. `claude auth login` writes its credentials into
 * `/home/claude` inside it; we never read them.
 *
 * Persistence: the container's disk is ephemeral (restart, inactivity
 * timeout, deploy, local reload), so the CLI home is archived inside the
 * container after a successful login and after every run (token refreshes
 * rotate the file), encrypted, and kept in R2 (`home-store.ts`). Whenever a
 * fresh container starts, the archive is restored before any `claude` exec.
 * The archive is opaque bytes to us: never parsed, logged or sent to Convex.
 *
 * Every operation that touches the home runs through one per-user queue
 * (one Claude run at a time: parallel runs on one login race on refresh).
 */
import { DurableObject } from "cloudflare:workers";
import {
  archiveHome,
  ClaudeLogin,
  logout,
  probeClaude,
  readAuthStatus,
  restoreHome,
} from "./claude.ts";
import { ensureStarted, getContainer, holdInMemory } from "./container.ts";
import type { Env } from "./env.ts";
import { HomeStore } from "./home-store.ts";
import { notLoggedIn, probeError, probeResult, timedOut } from "./probe.ts";
import { logWarning } from "./redact.ts";
import type { Account, ApiError, ConnectionTest, Owner } from "./types.ts";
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
  private queue: Promise<unknown> = Promise.resolve();

  private get store(): HomeStore {
    return new HomeStore(this.env.CLAUDE_HOMES, this.env.CRED_KEY);
  }

  /** Runs `work` after everything queued before it (per user). */
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** The running container; a fresh one gets the saved home restored first. */
  private async container(owner: Owner): Promise<Container> {
    const container = getContainer(this.ctx);
    if (!container.running) {
      await ensureStarted(container);
      const archive = await this.store.load(owner);
      if (archive) {
        await restoreHome(container, archive);
      }
    }
    await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);
    return container;
  }

  /** Archives the home into R2 (after a login or a run). */
  private async saveHome(owner: Owner, container: Container): Promise<void> {
    const archive = await archiveHome(container);
    if (archive) {
      await this.store.save(owner, archive);
    }
  }

  /** Whether there is a login to look at without booting a container. */
  private async hasHome(owner: Owner): Promise<boolean> {
    return getContainer(this.ctx).running || (await this.store.has(owner));
  }

  /** Spawns `claude auth login` in a PTY; returns the authorize URL. */
  beginLogin(owner: Owner, attemptId: string): Promise<string> {
    return this.serial(() => this.spawnLogin(owner, attemptId));
  }

  private async spawnLogin(owner: Owner, attemptId: string): Promise<string> {
    this.endLogin();
    const container = await this.container(owner);
    holdInMemory(container);
    const driver = await ClaudeLogin.spawn(container);
    this.login = { attemptId, driver };
    return driver.authorizeUrl;
  }

  isLoginAlive(attemptId: string): boolean {
    return this.login?.attemptId === attemptId && this.login.driver.alive;
  }

  /** Pastes the code into the same PTY, then confirms with `auth status`. */
  submitCode(
    owner: Owner,
    attemptId: string,
    code: string
  ): Promise<SubmitResult> {
    return this.serial(() => this.pasteCode(owner, attemptId, code));
  }

  private async pasteCode(
    owner: Owner,
    attemptId: string,
    code: string
  ): Promise<SubmitResult> {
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
        const container = await this.container(owner);
        const status = await readAuthStatus(container);
        if (!status.loggedIn) {
          return {
            kind: "failed",
            error: { code: "internal", message: "Claude is not logged in." },
          };
        }
        await this.saveHome(owner, container);
        return { kind: "connected", account: status.account };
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
      const authorizeUrl = await this.spawnLogin(owner, attemptId);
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

  status(owner: Owner): Promise<{ connected: boolean; account?: Account }> {
    return this.serial(async () => {
      if (!(await this.hasHome(owner))) {
        return { connected: false };
      }
      const status = await readAuthStatus(await this.container(owner));
      return status.loggedIn
        ? { connected: true, account: status.account }
        : { connected: false };
    });
  }

  /**
   * `POST /connection/test`: a tiny real prompt through the user's own
   * login, then the (possibly refreshed) home is saved again. Boots a
   * container only when a saved home exists.
   */
  test(owner: Owner): Promise<ConnectionTest> {
    return this.serial(() => this.runProbe(owner));
  }

  private async runProbe(owner: Owner): Promise<ConnectionTest> {
    const started = Date.now();
    const elapsed = (): number => Date.now() - started;
    try {
      if (!(await this.hasHome(owner))) {
        return notLoggedIn(elapsed());
      }
      const container = await this.container(owner);
      const status = await readAuthStatus(container);
      if (!status.loggedIn) {
        return notLoggedIn(elapsed());
      }
      let outcome: Awaited<ReturnType<typeof probeClaude>>;
      try {
        outcome = await probeClaude(container);
      } finally {
        await this.saveHome(owner, container);
      }
      return outcome === "timeout"
        ? timedOut(elapsed(), status.account)
        : probeResult(outcome, elapsed(), status.account);
    } catch (error) {
      logWarning("claude probe failed:", errorMessage(error));
      return {
        ok: false,
        durationMs: elapsed(),
        error: probeError("internal"),
      };
    }
  }

  /**
   * Stops the container without saving (like a crash, eviction or deploy).
   * The next use restores the saved home. Used by `/connection/restart`.
   */
  restart(): Promise<void> {
    return this.serial(async () => {
      this.endLogin();
      const container = getContainer(this.ctx);
      if (container.running) {
        await container.destroy();
      }
    });
  }

  /** Logs Claude out, deletes the saved home and the container. */
  disconnect(owner: Owner): Promise<void> {
    return this.serial(async () => {
      this.endLogin();
      await this.store.delete(owner);
      const container = getContainer(this.ctx);
      if (container.running) {
        await logout(container).catch((error: unknown) =>
          logWarning("claude logout failed:", errorMessage(error))
        );
        await container.destroy();
      }
    });
  }
}
