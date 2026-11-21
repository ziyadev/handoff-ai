/**
 * Harness run sessions (docs/threads-runtime-design.md, "Runtime Worker:
 * run sessions"), hosted by the `TaskRunner` Durable Object named
 * `session:<sessionId>`. One container per session, kept between turns:
 *
 * - setup: restore the repo-prep snapshot from R2 (else a shallow clone),
 *   fetch the base branch, check out the work branch, git identity;
 * - turn: one headless CLI exec in /home/agent/work (`run-stream.ts`),
 *   items streamed to Convex in batches (`kind: "run"` callbacks);
 * - after each turn: commit and push the work branch, diff stats vs base;
 * - turns are serialized (a queue in storage); stop kills the running exec;
 *   the container is destroyed after 30 min without turns.
 *
 * State lives in the DO's SQLite KV (it survives eviction); the git token
 * and repo env are sealed there with `CRED_KEY`. The harness token is read
 * from `UserVault` on every turn and only ever lives in the exec's env.
 */
import { postCallback } from "./callback.ts";
import type { StreamResult } from "./container.ts";
import {
  ensureStarted,
  getContainer,
  holdInMemory,
  runStreaming,
  runWithTimeout,
} from "./container.ts";
import type { EncryptedRecord } from "./crypto.ts";
import { decryptRecord, encryptRecord, importKek } from "./crypto.ts";
import type { Env } from "./env.ts";
import type { McpServer } from "./mcp.ts";
import {
  mcpCleanupCommand,
  mcpSecrets,
  mcpTurnSetup,
  mcpWriteCommand,
  mcpWriteInput,
} from "./mcp.ts";
import { logWarning } from "./redact.ts";
import type { PrepInstance } from "./repo-prep-spec.ts";
import {
  AGENT_HOME,
  cleanLog,
  cloneCommand,
  gitAuthEnv,
  gitAuthHeader,
  resetCommand,
  secretsOf,
  WORKDIR,
} from "./repo-prep-spec.ts";
import type {
  RunCallback,
  RunMessageInput,
  RunRepo,
  RunResult,
  RunStartInput,
  RunStopInput,
  SessionItem,
} from "./run-spec.ts";
import {
  checkoutCommand,
  clampHead,
  cleanItem,
  commitCommand,
  commitMessage,
  createItemBatcher,
  fitRunCallback,
  headCommand,
  MAX_MESSAGE_TEXT,
  MAX_RUN_ERROR,
  parseCommitOutput,
  parseHead,
  pushCommand,
  pushGitToken,
  RunFailure,
  restoreCommand,
  scrub,
  sessionRunnerName,
  turnCostUsd,
} from "./run-spec.ts";
import type { TurnSummary } from "./run-stream.ts";
import { createTurnParser, headAndTail, turnCommand } from "./run-stream.ts";
import type { Owner, Result, TokenHarnessId } from "./types.ts";
import { errorMessage, fail, ok, userKey } from "./types.ts";

const TICK_MS = 60_000;
export const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const TURN_TIMEOUT_MS = 60 * 60 * 1000;
const RESET_TIMEOUT_MS = 60_000;
const RESTORE_TIMEOUT_MS = 10 * 60 * 1000;
const CLONE_TIMEOUT_MS = 5 * 60 * 1000;
const CHECKOUT_TIMEOUT_MS = 2 * 60 * 1000;
const COMMIT_TIMEOUT_MS = 2 * 60 * 1000;
const PUSH_TIMEOUT_MS = 3 * 60 * 1000;
const HEAD_TIMEOUT_MS = 30_000;
const MCP_WRITE_TIMEOUT_MS = 30_000;
/** How long stop waits for the killed turn to flush its items. */
const STOP_SETTLE_MS = 15_000;
const STDERR_TAIL_CHARS = 16_000;
const LOG_TAIL = 2000;
const STATE_KEY = "session";
const SEAL_PROVIDER = "run-session";

type SessionStatus = "idle" | "running" | "stopped";

