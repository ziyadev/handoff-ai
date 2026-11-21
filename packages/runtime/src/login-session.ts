/**
 * `LoginSession` Durable Object, one per login attempt (`attemptId`, the
 * Convex `harnessLoginAttempts` id). Owns the attempt row, the expiry alarm
 * and the Worker -> Convex callbacks.
 *
 * Both drivers run in this DO's own throwaway container, destroyed when the
 * attempt ends:
 *
 * - Claude: drives `claude setup-token` in a PTY (paste `<code>#<state>`),
 *   captures the 1-year token it prints, encrypts it into `UserVault` at
 *   once (never logged, never sent to Convex). Single-token model, see
 *   docs/harness-auth-plan.md.
 * - Claude, `mode: "remote-control"` (what Convex always asks for now):
 *   drives `claude auth login --claudeai` the same way and stores the full
 *   claude.ai login it writes (`claudeAiOauth`) as the user's one Claude
 *   credential (`claude-code`), for worker turns and Remote Control alike
 *   (claude-credential.ts). It replaces a legacy setup-token and the
 *   earlier separate Remote Control entry.
 * - Codex (parked, unreachable: the Worker refuses Codex logins): runs
 *   `codex app-server`, encrypts the resulting `auth.json` into `UserVault`.
 *
 * The instance named `codexProbeName(owner)` instead runs that user's Codex
 * connection tests (`testCodex`; parked too).
 */
import { DurableObject } from "cloudflare:workers";
import { sendCallback } from "./callback.ts";
import { ClaudeLogin, normalizePasteCode } from "./claude.ts";
import type { LoginOutcome } from "./codex.ts";
import { CodexLogin, codexError, parseCodexAuth } from "./codex.ts";
import { probeCodex } from "./codex-probe.ts";
import { storeToken } from "./connections.ts";
import { ensureStarted, getContainer, holdInMemory } from "./container.ts";
import type { Env } from "./env.ts";
import { deleteLegacyClaudeHome } from "./legacy-home.ts";
import { probeError } from "./probe.ts";
import { logWarning } from "./redact.ts";
import { parseClaudeCredentials } from "./remote-control-spec.ts";
import type {
  Account,
  ApiError,
  Attempt,
  AttemptStatus,
  ConnectionTest,
  HarnessId,
  LoginMode,
  Owner,
  Result,
} from "./types.ts";
import {
  errorMessage,
  fail,
  isTerminal,
  ok,
  REMOTE_CONTROL_PROVIDER,
  userKey,
} from "./types.ts";

const LOGIN_TTL_MS = 15 * 60 * 1000;
const TICK_MS = 30_000;

interface Stored {
  attempt: Attempt;
  owner: Owner;
}

interface AttemptRow extends Record<string, SqlStorageValue> {
  attempt: string;
  organization_id: string;
  user_id: string;
}

const sameOwner = (a: Owner, b: Owner): boolean =>
  a.organizationId === b.organizationId && a.userId === b.userId;

const modeOf = (attempt: Pick<Attempt, "mode">): LoginMode =>
  attempt.mode ?? "setup-token";

/** The vault lock an attempt holds: one login per user + harness + mode. */
const lockOf = (attempt: Pick<Attempt, "harnessId" | "mode">): string =>
  modeOf(attempt) === "remote-control"
    ? REMOTE_CONTROL_PROVIDER
    : attempt.harnessId;

const internalError = (message: string): ApiError => ({
  code: "internal",
  message,
});

const invalidCode = (message: string): ApiError => ({
  code: "invalid_code",
  message,
});

type ClaudeSubmit =
  | { kind: "connected"; account?: Account }
  | { kind: "retry"; error: ApiError; authorizeUrl: string }
  | { kind: "failed"; error: ApiError };

