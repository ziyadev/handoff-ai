/**
 * `RepoPrep` Durable Object, one per repository (`repoPrepName`). Builds the
 * reusable environment for a repo in its own container: clone, run the
 * install command, stream a zstd tar of `/home/agent` (see
 * `repo-prep-spec.ts` for the format) into R2, then destroy the container.
 * Only the newest ready snapshot is kept. Progress goes to Convex through
 * `/harness/callback` (`kind: "repo-prep"`).
 *
 * The run lives in memory after `start` returns; SQLite holds its state and
 * a 30 s alarm fails it when the in-memory run is gone (the Worker restarted
 * or was redeployed, e.g. an `alchemy dev` rebuild on a source change) or the
 * overall deadline passes.
 */
import { DurableObject } from "cloudflare:workers";
import { postCallback } from "./callback.ts";
import {
  ensureStarted,
  getContainer,
  holdInMemory,
  readTail,
  runStreaming,
  runWithTimeout,
} from "./container.ts";
import type { Env } from "./env.ts";
import type { StagedUpload } from "./multipart.ts";
import { deletePrefix, stageMultipartUpload } from "./multipart.ts";
import { logWarning } from "./redact.ts";
import type {
  PrepCallback,
  PrepInput,
  PrepStatus,
  PrepStep,
  RepoRef,
} from "./repo-prep-spec.ts";
import {
  cleanLog,
  cloneCommand,
  fitCallback,
  gitAuthEnv,
  gitAuthHeader,
  installCommandSpec,
  MAX_ERROR,
  MAX_LOG_TAIL,
  PrepFailure,
  prepStopped,
  resetCommand,
  revParseCommand,
  secretsOf,
  snapshotCommand,
  snapshotKey,
  snapshotPrefix,
  WORKDIR,
} from "./repo-prep-spec.ts";
import type { Result } from "./types.ts";
import { errorMessage, fail, ok } from "./types.ts";

const TICK_MS = 30_000;
const DEADLINE_MS = 45 * 60 * 1000;
const RESET_TIMEOUT_MS = 60_000;
const CLONE_TIMEOUT_MS = 5 * 60 * 1000;
const REV_PARSE_TIMEOUT_MS = 30_000;
const INSTALL_TIMEOUT_MS = 20 * 60 * 1000;
const SNAPSHOT_TIMEOUT_MS = 15 * 60 * 1000;
/** How long cancel / a new start waits for a stopped run to wind down. */
const SETTLE_MS = 20_000;
/** Raw output kept before redaction (more than the tail, see `cleanLog`). */
const RAW_TAIL_CHARS = 32_000;
const COMMIT_SHA = /^[0-9a-f]{40,64}$/u;
const minutes = (ms: number): number => Math.round(ms / 60_000);
const INTERRUPTED =
  "Prep was interrupted: the runtime restarted while it ran. Try again.";
const OVERDUE = `Prep didn't finish within ${minutes(DEADLINE_MS)} minutes.`;

interface PrepState {
  commitSha?: string;
  deadline: number;
  durationMs?: number;
  error?: string;
  finishedAt?: number;
  logTail?: string;
  prepId: string;
  sizeBytes?: number;
  snapshotKey?: string;
  startedAt: number;
  status: PrepStatus;
  step?: PrepStep;
}

interface Stored {
  ref: RepoRef;
  state: PrepState;
}

interface PrepRow extends Record<string, SqlStorageValue> {
  organization_id: string;
  repository_id: string;
  state: string;
  user_id: string;
}

export interface PrepStarted {
  prepId: string;
  status: PrepStatus;
}

export type PrepStatusView =
  | { status: "idle" }
  | {
      commitSha?: string;
      error?: string;
      finishedAt?: number;
      prepId: string;
      sizeBytes?: number;
      snapshotKey?: string;
      startedAt: number;
      status: PrepStatus;
      step?: PrepStep;
    };

interface ActiveRun {
  controller: AbortController;
  prepId: string;
  promise: Promise<void>;
}

const settle = (promise: Promise<unknown>, ms: number): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    promise.finally(() => {
      clearTimeout(timer);
      resolve();
    });
  });