interface SessionState {
  /**
   * The CLI's cumulative `total_cost_usd` after the last turn of the
   * current CLI conversation (Claude Code carries it across `--resume`).
   */
  cliCostUsd?: number;
  cliSessionId?: string;
  harnessId: TokenHarnessId;
  instance: PrepInstance;
  lastActivityAt: number;
  model?: string;
  organizationId: string;
  /** Prompts waiting for their turn (the running one is not in here). */
  queue: string[];
  /** The running container has the repo checked out. */
  ready: boolean;
  repo: RunRepo;
  /** `{ gitToken, env }`, sealed with CRED_KEY. */
  sealed: EncryptedRecord;
  sessionId: string;
  snapshotKey?: string;
  startedNotified: boolean;
  status: SessionStatus;
  /** Turns started so far; item ids are `t<turn>-<n>`. */
  turns: number;
  userId: string;
}

interface RunSecrets {
  env: Record<string, string>;
  gitToken: string;
  /** Workspace MCP servers (bearer headers); replaced by fresh follow-ups. */
  mcpServers?: McpServer[];
}

interface ActiveDrain {
  controller: AbortController;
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

const minutes = (ms: number): number => Math.round(ms / 60_000);

/** Why a turn failed, if it did. */
const turnError = (
  summary: TurnSummary,
  result: { exitCode: number; stderrTail: string; timedOut: boolean }
): string | undefined => {
  if (result.timedOut) {
    return `The turn timed out after ${minutes(TURN_TIMEOUT_MS)} minutes.`;
  }
  if (summary.error) {
    return summary.error;
  }
  if (result.exitCode !== 0) {
    const output = headAndTail(result.stderrTail.trim(), LOG_TAIL);
    return `The CLI exited with code ${result.exitCode}${output ? `: ${output}` : "."}`;
  }
};

const sameSession = (
  state: SessionState,
  ref: Owner & { sessionId: string }
): boolean =>
  state.sessionId === ref.sessionId &&
  state.organizationId === ref.organizationId &&
  state.userId === ref.userId;

/** Deletes the MCP config files (they hold bearer tokens). */
const removeMcpConfig = async (container: Container): Promise<void> => {
  try {
    if (container.running) {
      await runWithTimeout(container, mcpCleanupCommand(), {
        env: { HOME: AGENT_HOME },
        timeoutMs: MCP_WRITE_TIMEOUT_MS,
      });
    }
  } catch (error) {
    logWarning("run mcp config cleanup failed:", errorMessage(error));
  }
};

/**
 * Writes a turn's MCP config files (mode 600, outside the work tree) and
 * returns the CLI flags; [] without servers or when writing failed (the turn
 * then runs without MCP rather than failing).
 */
const writeMcpConfig = async (
  container: Container,
  harnessId: TokenHarnessId,
  servers: readonly McpServer[],
  secretList: string[]
): Promise<string[]> => {
  const setup = mcpTurnSetup(harnessId, servers);
  if (!setup) {
    return [];
  }
  try {
    const result = await runWithTimeout(container, mcpWriteCommand(), {
      env: { HOME: AGENT_HOME },
      stdin: new Blob([mcpWriteInput(setup)]).stream(),
      timeoutMs: MCP_WRITE_TIMEOUT_MS,
    });
    if (result.exitCode === 0 && !result.timedOut) {
      return setup.args;
    }
    logWarning(
      "run mcp config write failed:",
      cleanLog(result.stderr, secretList, LOG_TAIL)
    );
  } catch (error) {
    logWarning(
      "run mcp config write failed:",
      cleanLog(errorMessage(error), secretList, LOG_TAIL)
    );
  }
  await removeMcpConfig(container);
  return [];
};

export interface RunStarted {
  runnerName: string;
}

export interface RunQueued {
  /** Turns ahead of this one (0 = it starts now). */
  queued: number;
}

export class RunSession {
  private active?: ActiveDrain;
  private callbacks: Promise<void> = Promise.resolve();
  private readonly ctx: DurableObjectState;
  private readonly env: Env;
  private secrets?: RunSecrets;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }

  async start(input: RunStartInput): Promise<Result<RunStarted>> {
    const runnerName = sessionRunnerName(input.sessionId);
    const existing = this.load();
    if (existing) {
      if (!sameSession(existing, input)) {
        return fail(
          409,
          "invalid_state",
          "This runner belongs to another session."
        );
      }
      if (existing.status === "stopped") {
        return fail(409, "invalid_state", "This session was stopped.");
      }
      return ok({ runnerName }); // A retried start: already running.
    }
    const secrets: RunSecrets = {
      gitToken: input.gitToken,
      env: input.env,
      mcpServers: input.mcpServers,
    };
    const sealed = await this.seal(input, secrets);
    this.save({
      organizationId: input.organizationId,
      userId: input.userId,
      sessionId: input.sessionId,
      harnessId: input.harnessId,
      repo: input.repo,
      instance: input.instance,
      sealed,
      queue: [input.prompt],
      status: "idle",
      ready: false,
      startedNotified: false,
      turns: 0,
      lastActivityAt: Date.now(),
      ...(input.model ? { model: input.model } : {}),
      ...(input.snapshotKey ? { snapshotKey: input.snapshotKey } : {}),
    });
    this.secrets = secrets;
    await this.kick();
    return ok({ runnerName });
  }

  async message(input: RunMessageInput): Promise<Result<RunQueued>> {
    const state = this.load();
    if (!(state && sameSession(state, input))) {
      return fail(404, "not_found", "No such session.");
    }
    if (state.status === "stopped") {
      return fail(409, "invalid_state", "This session was stopped.");
    }
    if (input.gitToken || input.mcpServers) {
      const secrets = {
        ...(await this.unseal(state)),
        ...(input.gitToken ? { gitToken: input.gitToken } : {}),
        ...(input.mcpServers ? { mcpServers: input.mcpServers } : {}),
      };
      const sealed = await this.seal(state, secrets);
      this.secrets = secrets;
      this.update((current) => ({ ...current, sealed }));
    }
    const next = this.update((current) => ({
      ...current,
      queue: [...current.queue, input.text],
    }));
    await this.kick();
    const ahead = (next?.queue.length ?? 1) - 1;
    return ok({ queued: ahead + (state.status === "running" ? 1 : 0) });
  }

  async stop(input: RunStopInput): Promise<Result<{ stopped: boolean }>> {
    const state = this.load();
    if (!(state && sameSession(state, input))) {
      return fail(404, "not_found", "No such session.");
    }
    if (state.status === "stopped") {
      return ok({ stopped: false });
    }
    this.update((current) => ({ ...current, status: "stopped", queue: [] }));
    const run = this.active;
    run?.controller.abort();
    if (run) {
      await settle(run.promise, STOP_SETTLE_MS);
    }
    await this.destroyContainer();
    await this.ctx.storage.deleteAlarm();
    this.post(state, { event: "stopped" });
    await this.callbacks;
    return ok({ stopped: true });
  }

  /** Watchdog: lost turns, queued turns after eviction, idle teardown. */
  async alarm(): Promise<void> {
    const state = this.load();
    if (!state || state.status === "stopped") {
      return;
    }
    if (this.active) {
      await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
      return;
    }
    if (state.status === "running") {
      // The DO lost the in-memory turn (eviction / restart). The CLI may
      // still be running in the container, so start over clean.
      this.update((current) => ({
        ...current,
        status: "idle",
        ready: false,
        lastActivityAt: Date.now(),
      }));
      await this.destroyContainer();
      this.post(state, { event: "failed", error: "The turn was interrupted." });
    }
    const pending = this.load();
    if (pending && pending.queue.length > 0) {
      await this.kick();
      return;
    }
    if (pending && Date.now() - pending.lastActivityAt >= IDLE_TIMEOUT_MS) {
      this.update((latest) => ({ ...latest, ready: false }));
      await this.destroyContainer();
      return;
    }
    await this.afterDrain();
  }

  /** Starts draining the queue unless a drain is already running. */
  private async kick(): Promise<void> {
    await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
    if (this.active) {
      return;
    }
    const controller = new AbortController();
    const drain: ActiveDrain = { controller, promise: Promise.resolve() };
    this.active = drain;
    drain.promise = this.drain(controller.signal).finally(async () => {
      if (this.active === drain) {
        this.active = undefined;
      }
      if (!controller.signal.aborted) {
        await this.afterDrain();
      }
    });
    this.ctx.waitUntil(drain.promise);
  }