export class LoginSession extends DurableObject<Env> {
  /** Live `codex app-server` for this attempt (memory only). */
  private codex?: CodexLogin;
  /** Live `claude setup-token` PTY for this attempt (memory only). */
  private claude?: ClaudeLogin;
  private callbacks: Promise<void> = Promise.resolve();
  /** Codex probes queue here: one `auth.json` stream per user. */
  private probes: Promise<unknown> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS attempt (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        organization_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        status TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        attempt TEXT NOT NULL
      );
    `);
  }

  async start(
    owner: Owner,
    harnessId: HarnessId,
    attemptId: string,
    mode: LoginMode = "setup-token"
  ): Promise<Result<Attempt>> {
    const existing = this.load();
    if (existing) {
      const sameRequest =
        sameOwner(existing.owner, owner) &&
        existing.attempt.harnessId === harnessId &&
        modeOf(existing.attempt) === mode;
      return sameRequest
        ? ok(existing.attempt)
        : fail(409, "invalid_state", "This attemptId is already in use.");
    }
    const expiresAt = Date.now() + LOGIN_TTL_MS;
    const modeField = mode === "remote-control" ? { mode } : {};
    const acquired = await this.vault(owner).acquireLogin(
      lockOf({ harnessId, ...modeField }),
      attemptId,
      expiresAt
    );
    if (!acquired) {
      return fail(409, "busy", "Another login for this harness is running.");
    }
    this.save(owner, {
      attemptId,
      harnessId,
      status: "starting",
      expiresAt,
      ...modeField,
    });
    await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
    try {
      return ok(
        harnessId === "codex"
          ? await this.startCodex()
          : await this.startClaude(mode)
      );
    } catch (error) {
      logWarning(`${harnessId} login start failed:`, errorMessage(error));
      const apiError =
        harnessId === "codex"
          ? codexError(errorMessage(error))
          : internalError("Could not start Claude login.");
      return ok(await this.finish("error", { error: apiError }));
    }
  }

  get(): Result<Attempt> {
    const stored = this.load();
    return stored
      ? ok(stored.attempt)
      : fail(404, "not_found", "Unknown login attempt.");
  }

  async submitCode(owner: Owner, code: string): Promise<Result<Attempt>> {
    const stored = this.load();
    if (!(stored && sameOwner(stored.owner, owner))) {
      return fail(404, "not_found", "Unknown login attempt.");
    }
    const { attempt } = stored;
    if (attempt.harnessId !== "claude-code") {
      return fail(400, "bad_request", "Only Claude logins take a code.");
    }
    if (attempt.status !== "awaiting-user") {
      return fail(409, "invalid_state", `The login is ${attempt.status}.`);
    }
    const pasted = normalizePasteCode(code);
    if (!pasted) {
      return ok(
        this.update({
          error: {
            code: "invalid_code",
            message: "Paste the full code, including the # part.",
          },
        })
      );
    }
    this.update({ status: "verifying", error: undefined });
    const result =
      modeOf(attempt) === "remote-control"
        ? await this.pasteRemoteControlCode(owner, pasted)
        : await this.pasteClaudeCode(owner, pasted);
    if (this.load()?.attempt.status !== "verifying") {
      return this.get(); // Cancelled or expired meanwhile.
    }
    if (result.kind === "connected") {
      return ok(
        await this.finish("connected", { account: result.account ?? {} })
      );
    }
    if (result.kind === "retry") {
      return ok(
        this.update({
          status: "awaiting-user",
          authorizeUrl: result.authorizeUrl,
          error: result.error,
        })
      );
    }
    return ok(await this.finish("error", { error: result.error }));
  }

  async cancel(owner: Owner): Promise<Result<Attempt>> {
    const stored = this.load();
    if (!(stored && sameOwner(stored.owner, owner))) {
      return fail(404, "not_found", "Unknown login attempt.");
    }
    return ok(await this.finish("cancelled", { error: undefined }));
  }

  /** `POST /connection/test` for Codex (see `codex-probe.ts`). */
  testCodex(owner: Owner): Promise<ConnectionTest> {
    const run = this.probes.then(async () => {
      const started = Date.now();
      try {
        return await probeCodex(
          getContainer(this.ctx),
          this.vault(owner),
          owner
        );
      } catch (error) {
        logWarning("codex probe failed:", errorMessage(error));
        return {
          ok: false,
          durationMs: Date.now() - started,
          error: probeError("internal"),
        };
      }
    });
    this.probes = run.catch(() => undefined);
    return run;
  }

  override async alarm(): Promise<void> {
    const stored = this.load();
    if (!stored || isTerminal(stored.attempt.status)) {
      return;
    }
    const now = Date.now();
    if (now >= stored.attempt.expiresAt) {
      await this.finish("expired", {
        error: { code: "timeout", message: "The login expired. Try again." },
      });
      return;
    }
    if (!this.isAlive(stored)) {
      await this.finish("error", {
        error: internalError("The login was interrupted. Try again."),
      });
      return;
    }
    await this.ctx.storage.setAlarm(
      Math.min(now + TICK_MS, stored.attempt.expiresAt)
    );
  }

  private async startCodex(): Promise<Attempt> {
    const container = getContainer(this.ctx);
    await ensureStarted(container);
    holdInMemory(container);
    this.codex = await CodexLogin.spawn(container);
    const code = await this.codex.startDeviceCode((outcome) => {
      this.onCodexComplete(outcome).catch((error) =>
        logWarning("codex completion failed:", errorMessage(error))
      );
    });
    return this.update({
      status: "awaiting-user",
      verificationUrl: code.verificationUrl,
      userCode: code.userCode,
    });
  }

  private async onCodexComplete(outcome: LoginOutcome): Promise<void> {
    const stored = this.load();
    if (!stored || isTerminal(stored.attempt.status)) {
      return;
    }
    if (!outcome.success) {
      await this.finish("error", { error: codexError(outcome.error) });
      return;
    }
    this.update({ status: "verifying", error: undefined });
    try {
      const driver = this.codex;
      const confirmed = await driver?.readAccount();
      if (!(driver && confirmed)) {
        throw new Error("account/read reports no ChatGPT account.");
      }
      const authJson = await driver.readAuthFile();
      const identity = parseCodexAuth(authJson);
      const account = {
        email: identity.email ?? confirmed.email,
        plan: identity.plan ?? confirmed.plan,
      };
      await this.vault(stored.owner).storeCredential(
        stored.owner,
        "codex",
        authJson,
        { account, accountId: identity.accountId }
      );
      await this.finish("connected", { account });
    } catch (error) {
      logWarning("codex verify failed:", errorMessage(error));
      await this.finish("error", {
        error: internalError("Could not save the Codex login."),
      });
    }
  }

  private async spawnClaude(mode: LoginMode): Promise<string> {
    this.claude?.close();
    const container = getContainer(this.ctx);
    await ensureStarted(container);
    holdInMemory(container);
    this.claude = await ClaudeLogin.spawn(container, mode);
    return this.claude.authorizeUrl;
  }

  private async startClaude(mode: LoginMode): Promise<Attempt> {
    const authorizeUrl = await this.spawnClaude(mode);
    return this.update({ status: "awaiting-user", authorizeUrl });
  }

  /**
   * Remote Control login: pastes the code into `claude auth login`, then
   * stores the `claudeAiOauth` it wrote (encrypted, its own vault entry).
   * Only the verdict and plan/expiry metadata leave this method.
   */
  private async pasteRemoteControlCode(
    owner: Owner,
    code: string
  ): Promise<ClaudeSubmit> {
    const driver = this.claude;
    if (!driver?.alive) {
      return {
        kind: "failed",
        error: internalError("The sign-in process is gone. Start again."),
      };
    }
    try {
      const outcome = await driver.submitAuthLogin(code);
      if (outcome.kind === "incomplete") {
        return {
          kind: "retry",
          error: invalidCode("Paste the full code, including the # part."),
          authorizeUrl: driver.authorizeUrl,
        };
      }
      if (outcome.kind === "timeout") {
        return {
          kind: "failed",
          error: { code: "timeout", message: "Claude did not answer in time." },
        };
      }
      if (outcome.kind === "rejected") {
        const authorizeUrl = await this.spawnClaude("remote-control");
        return {
          kind: "retry",
          error: invalidCode(`Claude rejected the code: ${outcome.reason}`),
          authorizeUrl,
        };
      }
      const check = parseClaudeCredentials(await driver.takeCredentialsFile());
      if (!check.ok) {
        return { kind: "failed", error: internalError(check.reason) };
      }
      const account: Account = {
        credentialKind: "full",
        ...(check.meta.subscriptionType
          ? { plan: check.meta.subscriptionType }
          : {}),
        ...(check.meta.expiresAt === undefined
          ? {}
          : { expiresAt: check.meta.expiresAt }),
      };
      const vault = this.vault(owner);
      await vault.storeCredential(owner, "claude-code", check.plaintext, {
        account,
      });
      await vault.deleteCredential(REMOTE_CONTROL_PROVIDER);
      await deleteLegacyClaudeHome(this.env, owner);
      return { kind: "connected", account };
    } catch (error) {
      logWarning("claude remote-control login failed:", errorMessage(error));
      return {
        kind: "failed",
        error: internalError("Claude sign-in failed."),
      };
    }
  }

  /**
   * Pastes the code into the same PTY. On success the token goes straight
   * into the vault; only the verdict leaves this method.
   */
  private async pasteClaudeCode(
    owner: Owner,
    code: string
  ): Promise<ClaudeSubmit> {
    const driver = this.claude;
    if (!driver?.alive) {
      return {
        kind: "failed",
        error: internalError("The sign-in process is gone. Start again."),
      };
    }
    try {
      const outcome = await driver.submit(code);
      if (outcome.kind === "ok") {
        await storeToken(this.env, owner, "claude-code", outcome.token);
        return { kind: "connected" };
      }
      if (outcome.kind === "incomplete") {
        return {
          kind: "retry",
          error: invalidCode("Paste the full code, including the # part."),
          authorizeUrl: driver.authorizeUrl,
        };
      }
      if (outcome.kind === "timeout") {
        return {
          kind: "failed",
          error: { code: "timeout", message: "Claude did not answer in time." },
        };
      }
      // PKCE state is per process: a retry needs a fresh `setup-token`
      // and a new authorize URL.
      const authorizeUrl = await this.spawnClaude("setup-token");
      return {
        kind: "retry",
        error: invalidCode(`Claude rejected the code: ${outcome.reason}`),
        authorizeUrl,
      };
    } catch (error) {
      logWarning("claude submit failed:", errorMessage(error));
      return {
        kind: "failed",
        error: internalError("Claude sign-in failed."),
      };
    }
  }

  /** False when this instance lost the live process (e.g. a restart). */
  private isAlive({ attempt }: Stored): boolean {
    if (attempt.status === "starting") {
      return true;
    }
    if (attempt.harnessId === "codex") {
      return this.codex !== undefined;
    }
    if (attempt.status !== "awaiting-user") {
      return true;
    }
    return this.claude?.alive === true;
  }

  /** Moves to a terminal status once, then tears everything down. */
  private async finish(
    status: AttemptStatus,
    patch: Partial<Attempt>
  ): Promise<Attempt> {
    const stored = this.load();
    if (!stored) {
      throw new Error("No attempt to finish.");
    }
    if (isTerminal(stored.attempt.status)) {
      return stored.attempt;
    }
    const attempt = this.update({ ...patch, status });
    await this.teardown(stored);
    return attempt;
  }

  private async teardown({ attempt, owner }: Stored): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    try {
      await this.vault(owner).releaseLogin(lockOf(attempt), attempt.attemptId);
      this.codex?.close();
      this.codex = undefined;
      this.claude?.close();
      this.claude = undefined;
      const container = getContainer(this.ctx);
      if (container.running) {
        await container.destroy();
      }
    } catch (error) {
      logWarning("login teardown failed:", errorMessage(error));
    }
  }

  private vault(owner: Owner) {
    return this.env.VAULT.getByName(userKey(owner));
  }

  private load(): Stored | undefined {
    const [row] = this.ctx.storage.sql
      .exec<AttemptRow>(
        "SELECT organization_id, user_id, attempt FROM attempt WHERE id = 1"
      )
      .toArray();
    if (!row) {
      return;
    }
    return {
      owner: { organizationId: row.organization_id, userId: row.user_id },
      attempt: JSON.parse(row.attempt) as Attempt,
    };
  }

  /** Persists the attempt and queues an ordered callback to Convex. */
  private save(owner: Owner, attempt: Attempt): Attempt {
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO attempt (id, organization_id, user_id, status, expires_at, attempt)
        VALUES (1, ?, ?, ?, ?, ?)`,
      owner.organizationId,
      owner.userId,
      attempt.status,
      attempt.expiresAt,
      JSON.stringify(attempt)
    );
    const config = {
      siteUrl: this.env.CONVEX_SITE_URL,
      secret: this.env.SERVICE_SECRET,
    };
    this.callbacks = this.callbacks.then(() =>
      sendCallback(config, owner, attempt)
    );
    return attempt;
  }

  private update(patch: Partial<Attempt>): Attempt {
    const stored = this.load();
    if (!stored) {
      throw new Error("No attempt to update.");
    }
    return this.save(stored.owner, { ...stored.attempt, ...patch });
  }
}