export class RepoPrep extends DurableObject<Env> {
  private active?: ActiveRun;
  private callbacks: Promise<void> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ensureSchema();
  }

  async start(input: PrepInput): Promise<Result<PrepStarted>> {
    const existing = this.load();
    if (existing?.state.prepId === input.prepId) {
      return ok({ prepId: input.prepId, status: existing.state.status });
    }
    if (existing?.state.status === "building") {
      return fail(409, "busy", "This repository is already being prepared.");
    }
    if (this.active) {
      // A stopped run still winding down must not tear down the new one.
      await settle(this.active.promise, SETTLE_MS);
    }
    const ref: RepoRef = {
      organizationId: input.organizationId,
      userId: input.userId,
      repositoryId: input.repositoryId,
    };
    const startedAt = Date.now();
    this.save(ref, {
      prepId: input.prepId,
      status: "building",
      step: "starting",
      startedAt,
      deadline: startedAt + DEADLINE_MS,
    });
    await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
    const controller = new AbortController();
    const run: ActiveRun = {
      controller,
      prepId: input.prepId,
      promise: Promise.resolve(),
    };
    this.active = run;
    run.promise = this.run(input, run);
    this.ctx.waitUntil(run.promise);
    return ok({ prepId: input.prepId, status: "building" });
  }

  status(): PrepStatusView {
    const stored = this.load();
    if (!stored) {
      return { status: "idle" };
    }
    const { state } = stored;
    return {
      prepId: state.prepId,
      status: state.status,
      step: state.step,
      commitSha: state.commitSha,
      snapshotKey: state.snapshotKey,
      sizeBytes: state.sizeBytes,
      error: state.error,
      startedAt: state.startedAt,
      finishedAt: state.finishedAt,
    };
  }

  async cancel(): Promise<{ cancelled: boolean }> {
    const stored = this.load();
    if (stored?.state.status !== "building") {
      return { cancelled: false };
    }
    await this.finish(stored.state.prepId, "cancelled", {});
    const run = this.active;
    await this.destroyContainer();
    if (run) {
      await settle(run.promise, SETTLE_MS);
    }
    return { cancelled: true };
  }

  /**
   * Cancels a running prep, deletes every snapshot under the repo prefix and
   * clears this DO's storage.
   */
  async deleteFor(ref: RepoRef): Promise<{ deleted: number }> {
    await this.cancel();
    const deleted = await deletePrefix(
      this.env.REPO_SNAPSHOTS,
      snapshotPrefix(this.load()?.ref ?? ref)
    );
    await this.callbacks;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.ensureSchema();
    return { deleted };
  }

  override async alarm(): Promise<void> {
    const stored = this.load();
    if (stored?.state.status !== "building") {
      return;
    }
    const { state } = stored;
    const lost = this.active?.prepId !== state.prepId;
    if (lost || Date.now() >= state.deadline) {
      await this.finish(state.prepId, "failed", {
        error: lost ? INTERRUPTED : OVERDUE,
      });
      await this.destroyContainer();
      return;
    }
    await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
  }

  private async run(input: PrepInput, run: ActiveRun): Promise<void> {
    const { signal } = run.controller;
    const container = getContainer(this.ctx);
    const secrets = secretsOf([
      ...Object.values(input.env),
      ...(input.token ? [input.token, gitAuthHeader(input.token)] : []),
    ]);
    const clean = (text: string, max: number): string =>
      cleanLog(text, secrets, max);
    try {
      this.step(input.prepId, "starting");
      if (container.running) {
        await container.destroy(); // Always start clean.
      }
      await ensureStarted(container, input.instance);
      holdInMemory(container);
      await this.reset(container, input.prepId, clean);

      this.step(input.prepId, "cloning");
      const commitSha = await this.clone(container, input, signal, clean);
      this.patch(input.prepId, { commitSha });

      if (input.installCommand !== null) {
        this.step(input.prepId, "installing");
        await this.install(container, input, signal, clean);
      }

      this.step(input.prepId, "snapshotting");
      const key = snapshotKey(input, input.prepId);
      const sizeBytes = await this.snapshot(
        container,
        input,
        key,
        signal,
        clean
      );

      await this.destroyContainer();
      await deletePrefix(this.env.REPO_SNAPSHOTS, snapshotPrefix(input), key);
      await this.finish(input.prepId, "ready", {
        commitSha,
        snapshotKey: key,
        sizeBytes,
      });
    } catch (error) {
      if ((error instanceof PrepFailure && error.stopped) || signal.aborted) {
        return;
      }
      if (error instanceof PrepFailure) {
        await this.finish(input.prepId, "failed", {
          error: clean(error.message, MAX_ERROR),
          logTail: error.logTail,
        });
        return;
      }
      logWarning("repo prep failed:", clean(errorMessage(error), MAX_ERROR));
      await this.finish(input.prepId, "failed", {
        error: clean(`Prep failed: ${errorMessage(error)}`, MAX_ERROR),
      });
    } finally {
      if (this.active === run) {
        this.active = undefined;
        await this.destroyContainer();
      }
    }
  }

  private async reset(
    container: Container,
    prepId: string,
    clean: (text: string, max: number) => string
  ): Promise<void> {
    const result = await runWithTimeout(container, resetCommand(), {
      timeoutMs: RESET_TIMEOUT_MS,
    });
    this.assertCurrent(prepId);
    if (result.timedOut || result.exitCode !== 0) {
      throw new PrepFailure(
        "Could not prepare the sandbox workspace.",
        clean(result.stderr, MAX_LOG_TAIL)
      );
    }
  }

  private async clone(
    container: Container,
    input: PrepInput,
    signal: AbortSignal,
    clean: (text: string, max: number) => string
  ): Promise<string> {
    const env = gitAuthEnv(input.token);
    const result = await runStreaming(container, cloneCommand(input.repo), {
      env,
      signal,
      stderr: "combined",
      timeoutMs: CLONE_TIMEOUT_MS,
      consume: (stdout) => readTail(stdout, RAW_TAIL_CHARS),
    });
    this.assertCurrent(input.prepId);
    const logTail = clean(result.value ?? "", MAX_LOG_TAIL);
    if (result.timedOut) {
      throw new PrepFailure(
        `git clone timed out after ${minutes(CLONE_TIMEOUT_MS)} minutes.`,
        logTail
      );
    }
    if (result.exitCode !== 0) {
      throw new PrepFailure(
        `git clone exited with code ${result.exitCode}.`,
        logTail
      );
    }
    const head = await runWithTimeout(container, revParseCommand(), {
      env: { HOME: env.HOME },
      timeoutMs: REV_PARSE_TIMEOUT_MS,
    });
    this.assertCurrent(input.prepId);
    const sha = head.stdout.trim();
    if (head.exitCode !== 0 || !COMMIT_SHA.test(sha)) {
      throw new PrepFailure(
        "Could not read the cloned commit.",
        clean(head.stderr, MAX_LOG_TAIL)
      );
    }
    return sha;
  }

  private async install(
    container: Container,
    input: PrepInput,
    signal: AbortSignal,
    clean: (text: string, max: number) => string
  ): Promise<void> {
    const { cmd, env } = installCommandSpec(
      input.installCommand ?? "",
      input.env
    );
    const result = await runStreaming(container, cmd, {
      cwd: WORKDIR,
      env,
      signal,
      stderr: "combined",
      timeoutMs: INSTALL_TIMEOUT_MS,
      consume: (stdout) => readTail(stdout, RAW_TAIL_CHARS),
    });
    this.assertCurrent(input.prepId);
    const logTail = clean(result.value ?? "", MAX_LOG_TAIL);
    if (result.timedOut) {
      throw new PrepFailure(
        `Install command timed out after ${minutes(INSTALL_TIMEOUT_MS)} minutes.`,
        logTail
      );
    }
    if (result.exitCode !== 0) {
      throw new PrepFailure(
        `Install command exited with code ${result.exitCode}.`,
        logTail
      );
    }
    this.patch(input.prepId, { logTail });
  }

  /** Streams the tar into R2; completes the upload only if tar/zstd passed. */
  private async snapshot(
    container: Container,
    input: PrepInput,
    key: string,
    signal: AbortSignal,
    clean: (text: string, max: number) => string
  ): Promise<number> {
    const result = await runStreaming<StagedUpload>(
      container,
      snapshotCommand(),
      {
        signal,
        stderr: "pipe",
        timeoutMs: SNAPSHOT_TIMEOUT_MS,
        consume: (stdout) =>
          stageMultipartUpload(this.env.REPO_SNAPSHOTS, key, stdout),
      }
    );
    const upload = result.value;
    const logTail = clean(result.stderrTail, MAX_LOG_TAIL);
    const failure = this.snapshotFailure(result, input.prepId);
    if (failure) {
      await upload?.abort();
      throw new PrepFailure(failure, logTail);
    }
    if (!upload) {
      throw new PrepFailure("The snapshot upload did not start.", logTail);
    }
    await upload.complete();
    return upload.sizeBytes;
  }

  private snapshotFailure(
    result: Awaited<ReturnType<typeof runStreaming<StagedUpload>>>,
    prepId: string
  ): string | undefined {
    if (!this.isCurrent(prepId)) {
      throw prepStopped();
    }
    if (result.timedOut) {
      return `Snapshot timed out after ${minutes(SNAPSHOT_TIMEOUT_MS)} minutes.`;
    }
    if (result.consumeError !== undefined) {
      return `Snapshot upload failed: ${errorMessage(result.consumeError)}`;
    }
    if (result.exitCode !== 0) {
      return `Snapshot command exited with code ${result.exitCode}.`;
    }
  }

  private isCurrent(prepId: string): boolean {
    const state = this.load()?.state;
    return (
      state?.prepId === prepId &&
      state.status === "building" &&
      this.active?.prepId === prepId &&
      !this.active.controller.signal.aborted
    );
  }

  private assertCurrent(prepId: string): void {
    if (!this.isCurrent(prepId)) {
      throw prepStopped();
    }
  }

  /** Records a step transition and sends a "building" callback. */
  private step(prepId: string, step: PrepStep): void {
    this.assertCurrent(prepId);
    const stored = this.load();
    if (!stored) {
      throw prepStopped();
    }
    const state = { ...stored.state, step };
    this.save(stored.ref, state);
    this.notify(stored.ref, state);
  }

  /** Updates the current run's state without a callback. */
  private patch(prepId: string, patch: Partial<PrepState>): void {
    this.assertCurrent(prepId);
    const stored = this.load();
    if (stored) {
      this.save(stored.ref, { ...stored.state, ...patch });
    }
  }

  /** Moves the run to a terminal status once and sends that callback. */
  private async finish(
    prepId: string,
    status: Exclude<PrepStatus, "building">,
    patch: Partial<PrepState>
  ): Promise<void> {
    const stored = this.load();
    if (
      !stored ||
      stored.state.prepId !== prepId ||
      stored.state.status !== "building"
    ) {
      return;
    }
    const finishedAt = Date.now();
    const state: PrepState = {
      ...stored.state,
      ...patch,
      status,
      finishedAt,
      durationMs: finishedAt - stored.state.startedAt,
    };
    this.save(stored.ref, state);
    if (this.active?.prepId === prepId) {
      this.active.controller.abort();
    }
    await this.ctx.storage.deleteAlarm();
    this.notify(stored.ref, state);
  }

  private notify(ref: RepoRef, state: PrepState): void {
    const terminal = state.status !== "building";
    const payload: PrepCallback = fitCallback({
      kind: "repo-prep",
      organizationId: ref.organizationId,
      userId: ref.userId,
      repositoryId: ref.repositoryId,
      prepId: state.prepId,
      status: state.status,
      ...(state.step ? { step: state.step } : {}),
      ...(state.commitSha ? { commitSha: state.commitSha } : {}),
      ...(terminal && state.snapshotKey
        ? { snapshotKey: state.snapshotKey }
        : {}),
      ...(terminal && state.sizeBytes !== undefined
        ? { sizeBytes: state.sizeBytes }
        : {}),
      ...(terminal && state.durationMs !== undefined
        ? { durationMs: state.durationMs }
        : {}),
      ...(state.error ? { error: state.error } : {}),
      ...(terminal && state.logTail ? { logTail: state.logTail } : {}),
    });
    const config = {
      siteUrl: this.env.CONVEX_SITE_URL,
      secret: this.env.SERVICE_SECRET,
    };
    const label = `repo prep ${state.prepId} (${state.status}${state.step && !terminal ? `/${state.step}` : ""})`;
    this.callbacks = this.callbacks.then(() =>
      postCallback(config, payload, label)
    );
  }

  private async destroyContainer(): Promise<void> {
    try {
      const container = getContainer(this.ctx);
      if (container.running) {
        await container.destroy();
      }
    } catch (error) {
      logWarning("repo prep teardown failed:", errorMessage(error));
    }
  }

  private ensureSchema(): void {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS prep (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        organization_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        repository_id TEXT NOT NULL,
        state TEXT NOT NULL
      );
    `);
  }

  private load(): Stored | undefined {
    const [row] = this.ctx.storage.sql
      .exec<PrepRow>(
        "SELECT organization_id, user_id, repository_id, state FROM prep WHERE id = 1"
      )
      .toArray();
    if (!row) {
      return;
    }
    return {
      ref: {
        organizationId: row.organization_id,
        userId: row.user_id,
        repositoryId: row.repository_id,
      },
      state: JSON.parse(row.state) as PrepState,
    };
  }

  private save(ref: RepoRef, state: PrepState): void {
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO prep (id, organization_id, user_id, repository_id, state)
        VALUES (1, ?, ?, ?, ?)`,
      ref.organizationId,
      ref.userId,
      ref.repositoryId,
      JSON.stringify(state)
    );
  }
}