  /** A message may have arrived while the drain was winding down. */
  private async afterDrain(): Promise<void> {
    const state = this.load();
    if (!state || state.status === "stopped") {
      return;
    }
    if (state.queue.length > 0) {
      await this.kick();
      return;
    }
    await this.ctx.storage.setAlarm(state.lastActivityAt + IDLE_TIMEOUT_MS);
  }

  private async drain(signal: AbortSignal): Promise<void> {
    const state = this.load();
    const prompt = state?.queue[0];
    if (
      !state ||
      prompt === undefined ||
      state.status === "stopped" ||
      signal.aborted
    ) {
      return;
    }
    const turn = state.turns + 1;
    this.update((current) => ({
      ...current,
      queue: current.queue.slice(1),
      turns: turn,
      status: "running",
    }));
    await this.turn(prompt, turn, signal);
    this.update((current) =>
      current.status === "running"
        ? { ...current, status: "idle", lastActivityAt: Date.now() }
        : current
    );
    // One turn at a time, in order: the next prompt waits for this one.
    return this.drain(signal);
  }

  /** One turn: setup if needed, the CLI exec, then commit + push. */
  private async turn(
    prompt: string,
    turn: number,
    signal: AbortSignal
  ): Promise<void> {
    const state = this.load();
    if (!state) {
      return;
    }
    let secretList: string[] = [];
    try {
      const secrets = await this.unseal(state);
      const token = await this.harnessToken(state);
      secretList = secretsOf([
        token,
        ...Object.values(secrets.env),
        ...(secrets.gitToken
          ? [secrets.gitToken, gitAuthHeader(secrets.gitToken)]
          : []),
        ...mcpSecrets(secrets.mcpServers ?? []),
      ]);
      await this.prepare(secrets, signal, secretList);
      if (signal.aborted) {
        return;
      }
      const turnStart = await this.currentHead();
      const summary = await this.runCli(
        prompt,
        turn,
        token,
        secrets,
        signal,
        secretList
      );
      if (signal.aborted) {
        return;
      }
      // Push with the latest git token (a follow-up may have sent a fresh
      // one while this turn ran); scrub it from the output too.
      const latestSecrets = await this.unseal(this.load() ?? state);
      const gitToken = pushGitToken(secrets.gitToken, latestSecrets.gitToken);
      if (gitToken !== secrets.gitToken) {
        secretList = secretsOf([
          ...secretList,
          gitToken,
          gitAuthHeader(gitToken),
        ]);
      }
      const git = await this.commitAndPush(
        { prompt, turn, turnStart },
        { ...secrets, gitToken },
        secretList
      );
      const latest = this.load() ?? state;
      const result: RunResult = {
        text: clampHead(scrub(summary.finalText, secretList), MAX_MESSAGE_TEXT),
        ...git.result,
        ...(summary.costUsd === undefined ? {} : { costUsd: summary.costUsd }),
      };
      const error = summary.error ?? git.error;
      this.post(latest, {
        event: summary.error ? "failed" : "turn-finished",
        result,
        ...(error
          ? { error: clampHead(scrub(error, secretList), MAX_RUN_ERROR) }
          : {}),
      });
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      const message =
        error instanceof RunFailure
          ? error.message
          : `Run failed: ${errorMessage(error)}`;
      if (!(error instanceof RunFailure)) {
        logWarning(
          "run turn failed:",
          cleanLog(message, secretList, MAX_RUN_ERROR)
        );
      }
      this.post(this.load() ?? state, {
        event: "failed",
        error: cleanLog(message, secretList, MAX_RUN_ERROR),
      });
    }
  }

  private async harnessToken(state: SessionState): Promise<string> {
    const vault = this.env.VAULT.getByName(userKey(state));
    const stored = await vault.readCredential(state, state.harnessId);
    if (!stored) {
      throw new RunFailure(
        `${state.harnessId} is not connected for this user. Connect it in Settings and try again.`
      );
    }
    return stored.plaintext;
  }

  /** Makes sure the container runs with the repo on the work branch. */
  private async prepare(
    secrets: RunSecrets,
    signal: AbortSignal,
    secretList: string[]
  ): Promise<void> {
    const container = getContainer(this.ctx);
    const state = this.load();
    if (!state) {
      throw new RunFailure("The session is gone.");
    }
    if (state.ready && container.running) {
      holdInMemory(container);
      return;
    }
    if (container.running) {
      await container.destroy(); // A half-finished setup: start clean.
    }
    await ensureStarted(container, state.instance);
    holdInMemory(container);
    if (signal.aborted) {
      return;
    }
    const clean = (text: string): string =>
      cleanLog(text, secretList, LOG_TAIL);
    await this.checkoutRepo(container, state, secrets, clean);
    // A fresh container has no CLI history: the conversation starts over.
    const ready = this.update((current) => {
      const { cliSessionId: _lost, cliCostUsd: _lostCost, ...rest } = current;
      return { ...rest, ready: true };
    });
    if (ready && !ready.startedNotified) {
      this.update((current) => ({ ...current, startedNotified: true }));
      this.post(ready, { event: "started" });
    }
  }

  private async checkoutRepo(
    container: Container,
    state: SessionState,
    secrets: RunSecrets,
    clean: (text: string) => string
  ): Promise<void> {
    const restored = state.snapshotKey
      ? await this.restoreSnapshot(container, state.snapshotKey, clean)
      : false;
    const authEnv = gitAuthEnv(secrets.gitToken);
    if (!restored) {
      const reset = await runWithTimeout(container, resetCommand(), {
        timeoutMs: RESET_TIMEOUT_MS,
      });
      if (reset.timedOut || reset.exitCode !== 0) {
        throw new RunFailure("Could not prepare the sandbox workspace.");
      }
      const clone = await runWithTimeout(container, cloneCommand(state.repo), {
        env: authEnv,
        timeoutMs: CLONE_TIMEOUT_MS,
      });
      if (clone.timedOut) {
        throw new RunFailure(
          `git clone timed out after ${minutes(CLONE_TIMEOUT_MS)} minutes.`
        );
      }
      if (clone.exitCode !== 0) {
        throw new RunFailure(
          `git clone exited with code ${clone.exitCode}: ${clean(clone.stderr)}`
        );
      }
    }
    const checkout = await runWithTimeout(
      container,
      checkoutCommand(state.repo),
      {
        env: authEnv,
        timeoutMs: CHECKOUT_TIMEOUT_MS,
      }
    );
    if (checkout.timedOut || checkout.exitCode !== 0) {
      throw new RunFailure(
        `Could not check out ${state.repo.workBranch} from ${state.repo.branch} (exit ${checkout.exitCode}): ${clean(checkout.stderr)}`
      );
    }
  }

  /** Unpacks the snapshot; false (clone instead) when it is missing. */
  private async restoreSnapshot(
    container: Container,
    key: string,
    clean: (text: string) => string
  ): Promise<boolean> {
    const object = await this.env.REPO_SNAPSHOTS.get(key);
    if (!object) {
      logWarning("run snapshot missing, cloning instead:", key);
      return false;
    }
    const result = await runWithTimeout(container, restoreCommand(), {
      env: { HOME: AGENT_HOME },
      stdin: object.body,
      timeoutMs: RESTORE_TIMEOUT_MS,
    });
    if (result.timedOut || result.exitCode !== 0) {
      throw new RunFailure(
        `Could not restore the repository snapshot (exit ${result.exitCode}): ${clean(result.stderr)}`
      );
    }
    return true;
  }

  /** Runs the CLI, streaming items to Convex as they come. */
  private async runCli(
    prompt: string,
    turn: number,
    token: string,
    secrets: RunSecrets,
    signal: AbortSignal,
    secretList: string[]
  ): Promise<TurnSummary> {
    const container = getContainer(this.ctx);
    const state = this.load();
    if (!state) {
      throw new RunFailure("The session is gone.");
    }
    // Copilot takes the session id we pick; the others report theirs.
    const presetId =
      state.harnessId === "github-copilot"
        ? (state.cliSessionId ?? crypto.randomUUID())
        : state.cliSessionId;
    const parser = createTurnParser(state.harnessId, `t${turn}-`);
    const cliSessionId = (): string | undefined =>
      parser.summary().cliSessionId ?? presetId;
    const batcher = createItemBatcher({
      send: async (items) => {
        this.post(this.load() ?? state, {
          event: "items",
          items,
          ...(cliSessionId() ? { cliSessionId: cliSessionId() } : {}),
        });
        await this.callbacks;
      },
    });
    const add = (items: SessionItem[]): void =>
      batcher.add(items.map((item) => cleanItem(item, secretList)));
    const mcpArgs = await writeMcpConfig(
      container,
      state.harnessId,
      secrets.mcpServers ?? [],
      secretList
    );
    const spec = turnCommand({
      harnessId: state.harnessId,
      prompt,
      token,
      repoEnv: secrets.env,
      extraArgs: mcpArgs,
      ...(state.model ? { model: state.model } : {}),
      ...(presetId ? { cliSessionId: presetId } : {}),
    });
    let result: StreamResult<void>;
    try {
      result = await runStreaming(container, spec.cmd, {
        cwd: WORKDIR,
        env: spec.env,
        signal,
        stderr: "pipe",
        stderrTailChars: STDERR_TAIL_CHARS,
        timeoutMs: TURN_TIMEOUT_MS,
        ...(spec.stdin === undefined
          ? {}
          : { stdin: new Blob([spec.stdin]).stream() }),
        consume: async (stdout) => {
          const decoder = new TextDecoder();
          for await (const chunk of stdout) {
            add(parser.feed(decoder.decode(chunk, { stream: true })));
          }
          add(parser.feed(decoder.decode()));
          add(parser.finish());
        },
      });
    } finally {
      if (mcpArgs.length > 0) {
        // The files hold bearer tokens: gone as soon as the CLI exits.
        await removeMcpConfig(container);
      }
    }
    await batcher.flush();
    const summary = parser.summary();
    const sessionId = summary.cliSessionId ?? presetId;
    // Claude Code reports the conversation's running total on a resumed
    // turn; Convex adds `costUsd` up per turn, so send the difference.
    const resumed = presetId !== undefined && sessionId === presetId;
    const previousTotal =
      state.harnessId === "claude-code" && resumed
        ? state.cliCostUsd
        : undefined;
    const costUsd = turnCostUsd(summary.costUsd, previousTotal);
    this.update((current) => {
      const { cliCostUsd: _old, ...rest } = current;
      return {
        ...rest,
        ...(sessionId ? { cliSessionId: sessionId } : {}),
        ...(summary.costUsd === undefined
          ? {}
          : { cliCostUsd: summary.costUsd }),
      };
    });
    const { costUsd: _reported, ...rest } = summary;
    return {
      ...rest,
      ...(costUsd === undefined ? {} : { costUsd }),
      error: turnError(summary, result),
    };
  }

  /** HEAD before the turn, so the turn's own commits and diff are known. */
  private async currentHead(): Promise<string | undefined> {
    const container = getContainer(this.ctx);
    if (!container.running) {
      return;
    }
    try {
      const result = await runWithTimeout(container, headCommand(), {
        env: { HOME: AGENT_HOME },
        timeoutMs: HEAD_TIMEOUT_MS,
      });
      return result.exitCode === 0 ? parseHead(result.stdout) : undefined;
    } catch (error) {
      logWarning("run head lookup failed:", errorMessage(error));
    }
  }

  /** Commits whatever changed and pushes the work branch. */
  private async commitAndPush(
    input: { prompt: string; turn: number; turnStart?: string },
    secrets: RunSecrets,
    secretList: string[]
  ): Promise<{ result: Omit<RunResult, "text">; error?: string }> {
    const container = getContainer(this.ctx);
    const state = this.load();
    if (!(state && container.running)) {
      return { result: { pushed: false } };
    }
    const clean = (text: string): string =>
      cleanLog(text, secretList, LOG_TAIL);
    const commit = await runWithTimeout(
      container,
      commitCommand(
        state.repo,
        commitMessage(input.prompt, input.turn),
        input.turnStart
      ),
      { env: { HOME: AGENT_HOME }, timeoutMs: COMMIT_TIMEOUT_MS }
    );
    if (commit.timedOut || commit.exitCode !== 0) {
      return {
        result: { pushed: false },
        error: `Could not commit the changes (exit ${commit.exitCode}): ${clean(commit.stderr)}`,
      };
    }
    const parsed = parseCommitOutput(commit.stdout);
    const { turn } = parsed;
    const stats = {
      filesChanged: parsed.filesChanged,
      additions: parsed.additions,
      deletions: parsed.deletions,
      ...(turn
        ? {
            newCommits: turn.commits,
            turnFilesChanged: turn.filesChanged,
            turnAdditions: turn.additions,
            turnDeletions: turn.deletions,
          }
        : {}),
    };
    // Without the turn's starting HEAD, fall back to reporting HEAD always.
    const hasNewCommits = turn ? turn.commits.length > 0 : true;
    const onRemote = (pushed: boolean, remote: boolean) => ({
      pushed,
      ...stats,
      ...(remote
        ? {
            branch: state.repo.workBranch,
            ...(parsed.head && hasNewCommits ? { commitSha: parsed.head } : {}),
          }
        : {}),
    });
    if (!parsed.needsPush) {
      return { result: onRemote(false, parsed.remoteExists) };
    }
    if (!secrets.gitToken) {
      return {
        result: onRemote(false, parsed.remoteExists),
        error:
          "Changes were committed in the sandbox but not pushed (no git token).",
      };
    }
    const push = await runWithTimeout(container, pushCommand(state.repo), {
      env: gitAuthEnv(secrets.gitToken),
      timeoutMs: PUSH_TIMEOUT_MS,
    });
    if (push.timedOut || push.exitCode !== 0) {
      return {
        result: onRemote(false, parsed.remoteExists),
        error: `git push failed (exit ${push.exitCode}): ${clean(push.stderr)}`,
      };
    }
    return { result: onRemote(true, true) };
  }

  /** Queues one `kind: "run"` callback (in order, never throws). */
  private post(
    state: SessionState,
    body: Omit<RunCallback, "kind" | "organizationId" | "userId" | "sessionId">
  ): void {
    const payload = fitRunCallback({
      kind: "run",
      organizationId: state.organizationId,
      userId: state.userId,
      sessionId: state.sessionId,
      ...(state.cliSessionId && !body.cliSessionId
        ? { cliSessionId: state.cliSessionId }
        : {}),
      ...body,
    });
    const config = {
      siteUrl: this.env.CONVEX_SITE_URL,
      secret: this.env.SERVICE_SECRET,
    };
    const label = `run ${state.sessionId} (${body.event})`;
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
      logWarning("run teardown failed:", errorMessage(error));
    }
  }

  private async seal(
    ref: Owner & { sessionId: string },
    secrets: RunSecrets
  ): Promise<EncryptedRecord> {
    const kek = await importKek(this.env.CRED_KEY);
    return encryptRecord(kek, JSON.stringify(secrets), {
      orgId: ref.organizationId,
      userId: ref.userId,
      provider: SEAL_PROVIDER,
      credId: ref.sessionId,
    });
  }

  private async unseal(state: SessionState): Promise<RunSecrets> {
    if (this.secrets) {
      return this.secrets;
    }
    const kek = await importKek(this.env.CRED_KEY);
    const plaintext = await decryptRecord(kek, state.sealed, {
      orgId: state.organizationId,
      userId: state.userId,
      provider: SEAL_PROVIDER,
      credId: state.sessionId,
    });
    const secrets = JSON.parse(plaintext) as RunSecrets;
    this.secrets = secrets;
    return secrets;
  }

  private load(): SessionState | undefined {
    return this.ctx.storage.kv.get<SessionState>(STATE_KEY);
  }

  private save(state: SessionState): void {
    this.ctx.storage.kv.put(STATE_KEY, state);
  }

  /** Read-modify-write without an await in between (no interleaving). */
  private update(
    change: (state: SessionState) => SessionState
  ): SessionState | undefined {
    const state = this.load();
    if (!state) {
      return;
    }
    const next = change(state);
    this.save(next);
    return next;
  }
}
