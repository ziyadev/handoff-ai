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
 * - suspend (asked by Convex, or after 30 min without turns) kills the
 *   running exec, snapshots the work tree and the CLI transcript to R2 and
 *   destroys the container; the CLI session id is kept, so the next turn
 *   (or resume) restores both and `--resume`s the same conversation.
 * - Remote Control ("Continue in Claude", Claude Code only): the same CLI
 *   conversation runs interactively in tmux (`claude --resume <id>
 *   --remote-control`) under the driving person's full claude.ai login,
 *   so they continue it from claude.ai. Refused while a turn runs or is
 *   queued ("the worker is busy"); a suspended session is restored first.
 *   While it runs, `-p` turns wait in the queue, the idle watchdog is off
 *   (max 8 h) and the alarm checks the process every 30 s. When it ends
 *   (`/exit`, crash, stop, timeout) the refreshed login goes back to the
 *   vault, the credentials file is deleted, changes are committed and
 *   pushed, and queued messages run with `--resume`.
 *
 * State lives in the DO's SQLite KV (it survives eviction); the git token
 * and repo env are sealed there with `CRED_KEY`. The harness token is read
 * from `UserVault` on every turn and only ever lives in the exec's env.
 */

import { browserAccessOf } from "./browser-spec.ts";
import type { CallbackConfig, RunTodosCallback } from "./callback.ts";
import { sendRunCallback, sendRunTodos } from "./callback.ts";
import {
  ACCESS_FLOOR_MS,
  claudeRefreshCommand,
  claudeRefreshEnv,
  forcedRefreshFile,
  parseStoredClaude,
  refreshedLogin,
} from "./claude-credential.ts";
import type { StreamResult } from "./container.ts";
import {
  ensureStarted,
  getContainer,
  holdInMemory,
  runStreaming,
  runWithTimeout,
} from "./container.ts";
import type { ContainerSize } from "./container-sizes.ts";
import type { EncryptedRecord } from "./crypto.ts";
import { decryptRecord, encryptRecord, importKek } from "./crypto.ts";
import type { Env } from "./env.ts";
import { hostLoginsOf } from "./env.ts";
import type {
  GitNotice,
  PushOutcome,
  ReconcileState,
  SyncState,
} from "./git-sync.ts";
import {
  noticeAfterPush,
  parseReconcileOutput,
  parseSyncOutput,
  pushFailureMessage,
  pushWithRecovery,
  RECONCILE_TIMEOUT_MS,
  reconcileCommand,
  SYNC_TIMEOUT_MS,
  syncCommand,
  syncPromptLine,
} from "./git-sync.ts";
import {
  canMountWorkFolder,
  isLocalCloneUrl,
  pathOfFileUrl,
} from "./local-repo-spec.ts";
import type { McpFile, McpServer } from "./mcp.ts";
import {
  mcpCleanupCommand,
  mcpSecrets,
  mcpTurnSetup,
  mcpWriteCommand,
  mcpWriteInput,
} from "./mcp.ts";
import type { StagedUpload } from "./multipart.ts";
import { stageMultipartUpload } from "./multipart.ts";
import type { Outbox, SendOutcome } from "./outbox.ts";
import { createOutbox } from "./outbox.ts";
import type { PresentedFile } from "./presented-files.ts";
import { canPresentFiles } from "./presented-files.ts";
import { logWarning } from "./redact.ts";
import type {
  LoginReadBack,
  RemoteControlStartInput,
  RemoteControlStopInput,
} from "./remote-control-spec.ts";
import {
  aliveCommand,
  bridgeProbeCommand,
  CLAUDE_JSON_FILE,
  CREDENTIALS_FILE,
  captureCommand,
  credentialSecrets,
  credentialsDigest,
  credentialsFileContent,
  exitKeysCommand,
  gitExcludeCommand,
  interruptKeysCommand,
  killCommand,
  killStrayCommand,
  launchCommand,
  loginLostAfterRun,
  newTranscriptIdCommand,
  parseBridgeUrl,
  parseClaudeCredentials,
  parseSize,
  parseTranscriptId,
  readFileCommand,
  redactEmails,
  remoteControlEnv,
  removeCredentialsCommand,
  SETTINGS_FILE,
  scrubInput,
  scrubTokensCommand,
  seedClaudeJson,
  seedSettingsJson,
  TOKENS_STILL_STAGED,
  transcriptSizeCommand,
  writeFileCommand,
} from "./remote-control-spec.ts";
import {
  AGENT_HOME,
  cleanLog,
  cloneCommand,
  gitAuthEnv,
  gitAuthHeader,
  resetCommand,
  scratchCommand,
  secretsOf,
  WORKDIR,
} from "./repo-prep-spec.ts";
import type { RunErrorClass } from "./run-failure.ts";
import {
  classifyRunFailure,
  GOOGLE_SIGN_IN_NEEDED,
  isSignInPrompt,
  plainLines,
} from "./run-failure.ts";
import { noteRunFailure } from "./run-failure-listener.ts";
import type {
  InFlightTurn,
  RemoteControlEndReason,
  RunCallback,
  RunMessageInput,
  RunRepo,
  RunResult,
  RunResumeInput,
  RunStartInput,
  RunStatusInput,
  RunStatusReply,
  RunStopInput,
  RunSuspendInput,
  SessionItem,
  SuspendReason,
  WorkerPermissionMode,
} from "./run-spec.ts";
import {
  checkoutCommand,
  clampHead,
  cleanItem,
  cleanTodos,
  commitCommand,
  commitMessage,
  createItemBatcher,
  discardCommand,
  fitRunCallback,
  headCommand,
  isGitlessRepo,
  isTerminalRunEvent,
  MAX_MESSAGE_TEXT,
  MAX_RUN_ERROR,
  MAX_TURN_RECOVERIES,
  parseCommitOutput,
  parseDiscardOutput,
  parseHead,
  parseTranscriptPaths,
  pushGitToken,
  queueAfterInterruption,
  queueAfterSuspend,
  RunFailure,
  restoreCommand,
  scrub,
  sessionOwnership,
  sessionRunnerName,
  sessionSnapshotCommand,
  sessionSnapshotKey,
  transcriptPathsCommand,
  turnCostUsd,
} from "./run-spec.ts";
import type { TurnSummary } from "./run-stream.ts";
import {
  createTurnParser,
  googleContextFiles,
  headAndTail,
  turnCommand,
} from "./run-stream.ts";
import type { RunTodo } from "./run-todos.ts";
import type { RunSkill } from "./skills.ts";
import {
  MAX_RUN_SKILLS,
  skillsWriteCommand,
  skillsWriteInput,
} from "./skills.ts";
import { CONFLICTING_ENV } from "./tokens.ts";
import {
  conversationPlan,
  isCliSessionId,
  seededPrompt,
  transcriptArchiveCommand,
  transcriptChangedCommand,
  transcriptKey,
  transcriptPresentCommand,
  transcriptRestoreCommand,
} from "./transcript-spec.ts";
import type {
  Account,
  HostRunCredential,
  Owner,
  Result,
  RunHarnessId,
  VaultProvider,
} from "./types.ts";
import {
  errorMessage,
  fail,
  isHostOnlyHarnessId,
  ok,
  RC_LEASE_KEY,
  REMOTE_CONTROL_PROVIDER,
  userKey,
} from "./types.ts";

const TICK_MS = 60_000;
/** An empty `items` callback while a turn runs (refreshes Convex's clock). */
export const HEARTBEAT_MS = 5 * TICK_MS;
/** How long "flush what we can" waits for the outbox before going on. */
const OUTBOX_FLUSH_MS = 10_000;
/** `/run/message` ids remembered for dedupe. */
const SEEN_MESSAGE_IDS = 20;
export const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const TURN_TIMEOUT_MS = 60 * 60 * 1000;
const RESET_TIMEOUT_MS = 60_000;
const RESTORE_TIMEOUT_MS = 10 * 60 * 1000;
const CLONE_TIMEOUT_MS = 5 * 60 * 1000;
const CHECKOUT_TIMEOUT_MS = 2 * 60 * 1000;
const COMMIT_TIMEOUT_MS = 2 * 60 * 1000;
const HEAD_TIMEOUT_MS = 30_000;
const MCP_WRITE_TIMEOUT_MS = 30_000;
const TRANSCRIPTS_TIMEOUT_MS = 30_000;
const SESSION_SNAPSHOT_TIMEOUT_MS = 10 * 60 * 1000;
/** How long stop waits for the killed turn to flush its items. */
const STOP_SETTLE_MS = 15_000;
const STDERR_TAIL_CHARS = 16_000;
const LOG_TAIL = 2000;
const STATE_KEY = "session";
/** The role's skills (`/run/start`), one key each: they can be large. */
const SKILL_KEY_PREFIX = "skill:";
const SEAL_PROVIDER = "run-session";
/** Remote Control: URL wait, liveness checks, lifetime, shutdown. */
const RC_START_TIMEOUT_MS = 90_000;
const RC_POLL_MS = 2000;
const RC_TICK_MS = 30_000;
export const RC_MAX_MS = 8 * 60 * 60 * 1000;
const RC_EXIT_GRACE_MS = 15_000;
const RC_INTERRUPT_GRACE_MS = 5000;
/** How long stop / suspend wait for Remote Control to wind down. */
const RC_END_SETTLE_MS = 60_000;
const RC_COMMAND_TIMEOUT_MS = 30_000;
const RC_PANE_TAIL = 600;
/**
 * Vault lock: one Remote Control per user at a time (both would share one
 * refresh token, and a rotation by one would log the other out).
 */
const RC_LEASE = RC_LEASE_KEY;
const RC_LEASE_SLACK_MS = 10 * 60 * 1000;
const RC_COMMIT_PROMPT = "Remote Control session";
/** The first prompt of a new Remote Control conversation with history. */
const RC_SEED_INSTRUCTION =
  "Reply with one short line saying you have this context, then wait for the person's instructions.";
/** A turn waits this long for someone else's Claude login refresh. */
const CLAUDE_WAIT_MS = 90_000;
const CLAUDE_WAIT_POLL_MS = 5000;
const CLAUDE_REFRESH_TIMEOUT_MS = 90_000;
const CLAUDE_RECONNECT =
  "The Claude login expired. Reconnect Claude in Settings and try again.";
/** Taking a session over for the workspace identity, at most this often. */
const REHOME_ATTEMPTS = 3;

type SessionStatus =
  | "idle"
  | "running"
  | "stopped"
  | "suspending"
  | "suspended";

/** A Remote Control run (Claude Code interactive in tmux). */
interface RemoteControlState {
  /** Vault credential id the login came from (write-back compare-and-swap). */
  credId?: string;
  /** The login was written to the container (a lost read-back matters). */
  credsWritten?: boolean;
  /** Who started it (only they may start it again while it runs). */
  driverUserId: string;
  /** Per start: a stale launch never touches a newer run. */
  generation: string;
  /** HEAD at launch: the commits made in Remote Control are pushed after. */
  headAtStart?: string;
  /**
   * Whose vault holds the login it runs under and its lease: the session's
   * owner (the workspace identity) at start. Absent (older state) =
   * `driverUserId`, as before one connection per workspace.
   */
  loginUserId?: string;
  name: string;
  /** Vault entry the login came from (`claude-code`, or the older one). */
  provider?: VaultProvider;
  startedAt: number;
  status: "starting" | "active" | "ending";
  /** SHA-256 of the login last synced to the vault (periodic write-back). */
  syncedDigest?: string;
  /** Transcript size at launch (older `bridge_status` lines are skipped). */
  transcriptOffset?: number;
  url?: string;
}

/** The workspace a suspend saved to R2 (restored by the next `prepare`). */
interface SuspendSnapshot {
  key: string;
  /** When it was written (R2 expires it SESSION_SNAPSHOT_DAYS later). */
  savedAt?: number;
  /** The CLI transcript is in it: keep `cliSessionId` after the restore. */
  transcripts: boolean;
}

interface SessionState {
  /** The role may use the web browser (`env.BROWSER`, docs/browser.md). */
  browser?: boolean;
  /** Its tab group's title in the person's own browser (RunStartInput). */
  browserGroup?: string;
  /**
   * The CLI's cumulative `total_cost_usd` after the last turn of the
   * current CLI conversation (Claude Code carries it across `--resume`).
   */
  cliCostUsd?: number;
  cliSessionId?: string;
  /**
   * The session had a CLI conversation that couldn't be restored: the next
   * one starts with `historySeed` (cleared once a new one exists).
   */
  conversationLost?: boolean;
  /**
   * A Remote Control login file may be in the container: nothing else runs
   * until it is deleted (`prepare` deletes it first).
   */
  credentialsOnDisk?: boolean;
  /** The person let this agent use apps on their computer (docs/desktop.md). */
  desktop?: boolean;
  /** What the last push left for the next turn's prompt (shown once). */
  gitNotice?: GitNotice;
  harnessId: RunHarnessId;
  /** Convex's summary of the session, for a conversation that restarts. */
  historySeed?: string;
  /** The running turn's prompt (off the queue), until the turn ends. */
  inFlight?: InFlightTurn;
  /** Container size from the start request: every (re)start uses it. */
  instance: ContainerSize;
  lastActivityAt: number;
  /**
   * The agent's to-do list as last sent (run-todos.ts): the next turn's
   * parser starts from it (Claude's task tools change one item at a time).
   */
  lastTodos?: RunTodo[];
  model?: string;
  organizationId: string;
  /** Absent (older state) reads as bypassPermissions. */
  permissionMode?: WorkerPermissionMode;
  /** Prompts waiting for their turn (the running one is not in here). */
  queue: string[];
  /** The role is read-only: turns never commit or push (changes are discarded). */
  readOnly?: boolean;
  /** The running container has the repo checked out. */
  ready: boolean;
  /**
   * Turns lost to a DO restart and continued in a row (reset when a turn
   * reports its end); `MAX_TURN_RECOVERIES` then the session fails.
   */
  recoveries?: number;
  /** Set while Remote Control runs: turns wait in the queue meanwhile. */
  remoteControl?: RemoteControlState;
  repo: RunRepo;
  /** A message or resume came in while suspending: wake once it is done. */
  resumeAfterSuspend?: boolean;
  /** `{ gitToken, env }`, sealed with CRED_KEY. */
  sealed: EncryptedRecord;
  /** The last `/run/message` ids queued (a retried delivery is not re-queued). */
  seenMessageIds?: string[];
  sessionId: string;
  snapshotKey?: string;
  startedNotified: boolean;
  status: SessionStatus;
  /** Set while suspending (an evicted suspend is finished by the alarm). */
  suspendReason?: SuspendReason;
  /** Set while suspended (and until the next container is ready). */
  suspendSnapshot?: SuspendSnapshot;
  /** `origin/<base>` head the last prompt was told about (git sync). */
  syncedBaseHead?: string;
  /** The session's thread: where files it presents from its sandbox are kept. */
  threadId?: string;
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

/** Whose vault a Remote Control run's login and lease live in. */
const loginOwnerOf = (state: SessionState, rc: RemoteControlState): Owner => ({
  organizationId: state.organizationId,
  userId: rc.loginUserId ?? rc.driverUserId,
});

/** A failed turn's callback fields (`errorCode`, `resetsAt`). */
const failureFields = (
  failure: RunErrorClass | undefined
): { errorCode?: RunErrorClass["errorCode"]; resetsAt?: number } => {
  if (!failure) {
    return {};
  }
  return failure.resetsAt === undefined
    ? { errorCode: failure.errorCode }
    : { errorCode: failure.errorCode, resetsAt: failure.resetsAt };
};

/** It takes no turns: stopped, or saved away (or being saved). */
const isHalted = (status: SessionStatus): boolean =>
  status === "stopped" || status === "suspending" || status === "suspended";

/**
 * Why a turn failed, if it did. The time limit is not a failure: the turn
 * is reported cut off (`cutOff: "timeout"`) and Convex may continue it.
 */
const turnError = (
  summary: TurnSummary,
  result: { exitCode: number; stderrTail: string; timedOut: boolean }
): string | undefined => {
  if (result.timedOut) {
    return;
  }
  if (summary.error) {
    return summary.error;
  }
  if (result.exitCode !== 0) {
    const output = headAndTail(result.stderrTail.trim(), LOG_TAIL);
    return `The CLI exited with code ${result.exitCode}${output ? `: ${output}` : "."}`;
  }
};

/**
 * The turn's final text, plus the files it presents (links or mentions of
 * absolute paths) statted on this computer: never fatal, none elsewhere.
 */
const finalTextOf = (
  container: Container,
  text: string,
  threadId: string | undefined
): { attachments?: PresentedFile[]; text: string } => {
  if (!canPresentFiles(container)) {
    return { text };
  }
  try {
    const attachments = container.presentFiles(text, threadId);
    return attachments.length > 0 ? { text, attachments } : { text };
  } catch (error) {
    logWarning("presenting files failed:", errorMessage(error));
    return { text };
  }
};

/** Deletes the MCP config files (they hold bearer tokens). */
/**
 * A direct folder (no git, desktop app): the user's folder itself becomes
 * the agent's work tree. Only the local runtime's container can do that.
 */
const mountDirectFolder = (container: Container, cloneUrl: string): void => {
  const folder = pathOfFileUrl(cloneUrl);
  if (!(folder && canMountWorkFolder(container))) {
    throw new RunFailure(
      "Working directly in a folder needs the Handoff desktop app."
    );
  }
  container.mountWorkFolder(folder);
};

/** An empty work tree for a session without a repository (no git). */
const prepareScratch = async (container: Container): Promise<void> => {
  if (canMountWorkFolder(container)) {
    container.mountWorkFolder(undefined);
  }
  const made = await runWithTimeout(container, scratchCommand(), {
    timeoutMs: RESET_TIMEOUT_MS,
  });
  if (made.timedOut || made.exitCode !== 0) {
    throw new RunFailure("Could not prepare the scratch workspace.");
  }
};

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

interface McpTurn {
  args: string[];
  /** Variables the CLI reads header values from (Codex). */
  env: Record<string, string>;
  /** Config files were written (deleted again after the turn). */
  written: boolean;
}

const NO_MCP: McpTurn = { args: [], env: {}, written: false };

/**
 * Writes a turn's MCP config files (mode 600, outside the work tree), plus
 * its login and rules files (`extraFiles`: Gemini CLI's login, the Google
 * CLIs' GEMINI.md), and returns the CLI flags; no flags without servers or
 * when writing failed (the turn then runs without MCP rather than failing).
 */
const writeMcpConfig = async (
  container: Container,
  harnessId: RunHarnessId,
  servers: readonly McpServer[],
  secretList: string[],
  plan: boolean,
  extraFiles: readonly McpFile[] = []
): Promise<McpTurn> => {
  const mcp = mcpTurnSetup(harnessId, servers, plan);
  const setup = mcp
    ? { ...mcp, files: [...mcp.files, ...extraFiles] }
    : { args: [], files: [...extraFiles] };
  if (!mcp && extraFiles.length === 0) {
    return NO_MCP;
  }
  const turn = { args: setup.args, env: setup.env ?? {}, written: true };
  if (setup.files.length === 0 && !setup.cursorDeny) {
    return { ...turn, written: false }; // Flags only (Codex): no file.
  }
  try {
    const result = await runWithTimeout(container, mcpWriteCommand(), {
      env: { HOME: AGENT_HOME },
      stdin: new Blob([mcpWriteInput(setup)]).stream(),
      timeoutMs: MCP_WRITE_TIMEOUT_MS,
    });
    if (result.exitCode === 0 && !result.timedOut) {
      return turn;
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
  return NO_MCP;
};

/**
 * Writes the role's skills where the harness looks for them (skills.ts).
 * Best effort: a turn without its skills still runs.
 */
const writeSkills = async (
  container: Container,
  harnessId: RunHarnessId,
  skills: readonly RunSkill[]
): Promise<void> => {
  if (skills.length === 0) {
    return;
  }
  try {
    const result = await runWithTimeout(container, skillsWriteCommand(), {
      env: { HOME: AGENT_HOME },
      stdin: new Blob([skillsWriteInput(harnessId, skills)]).stream(),
      timeoutMs: MCP_WRITE_TIMEOUT_MS,
    });
    if (result.exitCode !== 0 || result.timedOut) {
      logWarning("run skills write failed:", result.stderr.slice(-LOG_TAIL));
    }
  } catch (error) {
    logWarning("run skills write failed:", errorMessage(error));
  }
};

/** The CLI conversation's files in the container (Claude Code only). */
const transcriptPaths = async (
  container: Container,
  state: Pick<SessionState, "cliSessionId" | "harnessId">
): Promise<string[]> => {
  const cmd = transcriptPathsCommand(state.harnessId, state.cliSessionId);
  if (!cmd) {
    return [];
  }
  const result = await runWithTimeout(container, cmd, {
    env: { HOME: AGENT_HOME },
    timeoutMs: TRANSCRIPTS_TIMEOUT_MS,
  });
  return result.exitCode === 0 && !result.timedOut
    ? parseTranscriptPaths(result.stdout)
    : [];
};

/**
 * The state once a suspend saved (or failed to save) the workspace: a cut
 * turn's prompt goes back on the queue unless the saved transcript has it,
 * and without a saved transcript the CLI conversation starts over.
 */
const suspendedState = (
  current: SessionState,
  snapshot: SuspendSnapshot | undefined
): SessionState => {
  const {
    suspendSnapshot: _old,
    inFlight,
    resumeAfterSuspend: _wake,
    suspendReason: _why,
    cliSessionId,
    cliCostUsd,
    ...rest
  } = current;
  const kept = snapshot?.transcripts === true;
  // Claude Code's transcript is also in R2: the next start restores it.
  const keepId = kept || current.harnessId === "claude-code";
  return {
    ...rest,
    status: "suspended",
    ready: false,
    ...(keepId && cliSessionId ? { cliSessionId } : {}),
    ...(keepId && cliCostUsd !== undefined ? { cliCostUsd } : {}),
    queue: queueAfterSuspend({
      harnessId: current.harnessId,
      queue: current.queue,
      transcriptsSaved: kept,
      ...(inFlight ? { inFlight } : {}),
    }),
    ...(snapshot ? { suspendSnapshot: snapshot } : {}),
  };
};

export interface RunStarted {
  runnerName: string;
}

export interface RunQueued {
  /** The `messageId` was queued before: nothing was queued now. */
  duplicate?: boolean;
  /** Turns ahead of this one (0 = it starts now). */
  queued: number;
}

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const remoteControlAccount = (meta: {
  expiresAt?: number;
  subscriptionType?: string;
}): Account => ({
  credentialKind: "full",
  ...(meta.subscriptionType ? { plan: meta.subscriptionType } : {}),
  ...(meta.expiresAt === undefined ? {} : { expiresAt: meta.expiresAt }),
});

/**
 * Refreshes the full Claude login with the CLI itself: in a throwaway
 * config dir (mode 700, deleted after), the login with its expiry forced
 * into the past, one tiny `claude -p` (the CLI refreshes before calling
 * the API), then the rotated login read back. Undefined when it didn't
 * rotate. Token values only travel over exec stdin/stdout.
 */
const refreshClaudeInContainer = async (
  container: Container,
  plaintext: string
): Promise<{ accessToken: string; plaintext: string } | undefined> => {
  const dir = `/tmp/handoff-claude-refresh-${crypto.randomUUID()}`;
  try {
    await writeContainerFile(
      container,
      `${dir}/.credentials.json`,
      forcedRefreshFile(plaintext)
    );
    await runWithTimeout(container, claudeRefreshCommand(), {
      cwd: dir,
      env: claudeRefreshEnv(dir),
      timeoutMs: CLAUDE_REFRESH_TIMEOUT_MS,
    });
    const fileText = await readContainerFile(
      container,
      `${dir}/.credentials.json`
    );
    return refreshedLogin(plaintext, fileText, Date.now());
  } finally {
    await runWithTimeout(container, ["rm", "-rf", dir], {
      timeoutMs: RC_COMMAND_TIMEOUT_MS,
    }).catch(() => undefined);
  }
};

const readContainerFile = async (
  container: Container,
  path: string
): Promise<string> => {
  const result = await runWithTimeout(container, readFileCommand(path), {
    timeoutMs: RC_COMMAND_TIMEOUT_MS,
  });
  return result.exitCode === 0 && !result.timedOut ? result.stdout : "";
};

const writeContainerFile = async (
  container: Container,
  path: string,
  content: string
): Promise<void> => {
  const result = await runWithTimeout(container, writeFileCommand(path), {
    stdin: new Blob([content]).stream(),
    timeoutMs: RC_COMMAND_TIMEOUT_MS,
  });
  if (result.timedOut || result.exitCode !== 0) {
    throw new RunFailure("Could not prepare Claude Code for Remote Control.");
  }
};

/** Trust for the work tree, onboarding done, no bypass disclaimer. */
const seedRemoteControlConfig = async (container: Container): Promise<void> => {
  const [claudeJson, settings] = await Promise.all([
    readContainerFile(container, CLAUDE_JSON_FILE),
    readContainerFile(container, SETTINGS_FILE),
  ]);
  await writeContainerFile(
    container,
    CLAUDE_JSON_FILE,
    seedClaudeJson(claudeJson)
  );
  await writeContainerFile(
    container,
    SETTINGS_FILE,
    seedSettingsJson(settings)
  );
};

const remoteControlAlive = async (container: Container): Promise<boolean> => {
  if (!container.running) {
    return false;
  }
  try {
    const result = await runWithTimeout(container, aliveCommand(), {
      timeoutMs: RC_COMMAND_TIMEOUT_MS,
    });
    return result.exitCode === 0 && !result.timedOut;
  } catch {
    return false;
  }
};

const paneTail = async (
  container: Container,
  secretList: string[]
): Promise<string> => {
  try {
    const result = await runWithTimeout(container, captureCommand(), {
      timeoutMs: RC_COMMAND_TIMEOUT_MS,
    });
    return redactEmails(
      cleanLog(result.stdout.trim(), secretList, RC_PANE_TAIL)
    );
  } catch {
    return "";
  }
};

const waitUntilGone = async (
  container: Container,
  deadline: number
): Promise<void> => {
  if (!(await remoteControlAlive(container)) || Date.now() >= deadline) {
    return;
  }
  await delay(1000);
  return waitUntilGone(container, deadline);
};

/** Graceful `/exit`, then Ctrl+C twice, then tmux goes. */
const quitRemoteControl = async (container: Container): Promise<void> => {
  const steps: [string[], number][] = [
    [exitKeysCommand(), RC_EXIT_GRACE_MS],
    [interruptKeysCommand(), RC_INTERRUPT_GRACE_MS],
  ];
  for (const [keys, grace] of steps) {
    // biome-ignore lint/performance/noAwaitInLoops: one way out after the other
    if (!(await remoteControlAlive(container))) {
      break;
    }
    await runWithTimeout(container, keys, {
      timeoutMs: RC_COMMAND_TIMEOUT_MS,
    }).catch(() => undefined);
    await waitUntilGone(container, Date.now() + grace);
  }
  await runWithTimeout(container, killCommand(), {
    timeoutMs: RC_COMMAND_TIMEOUT_MS,
  }).catch(() => undefined);
};

/** Queues `text`, remembering its `messageId` (the last 20) for dedupe. */
const withMessage = (
  state: SessionState,
  text: string,
  messageId: string | undefined
): SessionState => ({
  ...state,
  queue: [...state.queue, text],
  ...(messageId
    ? {
        seenMessageIds: [...(state.seenMessageIds ?? []), messageId].slice(
          -SEEN_MESSAGE_IDS
        ),
      }
    : {}),
});

/** Which system prompt the turn gets: a scratch space, a plain folder or git. */
const workTreeFlags = (repo: {
  direct?: boolean;
  scratch?: boolean;
}): { folder?: true; scratch?: true } => {
  if (repo.scratch) {
    return { scratch: true };
  }
  return repo.direct ? { folder: true } : {};
};

/** Login files and context files the CLI reads this turn (Google CLIs). */
/** A conversation that had to start over gets the session's history. */
const withHistory = (
  state: Pick<SessionState, "conversationLost" | "historySeed">,
  presetId: string | undefined,
  turn: number,
  prompt: string
): string =>
  !presetId &&
  (state.conversationLost === true || turn > 1) &&
  state.historySeed
    ? seededPrompt(state.historySeed, prompt)
    : prompt;

/** The Google CLIs (desktop app only): their own Google sign-in. */
const isGoogleHarness = (harnessId: RunHarnessId): boolean =>
  harnessId === "antigravity" || harnessId === "gemini-cli";

/**
 * A Google CLI that starts its own interactive sign-in (a link, a prompt
 * for the code) can never finish in a run: `watch` (fed its stdout and
 * stderr) aborts `signal` at once, and the turn fails as a sign-in
 * (`auth`), never retried or relayed. Other harnesses are never watched.
 */
const signInWatch = (
  harnessId: RunHarnessId
): {
  signal: AbortSignal;
  wanted: () => boolean;
  watch: (text: string) => void;
} => {
  const google = isGoogleHarness(harnessId);
  const controller = new AbortController();
  let wanted = false;
  return {
    signal: controller.signal,
    wanted: () => wanted,
    watch: (text) => {
      if (google && !wanted && isSignInPrompt(plainLines(text))) {
        wanted = true;
        controller.abort();
      }
    },
  };
};

const PREFLIGHT_TIMEOUT_MS = 20_000;

/**
 * Before an Antigravity turn: `agy login --status` exactly as the turn will
 * run (its home, files and variables). Signed out there, the turn fails as
 * a sign-in at once, before `agy` could open a browser or wait for a code.
 * An inconclusive check (timeout, can't start) lets the turn run.
 */
const antigravityPreflight = async (
  container: Container,
  env: Record<string, string>
): Promise<void> => {
  let result: Awaited<ReturnType<typeof runWithTimeout>>;
  try {
    result = await runWithTimeout(container, ["agy", "login", "--status"], {
      cwd: WORKDIR,
      env,
      timeoutMs: PREFLIGHT_TIMEOUT_MS,
    });
  } catch {
    return;
  }
  if (!result.timedOut && result.exitCode !== 0) {
    throw new RunFailure(GOOGLE_SIGN_IN_NEEDED, "auth");
  }
};

const turnFiles = (
  state: Pick<SessionState, "harnessId" | "permissionMode" | "repo">,
  credential: HostRunCredential
): McpFile[] => [
  ...(credential.files ?? []),
  ...googleContextFiles({
    harnessId: state.harnessId,
    plan: state.permissionMode === "plan",
    scratch: state.repo.scratch === true,
    folder: state.repo.direct === true,
  }),
];

export class RunSession {
  private active?: ActiveDrain;
  /** When the running turn last sent a heartbeat (or started). */
  private beatAt = 0;
  /** Every run callback goes through it (durable, numbered, in order). */
  private readonly outbox: Outbox<RunCallback>;
  private readonly callbacks: CallbackConfig;
  /**
   * Every write of this session's to-do list, one at a time: a list sent
   * ahead (`run-todos`) and a run callback carrying one never reach Convex
   * together, so the two never contend for the list's row (a write
   * conflict there would make one of them retry, and the list wait).
   */
  private todoLane: Promise<unknown> = Promise.resolve();
  /** The newest `seq` whose list Convex confirmed (in memory). */
  private todosLandedSeq = 0;
  /** The newest `seq` whose list was queued to go ahead (in memory). */
  private todosAheadSeq = 0;
  /** A stop's background half (snapshot, teardown) in progress. */
  private stopping?: Promise<void>;
  /** Remote Control launching / winding down (in memory). */
  private rcStarting?: Promise<void>;
  private rcEnding?: Promise<void>;
  /** A suspend in progress (in memory; the state says `suspending`). */
  private suspending?: Promise<void>;
  private readonly ctx: DurableObjectState;
  private readonly env: Env;
  private secrets?: RunSecrets;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
    const config = {
      siteUrl: env.CONVEX_SITE_URL,
      secret: env.SERVICE_SECRET,
    };
    this.callbacks = config;
    this.outbox = createOutbox<RunCallback>({
      storage: ctx.storage.kv,
      send: (payload) => this.sendRun(payload),
      onArm: (at) => this.armOutboxAlarm(at),
    });
  }

  /**
   * The one alarm of this DO: at `at`, or earlier when the outbox wants to
   * retry a callback before then. Every alarm is set through here.
   */
  private async armAlarm(at: number): Promise<void> {
    const wake = this.outbox.wakeAt();
    await this.ctx.storage.setAlarm(
      wake === undefined ? at : Math.min(at, wake)
    );
  }

  /** No more alarm needed, unless a callback still waits for delivery. */
  private async clearAlarm(): Promise<void> {
    const wake = this.outbox.wakeAt();
    if (wake === undefined) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    await this.ctx.storage.setAlarm(wake);
  }

  /** The outbox's retry time: the alarm moves earlier, never later. */
  private async armOutboxAlarm(at: number): Promise<void> {
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > at) {
      await this.ctx.storage.setAlarm(at);
    }
  }

  /** Sends what it can before going on: never throws, waits at most 10 s. */
  private flushOutbox(options?: { force?: boolean }): Promise<void> {
    return settle(this.outbox.drain(options), OUTBOX_FLUSH_MS);
  }

  /**
   * `POST /run/status`: what this DO knows about the session, for Convex's
   * watchdog. `flush` sends pending callbacks first (ignoring the backoff).
   * Read-only otherwise: another identity's session answers 404.
   */
  async status(input: RunStatusInput): Promise<Result<RunStatusReply>> {
    const state = this.load();
    if (!state) {
      return ok({ exists: false });
    }
    if (sessionOwnership(state, input) === "other") {
      return fail(404, "not_found", "No such session.");
    }
    if (input.flush) {
      await this.flushOutbox({ force: true });
    }
    const latest = this.load() ?? state;
    const lastTerminal = this.outbox.lastTerminal();
    return ok({
      exists: true,
      status: latest.status,
      turns: latest.turns,
      queueLength: latest.queue.length,
      inFlight: latest.inFlight !== undefined,
      active: this.active !== undefined,
      lastActivityAt: latest.lastActivityAt,
      outbox: this.outbox.status(),
      ...(lastTerminal ? { lastTerminal } : {}),
    });
  }

  async start(input: RunStartInput): Promise<Result<RunStarted>> {
    const runnerName = sessionRunnerName(input.sessionId);
    const existing = this.load();
    if (existing) {
      if (!(await this.ownedState(input))) {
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
      ...(input.permissionMode ? { permissionMode: input.permissionMode } : {}),
      ...(input.readOnly ? { readOnly: true } : {}),
      ...(input.browser ? { browser: true } : {}),
      ...(input.browserGroup ? { browserGroup: input.browserGroup } : {}),
      ...(input.desktop ? { desktop: true } : {}),
      ...(input.snapshotKey ? { snapshotKey: input.snapshotKey } : {}),
      ...(input.threadId ? { threadId: input.threadId } : {}),
    });
    this.secrets = secrets;
    this.saveSkills(input.skills ?? []);
    await this.kick();
    return ok({ runnerName });
  }

  async message(input: RunMessageInput): Promise<Result<RunQueued>> {
    const first = await this.ownedState(input);
    if (!first) {
      return fail(404, "not_found", "No such session.");
    }
    const { messageId } = input;
    if (messageId && first.seenMessageIds?.includes(messageId)) {
      // A retried delivery of a message already queued.
      return ok({ queued: first.queue.length, duplicate: true });
    }
    if (first.status === "stopped") {
      return fail(409, "invalid_state", "This session was stopped.");
    }
    if (input.permissionMode) {
      const { permissionMode } = input;
      this.update((current) => ({ ...current, permissionMode }));
    }
    if (input.readOnly !== undefined) {
      const { readOnly } = input;
      this.update((current) => {
        const { readOnly: _old, ...rest } = current;
        return readOnly ? { ...rest, readOnly: true } : rest;
      });
    }
    if (input.browser !== undefined) {
      const { browser } = input;
      this.update((current) => {
        const { browser: _old, ...rest } = current;
        return browser ? { ...rest, browser: true } : rest;
      });
    }
    if (input.desktop !== undefined) {
      const { desktop } = input;
      this.update((current) => {
        const { desktop: _old, ...rest } = current;
        return desktop ? { ...rest, desktop: true } : rest;
      });
    }
    if (input.fetchRefs) {
      // Replaces the refs every later turn fetches first.
      const { fetchRefs } = input;
      this.update((current) => ({
        ...current,
        repo: { ...current.repo, fetchRefs },
      }));
    }
    await this.storeSecrets(first, input);
    // Re-read after the await: a suspend may have moved on meanwhile.
    const loaded = this.load() ?? first;
    if (loaded.status === "stopped") {
      return fail(409, "invalid_state", "This session was stopped.");
    }
    if (messageId && loaded.seenMessageIds?.includes(messageId)) {
      // The same message came in twice at once: the first one queued it.
      return ok({ queued: loaded.queue.length, duplicate: true });
    }
    if (loaded.status === "suspending") {
      // Don't wait for the snapshot: queue it, wake when the suspend is done.
      const queued = this.update((current) => ({
        ...withMessage(current, input.text, messageId),
        resumeAfterSuspend: true,
      }));
      return ok({ queued: queued?.queue.length ?? 1 });
    }
    // A message wakes a suspended session (the turn restores the workspace).
    const state = loaded.status === "suspended" ? this.wake(loaded) : loaded;
    const next = this.update((current) =>
      withMessage(current, input.text, messageId)
    );
    await this.kick();
    const ahead = (next?.queue.length ?? 1) - 1;
    return ok({ queued: ahead + (state.status === "running" ? 1 : 0) });
  }

  /** Seals a fresh git token / MCP servers a request brought. */
  private async storeSecrets(
    state: SessionState,
    input: { gitToken?: string; historySeed?: string; mcpServers?: McpServer[] }
  ): Promise<void> {
    if (input.historySeed) {
      const { historySeed } = input;
      this.update((current) => ({ ...current, historySeed }));
    }
    if (!(input.gitToken || input.mcpServers)) {
      return;
    }
    const secrets = {
      ...(await this.unseal(state)),
      ...(input.gitToken ? { gitToken: input.gitToken } : {}),
      ...(input.mcpServers ? { mcpServers: input.mcpServers } : {}),
    };
    const sealed = await this.seal(state, secrets);
    this.secrets = secrets;
    this.update((current) => ({ ...current, sealed }));
  }

  /** Doesn't wait for a suspend in progress: it sees `stopped` and cleans up. */
  async stop(input: RunStopInput): Promise<Result<{ stopped: boolean }>> {
    const state = await this.ownedState(input);
    if (!state) {
      return fail(404, "not_found", "No such session.");
    }
    if (state.status === "stopped") {
      return ok({ stopped: false });
    }
    this.update((current) => {
      const { inFlight: _cut, resumeAfterSuspend: _wake, ...rest } = current;
      return { ...rest, status: "stopped", queue: [] };
    });
    const run = this.active;
    run?.controller.abort();
    // The alarm finishes a stop the DO was evicted in the middle of.
    await this.armAlarm(Date.now() + TICK_MS);
    const work = this.finishStop(state, run)
      .catch((error: unknown) => {
        logWarning("run stop failed:", errorMessage(error));
      })
      .finally(() => {
        if (this.stopping === work) {
          this.stopping = undefined;
        }
      });
    this.stopping = work;
    this.ctx.waitUntil(work);
    return ok({ stopped: true });
  }

  /**
   * The background half of a stop: the cut turn settles, Remote Control
   * hands its login back, the workspace and transcript are kept in R2 (a
   * reopen continues them; the bucket's 30-day expiry cleans up) and the
   * container goes. A reopen asked for meanwhile runs right after.
   */
  private async finishStop(
    state: SessionState,
    run: ActiveDrain | undefined
  ): Promise<void> {
    if (run) {
      await settle(run.promise, STOP_SETTLE_MS);
    }
    // Remote Control: hand the (maybe refreshed) login back first.
    await this.endRemoteControlFor("session-ended");
    await this.saveAndFree();
    const after = this.load();
    if (after?.resumeAfterSuspend) {
      // Reopened while stopping: no `stopped` (Convex already reopened it).
      this.reopen(after);
      await this.kick(true);
    } else {
      this.post(after ?? state, { event: "stopped" });
      await this.clearAlarm();
    }
    await this.flushOutbox();
  }

  /**
   * Saves the workspace (+ CLI transcript) to the session snapshot when the
   * container has it checked out (else an older snapshot stands), then
   * destroys the container.
   */
  private async saveAndFree(): Promise<void> {
    const latest = this.load();
    const snapshot = latest?.ready
      ? await this.saveSessionSnapshot(latest)
      : latest?.suspendSnapshot;
    await this.destroyContainer();
    this.update((current) => {
      const { suspendSnapshot: _old, ...rest } = current;
      return {
        ...rest,
        ready: false,
        ...(snapshot ? { suspendSnapshot: snapshot } : {}),
      };
    });
  }

  /**
   * Stopped -> idle: a finished or failed session comes back. The next
   * drain restores the kept snapshot (and `--resume`s its transcript), or
   * clones the work branch and starts a new CLI conversation.
   */
  private reopen(state: SessionState): SessionState {
    // Claude Code's transcript is also in R2: the next start restores it.
    const kept =
      state.suspendSnapshot?.transcripts === true ||
      state.harnessId === "claude-code";
    const next =
      this.update((current) => {
        const {
          inFlight: _cut,
          resumeAfterSuspend: _wake,
          suspendReason: _why,
          remoteControl: _rc,
          cliSessionId,
          cliCostUsd,
          ...rest
        } = current;
        return {
          ...rest,
          status: "idle",
          ready: false,
          queue: [],
          lastActivityAt: Date.now(),
          ...(kept && cliSessionId ? { cliSessionId } : {}),
          ...(kept && cliCostUsd !== undefined ? { cliCostUsd } : {}),
        };
      }) ?? state;
    this.post(next, { event: "resumed" });
    return next;
  }

  /**
   * `POST /run/suspend`: returns at once; in the background it kills the
   * running turn, saves the work tree and the CLI transcript to R2 and
   * destroys the container, then posts `suspended`. Queued prompts wait for
   * the resume. Idempotent.
   */
  async suspend(
    input: RunSuspendInput
  ): Promise<Result<{ suspended: boolean }>> {
    const state = await this.ownedState(input);
    if (!state) {
      return fail(404, "not_found", "No such session.");
    }
    if (state.status === "stopped") {
      return fail(409, "invalid_state", "This session was stopped.");
    }
    if (state.status === "suspending" || state.status === "suspended") {
      return ok({ suspended: false });
    }
    // Marks the state `suspending` synchronously, then runs in the background.
    this.suspendNow("manual");
    return ok({ suspended: true });
  }

  /**
   * `POST /run/resume`: wakes a suspended session. Queued prompts run now;
   * otherwise the container is brought back (workspace + transcript
   * restored) and waits for the next message. During a suspend it only
   * marks the session to wake once the snapshot is saved. Idempotent.
   */
  async resume(input: RunResumeInput): Promise<Result<{ resumed: boolean }>> {
    const first = await this.ownedState(input);
    if (!first) {
      return fail(404, "not_found", "No such session.");
    }
    await this.storeSecrets(first, input);
    if (this.load()?.status === "stopped") {
      // Reopen a finished / failed session (after a stop in progress).
      if (this.stopping) {
        this.update((current) => ({ ...current, resumeAfterSuspend: true }));
        return ok({ resumed: true });
      }
      this.reopen(this.load() ?? first);
      await this.kick(true);
      await this.flushOutbox();
      return ok({ resumed: true });
    }
    const state = this.load() ?? first;
    if (state.status === "suspending") {
      this.update((current) => ({ ...current, resumeAfterSuspend: true }));
      return ok({ resumed: true });
    }
    if (state.status !== "suspended") {
      return ok({ resumed: false });
    }
    this.wake(state);
    await this.kick(true);
    await this.flushOutbox();
    return ok({ resumed: true });
  }

  /** Suspended -> idle (the next drain restores the container). */
  private wake(state: SessionState): SessionState {
    const next =
      this.update((current) => ({
        ...current,
        status: "idle",
        ready: false,
        lastActivityAt: Date.now(),
      })) ?? state;
    this.post(next, { event: "resumed" });
    return next;
  }

  /**
   * Suspends in the background (one at a time; a second call joins it).
   * The state says `suspending` until done, and the alarm finishes a
   * suspend the DO was evicted in the middle of.
   */
  private suspendNow(reason: SuspendReason): Promise<void> {
    if (this.suspending) {
      return this.suspending;
    }
    const work = this.doSuspend(reason)
      .catch((error: unknown) => {
        logWarning("run suspend failed:", errorMessage(error));
      })
      .finally(() => {
        if (this.suspending === work) {
          this.suspending = undefined;
        }
      });
    this.suspending = work;
    this.ctx.waitUntil(work);
    return work;
  }

  private async doSuspend(reason: SuspendReason): Promise<void> {
    const before = this.load();
    if (
      !before ||
      before.status === "stopped" ||
      before.status === "suspended"
    ) {
      return;
    }
    // Synchronous, before any await: nothing new starts from here on.
    this.update((current) => ({
      ...current,
      status: "suspending",
      suspendReason: current.suspendReason ?? reason,
    }));
    // Evicted mid-suspend: the alarm runs it again.
    await this.armAlarm(Date.now() + TICK_MS);
    // Remote Control ends first (the login goes back to the vault; the
    // snapshot never holds credentials).
    await this.endRemoteControlFor("session-ended");
    const run = this.active;
    run?.controller.abort();
    if (run) {
      await settle(run.promise, STOP_SETTLE_MS);
    }
    const latest = this.load() ?? before;
    if (latest.status === "stopped") {
      return; // Stopped meanwhile: stop cleaned up.
    }
    const snapshot = latest.ready
      ? await this.saveSessionSnapshot(latest)
      : latest.suspendSnapshot; // Never got ready again: the old one stands.
    await this.destroyContainer();
    const after = this.load();
    if (!after || after.status === "stopped") {
      // Stopped meanwhile: the snapshot is kept for a reopen.
      if (after && snapshot) {
        this.update((current) => ({
          ...current,
          ready: false,
          suspendSnapshot: snapshot,
        }));
      }
      return;
    }
    // No await from reading `after` to the wake: a message arriving later
    // sees `suspended` and wakes the session itself.
    const suspended = this.update((current) =>
      suspendedState(current, snapshot)
    );
    if (!suspended) {
      return;
    }
    const savedAt = suspended.suspendSnapshot?.savedAt;
    this.post(suspended, {
      event: "suspended",
      reason: after.suspendReason ?? reason,
      ...(savedAt === undefined ? {} : { snapshotSavedAt: savedAt }),
    });
    if (after.resumeAfterSuspend) {
      this.wake(suspended);
      await this.kick(true);
    } else {
      await this.clearAlarm();
    }
    await this.flushOutbox();
  }

  /**
   * Streams the work tree, tool caches and CLI transcript into R2; undefined
   * when it failed (the resume then clones and the conversation starts over).
   */
  private async saveSessionSnapshot(
    state: SessionState
  ): Promise<SuspendSnapshot | undefined> {
    const container = getContainer(this.ctx);
    // A direct folder is the user's own: never archived (the transcript is
    // kept in R2 after every turn).
    if (!container.running || state.repo.direct) {
      return;
    }
    const key = sessionSnapshotKey(state);
    try {
      const transcripts = await transcriptPaths(container, state);
      const result = await runStreaming<StagedUpload>(
        container,
        sessionSnapshotCommand(transcripts),
        {
          stderr: "pipe",
          timeoutMs: SESSION_SNAPSHOT_TIMEOUT_MS,
          consume: (stdout) =>
            stageMultipartUpload(this.env.REPO_SNAPSHOTS, key, stdout),
        }
      );
      const upload = result.value;
      const failed =
        result.timedOut ||
        result.exitCode !== 0 ||
        result.consumeError !== undefined ||
        !upload;
      if (failed) {
        await upload?.abort();
        logWarning(
          `run suspend snapshot failed (exit ${result.exitCode}):`,
          cleanLog(
            result.consumeError === undefined
              ? result.stderrTail
              : errorMessage(result.consumeError),
            [],
            LOG_TAIL
          )
        );
        await this.deleteSessionSnapshot(state);
        return;
      }
      await upload.complete();
      return { key, savedAt: Date.now(), transcripts: transcripts.length > 0 };
    } catch (error) {
      logWarning("run suspend snapshot failed:", errorMessage(error));
      await this.deleteSessionSnapshot(state);
    }
  }

  private async deleteSessionSnapshot(state: SessionState): Promise<void> {
    try {
      await this.env.REPO_SNAPSHOTS.delete(sessionSnapshotKey(state));
    } catch (error) {
      logWarning("run session snapshot delete failed:", errorMessage(error));
    }
  }

  // --- Remote Control ("Continue in Claude") ---------------------------------------

  /**
   * `POST /run/remote-control/start`: checks and claims at once, then
   * launches in the background (the URL comes as `remote-control-started`).
   * Refused while a turn runs or waits ("busy": the person retries once the
   * worker is idle), for other harnesses, without a CLI conversation, or
   * without the driver's claude.ai login (`not_logged_in`). Idempotent per
   * session: a repeated (or concurrent) start by the same driver only
   * refreshes the git token and never gives up the first call's lease.
   */
  async startRemoteControl(
    input: RemoteControlStartInput
  ): Promise<Result<{ starting: boolean }>> {
    const state = await this.ownedState(input);
    if (!state) {
      return fail(404, "not_found", "No such session.");
    }
    const refused = this.remoteControlRefusal(state, input.driverUserId);
    if (refused) {
      return refused;
    }
    await this.storeSecrets(state, input);
    if (state.remoteControl) {
      return ok({ starting: false }); // Same driver: already on.
    }
    // The session owner's login (the workspace connection), whoever drives.
    const driver = {
      organizationId: state.organizationId,
      userId: state.userId,
    };
    const vault = this.vaultOf(driver);
    if (!(await vault.hasRemoteControlLogin())) {
      return fail(
        409,
        "not_logged_in",
        "Remote Control needs Claude connected with a claude.ai sign-in. Reconnect Claude first."
      );
    }
    // Keyed by session: a concurrent start of this session gets it too.
    const leased = await vault.acquireRemoteControlLease(
      state.sessionId,
      Date.now() + RC_MAX_MS + RC_LEASE_SLACK_MS
    );
    if (leased === "refreshing") {
      return fail(
        409,
        "busy",
        "The Claude login is being refreshed. Try again in a moment."
      );
    }
    if (leased === "busy") {
      return fail(
        409,
        "busy",
        "The Claude account is already in Remote Control in another session. End that one first."
      );
    }
    // Re-check after the awaits: a turn (or a concurrent start) came first.
    const latest = this.load();
    if (latest?.remoteControl) {
      // Same driver: that start owns the (shared) lease; keep it.
      return latest.remoteControl.driverUserId === input.driverUserId
        ? ok({ starting: false })
        : this.releaseLeaseWith(
            driver,
            state.sessionId,
            fail(409, "busy", "Someone else has this session in Claude Code.")
          );
    }
    const again =
      latest && this.remoteControlRefusal(latest, input.driverUserId);
    if (!latest || again) {
      return this.releaseLeaseWith(
        driver,
        state.sessionId,
        again ?? fail(404, "not_found", "No such session.")
      );
    }
    // A suspended (or finished / failed) session comes back first: the
    // launch restores it.
    if (latest.status === "suspended") {
      this.wake(latest);
    } else if (latest.status === "stopped") {
      this.reopen(latest);
    }
    const generation = crypto.randomUUID();
    this.update((current) => ({
      ...current,
      remoteControl: {
        status: "starting",
        driverUserId: input.driverUserId,
        loginUserId: driver.userId,
        generation,
        name: input.name,
        startedAt: Date.now(),
      },
    }));
    await this.armAlarm(Date.now() + RC_TICK_MS);
    const work = this.launchRemoteControl(generation).finally(() => {
      if (this.rcStarting === work) {
        this.rcStarting = undefined;
      }
    });
    this.rcStarting = work;
    this.ctx.waitUntil(work);
    return ok({ starting: true });
  }

  /**
   * `POST /run/remote-control/stop`: winds it down in the background (a
   * fresh git token is kept for the push after it). `stopping: false` =
   * nothing runs here (Convex may then mark it ended).
   */
  async stopRemoteControl(
    input: RemoteControlStopInput
  ): Promise<Result<{ stopping: boolean }>> {
    const state = await this.ownedState(input);
    if (!state) {
      return fail(404, "not_found", "No such session.");
    }
    await this.storeSecrets(state, input);
    if (!this.load()?.remoteControl) {
      return ok({ stopping: false });
    }
    this.endRemoteControl("stopped");
    return ok({ stopping: true });
  }

  private async releaseLeaseWith<T>(
    driver: Owner,
    sessionId: string,
    result: Result<T>
  ): Promise<Result<T>> {
    await this.vaultOf(driver)
      .releaseLogin(RC_LEASE, sessionId)
      .catch((failure: unknown) =>
        logWarning(
          "remote control lease release failed:",
          errorMessage(failure)
        )
      );
    return result;
  }

  /** Why Remote Control can't start now (another driver's run: busy). */
  private remoteControlRefusal(
    state: SessionState,
    driverUserId: string
  ): Result<{ starting: boolean }> | undefined {
    if (state.status === "stopped" && this.stopping) {
      return fail(
        409,
        "busy",
        "The session is still stopping. Try again in a moment."
      );
    }
    if (state.harnessId !== "claude-code") {
      return fail(
        400,
        "bad_request",
        "Continue in Claude only works for Claude Code workers."
      );
    }
    if (hostLoginsOf(this.env)) {
      // It would need the full login (refresh token) in the sandbox.
      return fail(
        400,
        "bad_request",
        "Continue in Claude isn't available in the desktop app yet."
      );
    }
    if (state.remoteControl) {
      return state.remoteControl.driverUserId === driverUserId
        ? undefined
        : fail(409, "busy", "Someone else has this session in Claude Code.");
    }
    if (state.status === "suspending") {
      return fail(
        409,
        "busy",
        "The session is being paused. Try again in a moment."
      );
    }
    if (this.active || state.status === "running" || state.queue.length > 0) {
      return fail(
        409,
        "busy",
        "The worker is busy with a turn. Try again when it is idle."
      );
    }
  }

  /** This launch's run is still the current one and still starting. */
  private isLaunching(generation: string): boolean {
    const rc = this.load()?.remoteControl;
    return rc?.generation === generation && rc.status === "starting";
  }

  /**
   * Restores the workspace if needed, clears stray processes, writes the
   * driver's login (mode 600) and the config seeds, starts the CLI in tmux
   * and waits up to 90 s for the session URL. Every step re-checks the
   * generation: a stale launch never writes a login. Any failure ends
   * Remote Control with an error.
   */
  private async launchRemoteControl(generation: string): Promise<void> {
    const state = this.load();
    const rc = state?.remoteControl;
    if (!(state && rc)) {
      return;
    }
    let secretList: string[] = [];
    try {
      const secrets = await this.unseal(state);
      secretList = secretsOf([
        ...Object.values(secrets.env),
        ...(secrets.gitToken
          ? [secrets.gitToken, gitAuthHeader(secrets.gitToken)]
          : []),
      ]);
      await this.prepare(secrets, new AbortController().signal, secretList);
      if (!this.isLaunching(generation)) {
        return; // Stopped meanwhile: the end cleans up.
      }
      // No conversation to resume (never had one, or it wasn't kept): a
      // fresh one, whose id is recorded once it connects.
      const cliSessionId = this.load()?.cliSessionId;
      const driver = loginOwnerOf(state, rc);
      const stored = await this.vaultOf(driver).remoteControlLogin(driver);
      if (!stored) {
        throw new RunFailure(
          "Claude isn't connected with a claude.ai sign-in anymore."
        );
      }
      secretList = secretsOf([
        ...secretList,
        ...credentialSecrets(stored.plaintext),
      ]);
      const container = getContainer(this.ctx);
      const digest = await this.writeLogin(container, generation, stored);
      if (digest === undefined) {
        return; // Stopped meanwhile.
      }
      const size = await runWithTimeout(
        container,
        transcriptSizeCommand(cliSessionId ?? ""),
        { timeoutMs: RC_COMMAND_TIMEOUT_MS }
      );
      const offset = parseSize(size.stdout);
      await runWithTimeout(container, killCommand(), {
        timeoutMs: RC_COMMAND_TIMEOUT_MS,
      });
      const latestState = this.load();
      const seed =
        !cliSessionId &&
        (latestState?.conversationLost === true ||
          (latestState?.turns ?? 0) > 0)
          ? latestState?.historySeed
          : undefined;
      const launch = await runWithTimeout(
        container,
        launchCommand(
          cliSessionId,
          rc.name,
          seed ? seededPrompt(seed, RC_SEED_INSTRUCTION) : undefined
        ),
        {
          env: remoteControlEnv(secrets.env, CONFLICTING_ENV),
          timeoutMs: RC_COMMAND_TIMEOUT_MS,
        }
      );
      if (launch.timedOut || launch.exitCode !== 0) {
        throw new RunFailure(
          `Could not start Claude Code (exit ${launch.exitCode}): ${cleanLog(launch.stderr, secretList, LOG_TAIL)}`
        );
      }
      if (!this.isLaunching(generation)) {
        // Stopped while launching, after its shutdown already ran: same
        // clean-up (read the login back, delete it).
        await quitRemoteControl(container);
        await this.returnCredentials(container, state, {
          ...rc,
          credId: stored.credId,
          provider: stored.provider,
          credsWritten: true,
          syncedDigest: digest,
        });
        return;
      }
      this.updateRemoteControlIf(generation, { transcriptOffset: offset });
      const url = await this.waitForBridgeUrl(
        container,
        {
          cliSessionId: cliSessionId ?? "",
          offset,
          deadline: Date.now() + RC_START_TIMEOUT_MS,
          generation,
        },
        secretList
      );
      if (!url) {
        return; // Stopped meanwhile.
      }
      if (!cliSessionId) {
        await this.adoptNewConversation(container, generation);
      }
      const active = this.updateRemoteControlIf(generation, {
        status: "active",
        url,
      });
      if (active) {
        this.post(active, { event: "remote-control-started", url });
      }
    } catch (error) {
      this.failLaunch(generation, error, secretList);
    }
  }

  /** A launch failed: ends this generation's run with a scrubbed error. */
  private failLaunch(
    generation: string,
    error: unknown,
    secretList: string[]
  ): void {
    const message =
      error instanceof RunFailure
        ? error.message
        : `Remote Control failed to start: ${errorMessage(error)}`;
    if (!(error instanceof RunFailure)) {
      logWarning(
        "remote control start failed:",
        cleanLog(message, secretList, MAX_RUN_ERROR)
      );
    }
    if (this.load()?.remoteControl?.generation === generation) {
      this.endRemoteControl(
        "error",
        cleanLog(message, secretList, MAX_RUN_ERROR)
      );
    }
  }

  /**
   * Clears stray processes, keeps config dirs out of git, seeds the CLI
   * config, then (still this generation) writes the login file. Returns
   * the login's digest, or undefined when the run was stopped meanwhile.
   */
  private async writeLogin(
    container: Container,
    generation: string,
    stored: { credId: string; plaintext: string; provider: VaultProvider }
  ): Promise<string | undefined> {
    const head = await this.currentHead();
    // Nothing from earlier turns may outlive into the window the login
    // sits on disk; the work tree never commits a config dir.
    await runWithTimeout(container, killStrayCommand(), {
      timeoutMs: RC_COMMAND_TIMEOUT_MS,
    });
    await runWithTimeout(container, gitExcludeCommand(), {
      timeoutMs: RC_COMMAND_TIMEOUT_MS,
    });
    await seedRemoteControlConfig(container);
    if (!this.isLaunching(generation)) {
      return;
    }
    const digest = await credentialsDigest(stored.plaintext);
    this.update((current) =>
      current.remoteControl?.generation === generation
        ? {
            ...current,
            credentialsOnDisk: true,
            remoteControl: {
              ...current.remoteControl,
              credId: stored.credId,
              provider: stored.provider,
              credsWritten: true,
              syncedDigest: digest,
              ...(head ? { headAtStart: head } : {}),
            },
          }
        : current
    );
    await writeContainerFile(
      container,
      CREDENTIALS_FILE,
      credentialsFileContent(stored.plaintext)
    );
    return digest;
  }

  /** A fresh Remote Control conversation becomes the session's CLI one. */
  private async adoptNewConversation(
    container: Container,
    generation: string
  ): Promise<void> {
    const found = await runWithTimeout(container, newTranscriptIdCommand(), {
      timeoutMs: RC_COMMAND_TIMEOUT_MS,
    });
    const id = parseTranscriptId(found.stdout);
    if (!(id && this.load()?.remoteControl?.generation === generation)) {
      return;
    }
    this.update((current) => {
      const { cliCostUsd: _other, conversationLost: _found, ...rest } = current;
      return { ...rest, cliSessionId: id };
    });
  }

  /**
   * Polls the transcript for the `bridge_status` URL. Undefined when the
   * run was stopped meanwhile; throws when the CLI exits or the deadline
   * passes (with the pane's last lines, scrubbed).
   */
  private async waitForBridgeUrl(
    container: Container,
    probe: {
      cliSessionId: string;
      deadline: number;
      generation: string;
      offset: number;
    },
    secretList: string[]
  ): Promise<string | undefined> {
    if (!this.isLaunching(probe.generation)) {
      return;
    }
    const found = await runWithTimeout(
      container,
      bridgeProbeCommand(probe.cliSessionId, probe.offset),
      { timeoutMs: RC_COMMAND_TIMEOUT_MS }
    );
    const url = parseBridgeUrl(found.stdout);
    if (url) {
      return url;
    }
    if (!(await remoteControlAlive(container))) {
      throw new RunFailure(
        "Claude Code exited before Remote Control connected. Check that your Claude plan includes Remote Control, then try again."
      );
    }
    if (Date.now() >= probe.deadline) {
      const pane = await paneTail(container, secretList);
      throw new RunFailure(
        `Remote Control didn't connect within ${Math.round(RC_START_TIMEOUT_MS / 1000)} seconds.${pane ? ` Last screen: ${pane}` : ""}`
      );
    }
    await delay(RC_POLL_MS);
    return this.waitForBridgeUrl(container, probe, secretList);
  }

  /**
   * Alarm while Remote Control runs: lifetime, liveness, lost launches, and
   * the login written back to the vault whenever the CLI rotated it.
   */
  private async remoteControlTick(rc: RemoteControlState): Promise<void> {
    await this.armAlarm(Date.now() + RC_TICK_MS);
    if (rc.status === "ending") {
      // Evicted mid-shutdown: finish it.
      await (this.rcEnding ?? this.endRemoteControl("stopped"));
      return;
    }
    if (rc.status === "starting") {
      const lost =
        !this.rcStarting &&
        Date.now() - rc.startedAt > RC_START_TIMEOUT_MS + RC_TICK_MS;
      if (lost) {
        await this.endRemoteControl(
          "error",
          "Remote Control was interrupted while starting. Try again."
        );
      }
      return;
    }
    if (Date.now() - rc.startedAt >= RC_MAX_MS) {
      await this.endRemoteControl("timeout");
      return;
    }
    const container = getContainer(this.ctx);
    if (!(await remoteControlAlive(container))) {
      await this.endRemoteControl("exited");
      return;
    }
    holdInMemory(container);
    await this.saveTranscript(container, true);
    const state = this.load();
    if (state?.remoteControl) {
      try {
        const fileText = await readContainerFile(container, CREDENTIALS_FILE);
        await this.syncCredentials(state, state.remoteControl, fileText);
      } catch (failure) {
        logWarning(
          "remote control credentials sync failed:",
          errorMessage(failure)
        );
      }
    }
  }

  /**
   * Writes the login in `fileText` to the vault when it differs from what
   * was last synced (compare-and-swap on the vault record: a newer login
   * or a disconnect wins, and then nothing is written any more). Throws
   * when the vault write fails.
   */
  private async syncCredentials(
    state: SessionState,
    rc: RemoteControlState,
    fileText: string
  ): Promise<LoginReadBack> {
    const check = parseClaudeCredentials(fileText);
    if (!(check.ok && rc.credId)) {
      return { kind: "unread" };
    }
    const digest = await credentialsDigest(check.plaintext);
    if (digest === rc.syncedDigest) {
      return { kind: "unchanged" };
    }
    const driver = loginOwnerOf(state, rc);
    const credId = await this.vaultOf(driver).swapCredential(
      driver,
      rc.provider ?? REMOTE_CONTROL_PROVIDER,
      rc.credId,
      check.plaintext,
      { account: remoteControlAccount(check.meta) }
    );
    this.updateRemoteControlIf(rc.generation, {
      syncedDigest: digest,
      ...(credId ? { credId } : { credId: undefined }),
    });
    return { kind: "rotated", saved: true };
  }

  /** Ends Remote Control (if on) and waits for it, bounded. */
  private async endRemoteControlFor(
    reason: RemoteControlEndReason
  ): Promise<void> {
    if (!this.load()?.remoteControl) {
      return;
    }
    await settle(this.endRemoteControl(reason), RC_END_SETTLE_MS);
  }

  /** One shutdown at a time; a second call joins it. */
  private endRemoteControl(
    reason: RemoteControlEndReason,
    error?: string
  ): Promise<void> {
    if (this.rcEnding) {
      return this.rcEnding;
    }
    const work = this.doEndRemoteControl(reason, error)
      .catch((failure: unknown) => {
        logWarning("remote control shutdown failed:", errorMessage(failure));
      })
      .finally(() => {
        if (this.rcEnding === work) {
          this.rcEnding = undefined;
        }
      });
    this.rcEnding = work;
    this.ctx.waitUntil(work);
    return work;
  }

  /**
   * `/exit` (then Ctrl+C, then kill), the login read back to the vault and
   * deleted, changes committed (tokens scrubbed) and pushed unless the
   * session itself is ending. Whatever fails, the lease is released, the
   * state cleared and `remote-control-ended` posted (`credentialsLost` only
   * when the CLI rotated the login and the vault never got it), then queued
   * turns run.
   */
  private async doEndRemoteControl(
    reason: RemoteControlEndReason,
    error?: string
  ): Promise<void> {
    const before = this.load();
    if (!before?.remoteControl) {
      return;
    }
    const { generation } = before.remoteControl;
    this.updateRemoteControlIf(generation, { status: "ending" });
    if (this.rcStarting) {
      // The launch sees `ending` within one poll and returns.
      await settle(this.rcStarting, RC_COMMAND_TIMEOUT_MS);
    }
    const state = this.load() ?? before;
    const rc = state.remoteControl ?? before.remoteControl;
    let result: RunResult | undefined;
    let pushError: string | undefined;
    let credentialsLost = false;
    try {
      const container = getContainer(this.ctx);
      if (container.running) {
        await quitRemoteControl(container);
        await this.saveTranscript(container);
      }
      const returned = await this.returnCredentials(container, state, rc);
      credentialsLost = returned.lost;
      const pushes =
        reason !== "session-ended" &&
        reason !== "error" &&
        !isHalted(state.status) &&
        container.running;
      if (pushes) {
        ({ result, error: pushError } = await this.pushAfterRemoteControl(
          state,
          rc,
          returned.tokens
        ));
      }
    } catch (failure) {
      logWarning("remote control shutdown step failed:", errorMessage(failure));
    } finally {
      await this.vaultOf(loginOwnerOf(state, rc))
        .releaseLogin(RC_LEASE, state.sessionId)
        .catch((failure: unknown) =>
          logWarning(
            "remote control lease release failed:",
            errorMessage(failure)
          )
        );
      this.update((current) => {
        if (current.remoteControl?.generation !== generation) {
          return current;
        }
        const { remoteControl: _gone, ...rest } = current;
        return { ...rest, lastActivityAt: Date.now() };
      });
    }
    const message = error ?? pushError;
    this.post(this.load() ?? state, {
      event: "remote-control-ended",
      remoteControlReason: reason,
      ...(message ? { error: message } : {}),
      ...(result ? { result } : {}),
      ...(credentialsLost ? { credentialsLost } : {}),
    });
    await this.afterDrain();
    await this.flushOutbox();
  }

  /**
   * Reads the login file back (the CLI may have rotated the refresh token),
   * syncs a change to the vault, and deletes the file. `lost` = the CLI
   * rotated the login and the vault never got it (`loginLostAfterRun`); an
   * unreadable file (e.g. the container is gone) keeps the copy synced on
   * the last tick. `tokens` = every token value seen (for the commit
   * scrub); never logged.
   */
  private async returnCredentials(
    container: Container,
    state: SessionState,
    rc: RemoteControlState
  ): Promise<{ lost: boolean; tokens: string[] }> {
    let fileText: string | undefined;
    try {
      if (container.running) {
        fileText = await readContainerFile(container, CREDENTIALS_FILE);
      }
    } catch (failure) {
      logWarning(
        "remote control credentials read-back failed:",
        errorMessage(failure)
      );
    }
    await this.ensureCredentialsGone(container).catch((failure: unknown) =>
      logWarning(
        "remote control credentials cleanup failed:",
        errorMessage(failure)
      )
    );
    const tokens = fileText ? credentialSecrets(fileText) : [];
    const driver = loginOwnerOf(state, rc);
    const vault = this.vaultOf(driver);
    let readBack: LoginReadBack = { kind: "unread" };
    if (fileText) {
      try {
        readBack = await this.syncCredentials(state, rc, fileText);
      } catch (failure) {
        // The CLI rotated the login and the vault never got it.
        readBack = { kind: "rotated", saved: false };
        logWarning(
          "remote control credentials write-back failed:",
          errorMessage(failure)
        );
      }
    }
    try {
      const current = await vault.readCredential(
        driver,
        rc.provider ?? REMOTE_CONTROL_PROVIDER
      );
      if (current) {
        tokens.push(...credentialSecrets(current.plaintext));
      }
    } catch (failure) {
      logWarning(
        "remote control credentials read failed:",
        errorMessage(failure)
      );
    }
    const lost = rc.credsWritten === true && loginLostAfterRun(readBack);
    if (lost && (rc.provider ?? REMOTE_CONTROL_PROVIDER) === "claude-code") {
      // The vault's own status says so too (a status check keeps it).
      await vault
        .markClaudeNeedsReconnect()
        .catch((failure: unknown) =>
          logWarning(
            "remote control reconnect mark failed:",
            errorMessage(failure)
          )
        );
    }
    return { lost, tokens };
  }

  /**
   * Deletes a Remote Control login file before anything else runs; a gone
   * container took it along. Throws when it can't be deleted (turns then
   * fail closed instead of running next to it).
   */
  private async ensureCredentialsGone(container: Container): Promise<void> {
    if (!this.load()?.credentialsOnDisk) {
      return;
    }
    if (container.running) {
      const removed = await runWithTimeout(
        container,
        removeCredentialsCommand(),
        { timeoutMs: RC_COMMAND_TIMEOUT_MS }
      );
      if (removed.timedOut || removed.exitCode !== 0) {
        throw new RunFailure(
          "Could not delete the Remote Control login from the sandbox."
        );
      }
    }
    this.update((current) => {
      const { credentialsOnDisk: _gone, ...rest } = current;
      return rest;
    });
  }

  /**
   * Commits what changed in Remote Control (any login token in the work
   * tree is replaced first; a token still staged refuses the commit) and
   * pushes with the latest git token. A failed push keeps the commits in
   * the workspace (the next snapshot and turn carry them).
   */
  private async pushAfterRemoteControl(
    state: SessionState,
    rc: RemoteControlState,
    tokens: readonly string[]
  ): Promise<{ result?: RunResult; error?: string }> {
    let secretList: string[] = [];
    try {
      const secrets = await this.unseal(this.load() ?? state);
      secretList = secretsOf([
        ...tokens,
        ...Object.values(secrets.env),
        ...(secrets.gitToken
          ? [secrets.gitToken, gitAuthHeader(secrets.gitToken)]
          : []),
      ]);
      const container = getContainer(this.ctx);
      const scan = await runWithTimeout(container, scrubTokensCommand(), {
        stdin: new Blob([scrubInput(tokens)]).stream(),
        timeoutMs: RC_COMMAND_TIMEOUT_MS,
      });
      if (scan.exitCode === TOKENS_STILL_STAGED) {
        return {
          error:
            "Didn't commit the Remote Control changes: they contain your Claude login's tokens. Remove them from the workspace first.",
        };
      }
      if (scan.timedOut || scan.exitCode !== 0) {
        return {
          error:
            "Didn't commit the Remote Control changes: the credential check failed.",
        };
      }
      const scrubbed = parseSize(scan.stdout);
      const git = await this.commitAndPush(
        {
          prompt: RC_COMMIT_PROMPT,
          turn: state.turns,
          ...(rc.headAtStart ? { turnStart: rc.headAtStart } : {}),
        },
        secrets,
        secretList
      );
      const notes = [
        ...(scrubbed > 0
          ? [
              `Removed your Claude login's tokens from ${scrubbed} file(s) before committing.`,
            ]
          : []),
        ...(git.error
          ? [
              `${clampHead(scrub(git.error, secretList), MAX_RUN_ERROR)} The commits stay in the workspace and go out with the worker's next turn.`,
            ]
          : []),
      ];
      return {
        result: { text: "", ...git.result },
        ...(notes.length > 0 ? { error: notes.join(" ") } : {}),
      };
    } catch (failure) {
      return {
        error: cleanLog(
          `Could not push the Remote Control changes: ${errorMessage(failure)}`,
          secretList,
          MAX_RUN_ERROR
        ),
      };
    }
  }

  private updateRemoteControl(
    patch: Partial<RemoteControlState>
  ): SessionState | undefined {
    return this.update((current) =>
      current.remoteControl
        ? { ...current, remoteControl: { ...current.remoteControl, ...patch } }
        : current
    );
  }

  /** `updateRemoteControl`, only while `generation` is the current run. */
  private updateRemoteControlIf(
    generation: string,
    patch: Partial<RemoteControlState>
  ): SessionState | undefined {
    const state = this.load();
    if (state?.remoteControl?.generation !== generation) {
      return;
    }
    return this.updateRemoteControl(patch);
  }

  /**
   * The session for a request from its owner, else undefined. A request
   * from the workspace identity takes over a member's session of the same
   * workspace (one connection per workspace): the sealed secrets move to
   * the new owner (their AAD binds it), and every later turn reads the
   * workspace's vault. Retried when the secrets changed meanwhile.
   */
  private async ownedState(
    ref: Owner & { sessionId: string },
    attempt = 1
  ): Promise<SessionState | undefined> {
    const state = this.load();
    if (!state) {
      return;
    }
    const ownership = sessionOwnership(state, ref);
    if (ownership !== "rehome") {
      return ownership === "same" ? state : undefined;
    }
    const secrets = await this.unseal(state);
    const sealed = await this.seal(ref, secrets);
    const next = this.update((current) =>
      current.userId === state.userId &&
      current.sealed.ciphertext === state.sealed.ciphertext
        ? { ...current, userId: ref.userId, sealed }
        : current
    );
    if (next && sessionOwnership(next, ref) === "same") {
      return next;
    }
    return attempt < REHOME_ATTEMPTS
      ? this.ownedState(ref, attempt + 1)
      : undefined;
  }

  private vaultOf(owner: Owner) {
    return this.env.VAULT.getByName(userKey(owner));
  }

  /** Watchdog: lost turns, queued turns after eviction, idle suspend. */
  async alarm(): Promise<void> {
    const firedAt = Date.now();
    // Callbacks first: a retry that is due goes out before anything else.
    await this.flushOutbox();
    try {
      await this.tick();
    } finally {
      // Every branch (halted ones too): a pending callback keeps an alarm.
      const wake = this.outbox.wakeAt();
      if (wake !== undefined) {
        const current = await this.ctx.storage.getAlarm();
        // None set, the one that just fired, or a later one: retry first.
        if (current === null || current <= firedAt || current > wake) {
          await this.ctx.storage.setAlarm(wake);
        }
      }
    }
  }

  private async tick(): Promise<void> {
    const state = this.load();
    if (state?.status === "suspending") {
      // Still going, or the DO was evicted mid-suspend: (re)run it.
      await (this.suspending ?? this.suspendNow(state.suspendReason ?? "idle"));
      return;
    }
    if (!state || isHalted(state.status)) {
      if (state?.remoteControl) {
        // Stopped / suspended with Remote Control left over: lease, login.
        await this.endRemoteControl("session-ended");
      }
      if (state?.status === "stopped" && !this.stopping) {
        // A stop evicted mid-way: keep the workspace, free the container.
        if (getContainer(this.ctx).running) {
          await this.saveAndFree();
          this.post(state, { event: "stopped" });
        }
        await this.clearAlarm();
      }
      return;
    }
    if (state.remoteControl) {
      await this.remoteControlTick(state.remoteControl);
      return;
    }
    if (this.active) {
      await this.armAlarm(Date.now() + TICK_MS);
      this.heartbeat(state);
      return;
    }
    if (state.status === "running") {
      // The DO lost the in-memory turn (eviction / restart): continue it
      // in a fresh container, twice at most in a row.
      if (await this.recoverTurn(state)) {
        return;
      }
      // `failed` ends the session in Convex, so free everything now.
      this.post(state, { event: "failed", error: "The turn was interrupted." });
      await this.halt();
      return;
    }
    if (state.queue.length > 0) {
      await this.kick();
      return;
    }
    if (Date.now() - state.lastActivityAt >= IDLE_TIMEOUT_MS) {
      // Idle: keep the workspace and the conversation, free the container.
      await this.suspendNow("idle");
      return;
    }
    await this.afterDrain();
  }

  /**
   * A turn the DO lost (eviction, runtime restart): the workspace and the
   * transcript are saved and the container freed (the old CLI may still
   * run in it), then the turn continues from the front of the queue (the
   * next `prepare` restores both). False once `MAX_TURN_RECOVERIES` turns
   * in a row were lost: the caller fails the session.
   */
  private async recoverTurn(state: SessionState): Promise<boolean> {
    const recoveries = state.recoveries ?? 0;
    if (recoveries >= MAX_TURN_RECOVERIES) {
      return false;
    }
    this.update((current) => ({ ...current, recoveries: recoveries + 1 }));
    await this.saveAndFree();
    const latest = this.load();
    if (latest?.status !== "running" || this.active) {
      return true; // Stopped or suspended meanwhile: that path owns it.
    }
    this.update((current) => {
      const { inFlight, ...rest } = current;
      return {
        ...rest,
        status: "idle",
        queue: queueAfterInterruption(inFlight, current.queue),
        lastActivityAt: Date.now(),
      };
    });
    await this.kick();
    return true;
  }

  /**
   * Starts draining the queue unless a drain is already running. `warm`:
   * with nothing queued, still bring the container back (resume).
   */
  private async kick(warm = false): Promise<void> {
    await this.armAlarm(Date.now() + TICK_MS);
    if (this.active) {
      return;
    }
    const controller = new AbortController();
    const drain: ActiveDrain = { controller, promise: Promise.resolve() };
    this.active = drain;
    const work = async (): Promise<void> => {
      if (warm) {
        await this.warm(controller.signal);
      }
      await this.drain(controller.signal);
    };
    drain.promise = work().finally(async () => {
      if (this.active === drain) {
        this.active = undefined;
      }
      if (!controller.signal.aborted) {
        await this.afterDrain();
      }
    });
    this.ctx.waitUntil(drain.promise);
  }

  /**
   * Resume with nothing queued: restore the container now so the next
   * message starts fast. Best effort: a failure is retried by that turn.
   */
  private async warm(signal: AbortSignal): Promise<void> {
    const state = this.load();
    if (
      !state ||
      isHalted(state.status) ||
      state.queue.length > 0 ||
      signal.aborted
    ) {
      return;
    }
    let secretList: string[] = [];
    try {
      const secrets = await this.unseal(state);
      secretList = secretsOf([
        ...Object.values(secrets.env),
        ...(secrets.gitToken
          ? [secrets.gitToken, gitAuthHeader(secrets.gitToken)]
          : []),
      ]);
      await this.prepare(secrets, signal, secretList);
    } catch (error) {
      if (!signal.aborted) {
        logWarning(
          "run resume warm-up failed:",
          cleanLog(errorMessage(error), secretList, MAX_RUN_ERROR)
        );
      }
    }
    this.update((current) => ({ ...current, lastActivityAt: Date.now() }));
  }

  /** A message may have arrived while the drain was winding down. */
  private async afterDrain(): Promise<void> {
    const state = this.load();
    if (!state || isHalted(state.status)) {
      return;
    }
    if (state.remoteControl) {
      // Queued turns wait for Remote Control to end; the alarm watches it.
      await this.armAlarm(Date.now() + RC_TICK_MS);
      return;
    }
    if (state.queue.length > 0) {
      await this.kick();
      return;
    }
    await this.armAlarm(state.lastActivityAt + IDLE_TIMEOUT_MS);
  }

  private async drain(signal: AbortSignal): Promise<void> {
    const state = this.load();
    const prompt = state?.queue[0];
    if (
      !state ||
      prompt === undefined ||
      isHalted(state.status) ||
      state.remoteControl !== undefined ||
      signal.aborted
    ) {
      return;
    }
    const turn = state.turns + 1;
    this.beatAt = Date.now();
    this.update((current) => ({
      ...current,
      queue: current.queue.slice(1),
      turns: turn,
      status: "running",
      inFlight: { prompt, recorded: false },
    }));
    const outcome = await this.turn(prompt, turn, signal);
    if (outcome !== "aborted") {
      // Reported (finished or failed): a suspend must not re-run it.
      this.update((current) => {
        const { inFlight: _done, recoveries: _recovered, ...rest } = current;
        return rest;
      });
    }
    if (signal.aborted) {
      return; // Stop / suspend owns the state now.
    }
    this.update((current) =>
      current.status === "running"
        ? { ...current, status: "idle", lastActivityAt: Date.now() }
        : current
    );
    if (outcome === "failed") {
      // Convex ends the session on `failed`: free the container now.
      await this.halt();
      return;
    }
    // One turn at a time, in order: the next prompt waits for this one.
    return this.drain(signal);
  }

  /** The session failed for good: container, alarm and snapshot go. */
  private async halt(): Promise<void> {
    this.update((current) => {
      const { inFlight: _cut, ...rest } = current;
      return { ...rest, status: "stopped", queue: [] };
    });
    // Kept (best effort) so the failed session can be reopened.
    await this.saveAndFree();
    await this.clearAlarm();
  }

  /** One turn: setup if needed, the CLI exec, then commit + push. */
  private async turn(
    prompt: string,
    turn: number,
    signal: AbortSignal
  ): Promise<"aborted" | "failed" | "ok"> {
    const state = this.load();
    if (!state) {
      return "ok";
    }
    let secretList: string[] = [];
    try {
      const secrets = await this.unseal(state);
      secretList = secretsOf([
        ...Object.values(secrets.env),
        ...(secrets.gitToken
          ? [secrets.gitToken, gitAuthHeader(secrets.gitToken)]
          : []),
        ...mcpSecrets(secrets.mcpServers ?? []),
      ]);
      await this.prepare(secrets, signal, secretList);
      if (signal.aborted) {
        return "aborted";
      }
      // Warm, restored or fresh: fetch what changed and take in the remote
      // work branch before the agent starts (never dropping local commits).
      const syncLine = await this.syncBeforeTurn(secrets, turn, secretList);
      if (signal.aborted) {
        return "aborted";
      }
      // After setup: a Claude login refresh runs in this container.
      const credential = await this.turnCredential(state);
      secretList = secretsOf([credential.token, ...secretList]);
      const turnStart = await this.currentHead();
      const summary = await this.runCli(
        syncLine ? `${syncLine}\n\n${prompt}` : prompt,
        turn,
        credential,
        secrets,
        signal,
        secretList
      );
      // Kept after every turn: a dead container loses at most the next one.
      await this.saveTranscript(getContainer(this.ctx));
      if (signal.aborted) {
        return "aborted";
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
      const git = await this.turnEndGit(
        { prompt, turn, turnStart },
        { ...secrets, gitToken },
        secretList
      );
      const latest = this.load() ?? state;
      const result: RunResult = {
        ...finalTextOf(
          getContainer(this.ctx),
          clampHead(scrub(summary.finalText, secretList), MAX_MESSAGE_TEXT),
          latest.threadId
        ),
        ...git.result,
        ...(summary.costUsd === undefined ? {} : { costUsd: summary.costUsd }),
        ...(summary.usage
          ? {
              inputTokens: summary.usage.inputTokens,
              outputTokens: summary.usage.outputTokens,
            }
          : {}),
        ...(summary.timedOut ? { cutOff: "timeout" as const } : {}),
      };
      const error = summary.error ?? git.error;
      // Only the CLI's own failure gets a code (never a git push error).
      const failure = this.turnFailure(latest, summary);
      this.post(latest, {
        event: summary.error ? "failed" : "turn-finished",
        result,
        ...(error
          ? { error: clampHead(scrub(error, secretList), MAX_RUN_ERROR) }
          : {}),
        ...failureFields(failure),
      });
      return summary.error ? "failed" : "ok";
    } catch (error) {
      if (signal.aborted) {
        return "aborted";
      }
      this.postTurnFailure(state, error, secretList);
      return "failed";
    }
  }

  /**
   * Before a turn: fetches the base, work and extra refs with the latest
   * git token, then reconciles the local work branch with the remote one
   * (git-sync.ts). Returns the line for the front of the prompt ("" =
   * none). Never fatal: a failure or timeout is logged and the turn runs.
   */
  private async syncBeforeTurn(
    secrets: RunSecrets,
    turn: number,
    secretList: string[]
  ): Promise<string> {
    const state = this.load();
    if (!state || isGitlessRepo(state.repo)) {
      return "";
    }
    const clean = (text: string): string =>
      cleanLog(text, secretList, LOG_TAIL);
    let sync: SyncState | undefined;
    let reconcile: ReconcileState | undefined;
    try {
      const container = getContainer(this.ctx);
      if (container.running) {
        const latest = await this.unseal(state);
        const gitToken = pushGitToken(secrets.gitToken, latest.gitToken);
        const fetched = await runWithTimeout(
          container,
          syncCommand(state.repo),
          {
            env: gitAuthEnv(gitToken),
            timeoutMs: SYNC_TIMEOUT_MS,
          }
        );
        if (fetched.timedOut || fetched.exitCode !== 0) {
          logWarning(
            `run git sync failed (exit ${fetched.exitCode}${fetched.timedOut ? ", timed out" : ""}):`,
            clean(fetched.stderr)
          );
        } else {
          sync = parseSyncOutput(fetched.stdout);
        }
        const merged = await runWithTimeout(
          container,
          reconcileCommand(state.repo, commitMessage("", turn)),
          { env: { HOME: AGENT_HOME }, timeoutMs: RECONCILE_TIMEOUT_MS }
        );
        if (merged.timedOut || merged.exitCode !== 0) {
          logWarning(
            `run git reconcile failed (exit ${merged.exitCode}${merged.timedOut ? ", timed out" : ""}):`,
            clean(merged.stderr)
          );
        } else {
          reconcile = parseReconcileOutput(merged.stdout);
        }
      }
    } catch (error) {
      logWarning("run git sync failed:", clean(errorMessage(error)));
    }
    const baseHead = sync?.baseHead;
    const line = syncPromptLine({
      repo: state.repo,
      announceBehind:
        baseHead !== undefined && baseHead !== state.syncedBaseHead,
      ...(sync ? { sync } : {}),
      ...(reconcile ? { reconcile } : {}),
      ...(state.gitNotice ? { previous: state.gitNotice } : {}),
    });
    // The notice is shown once; the next push sets a fresh one.
    this.update((current) => {
      const { gitNotice: _shown, ...rest } = current;
      return { ...rest, ...(baseHead ? { syncedBaseHead: baseHead } : {}) };
    });
    return clean(line);
  }

  /** A turn threw: `failed` with a transcript-safe message. */
  private postTurnFailure(
    state: SessionState,
    error: unknown,
    secretList: string[]
  ): void {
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
    // Only the runtime's own coded failures (a missing or dead login).
    const errorCode = error instanceof RunFailure ? error.errorCode : undefined;
    if (errorCode === "auth") {
      this.markLoginRejected(state);
    }
    this.post(this.load() ?? state, {
      event: "failed",
      error: cleanLog(message, secretList, MAX_RUN_ERROR),
      ...(errorCode ? { errorCode } : {}),
    });
  }

  /**
   * The code of the CLI's own failure (never a git push error); a sign-in
   * failure also marks the login rejected (see `markLoginRejected`).
   */
  private turnFailure(
    state: Pick<SessionState, "harnessId">,
    summary: Pick<TurnSummary, "error" | "signals">
  ): RunErrorClass | undefined {
    const failure = summary.error
      ? classifyRunFailure(summary.error, summary.signals)
      : undefined;
    if (failure?.errorCode === "auth") {
      this.markLoginRejected(state);
    }
    return failure;
  }

  /**
   * Desktop: a Google CLI that failed on its sign-in counts as signed out
   * until the person signs in again in Handoff, so the connection shows
   * "reconnect" and no new run starts (or opens a browser) meanwhile.
   */
  private markLoginRejected(state: Pick<SessionState, "harnessId">): void {
    if (isGoogleHarness(state.harnessId)) {
      hostLoginsOf(this.env)?.markRejected?.(state.harnessId);
    }
  }

  /**
   * The credential a turn runs with: on the desktop app (`HOST_LOGINS`) the
   * login already on the user's computer, else the workspace's vault entry.
   */
  private async turnCredential(
    state: SessionState
  ): Promise<HostRunCredential> {
    const hostLogins = hostLoginsOf(this.env);
    if (!hostLogins) {
      return { token: await this.harnessToken(state), env: {} };
    }
    try {
      return await hostLogins.runCredential(state.harnessId);
    } catch (error) {
      const failure = new RunFailure(errorMessage(error), "auth");
      failure.cause = error;
      throw failure;
    }
  }

  private async harnessToken(state: SessionState): Promise<string> {
    if (isHostOnlyHarnessId(state.harnessId)) {
      throw new RunFailure(
        `${state.harnessId} runs only on the desktop app for now.`,
        "auth"
      );
    }
    if (state.harnessId === "claude-code") {
      return this.claudeTurnToken(state, Date.now() + CLAUDE_WAIT_MS);
    }
    const vault = this.env.VAULT.getByName(userKey(state));
    const stored = await vault.readCredential(state, state.harnessId);
    if (!stored) {
      throw new RunFailure(
        `${state.harnessId} is not connected for this workspace. Connect it in Settings and try again.`,
        "auth"
      );
    }
    return stored.plaintext;
  }

  /**
   * The Claude access token for this turn (never the refresh token): the
   * vault's current one, or, as the one refresher, a fresh one this
   * container got from the CLI (claude-credential.ts). Waits while someone
   * else refreshes.
   */
  private async claudeTurnToken(
    state: SessionState,
    deadline: number
  ): Promise<string> {
    const vault = this.vaultOf(state);
    const lease = await vault.beginClaudeTurn(state);
    if (lease.action === "use") {
      return lease.token;
    }
    if (lease.action === "none") {
      throw new RunFailure(
        "Claude is not connected for this workspace. Connect it in Settings and try again.",
        "auth"
      );
    }
    if (lease.action === "expired") {
      throw new RunFailure(CLAUDE_RECONNECT, "auth");
    }
    if (lease.action === "wait") {
      if (Date.now() >= deadline) {
        throw new RunFailure(
          "Your Claude login is being refreshed. Try again in a minute."
        );
      }
      await delay(CLAUDE_WAIT_POLL_MS);
      return this.claudeTurnToken(state, deadline);
    }
    const rotated = await refreshClaudeInContainer(
      getContainer(this.ctx),
      lease.plaintext
    ).catch((error: unknown) => {
      logWarning("claude login refresh failed:", errorMessage(error));
    });
    await vault.finishClaudeRefresh(
      state,
      { credId: lease.credId, lockId: lease.lockId },
      rotated
        ? {
            plaintext: rotated.plaintext,
            account: {
              ...(await vault.connection("claude-code")).account,
              credentialKind: "full",
              needsReconnect: undefined,
            },
          }
        : undefined
    );
    if (rotated) {
      return rotated.accessToken;
    }
    // The refresh failed: the old token while it lasts, else reconnect.
    const old = parseStoredClaude(lease.plaintext);
    const remaining =
      old?.kind === "full" && old.expiresAt !== undefined
        ? old.expiresAt - Date.now()
        : 0;
    if (old?.kind === "full" && remaining >= ACCESS_FLOOR_MS) {
      return old.accessToken;
    }
    await vault.markClaudeNeedsReconnect();
    throw new RunFailure(CLAUDE_RECONNECT, "auth");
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
    await this.ensureCredentialsGone(container);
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
    const resumed =
      state.suspendSnapshot && !state.repo.direct
        ? await this.restoreSessionSnapshot(
            container,
            state.suspendSnapshot,
            clean
          )
        : false;
    if (!resumed) {
      await this.checkoutRepo(container, state, secrets, clean);
    }
    // The CLI conversation: from the snapshot, else from R2; a new one
    // (seeded with the session's history) only when neither has it.
    const keepConversation = await this.restoreConversation(
      container,
      state,
      resumed && state.suspendSnapshot?.transcripts === true
    );
    const ready = this.update((current) => {
      const {
        cliSessionId,
        cliCostUsd,
        suspendSnapshot: _restored,
        ...rest
      } = current;
      const lost = cliSessionId !== undefined && !keepConversation;
      return {
        ...rest,
        ready: true,
        ...(keepConversation && cliSessionId ? { cliSessionId } : {}),
        ...(keepConversation && cliCostUsd !== undefined ? { cliCostUsd } : {}),
        ...(lost ? { conversationLost: true } : {}),
      };
    });
    // Restored: drop it. A suspend that just began (it aborts first, then
    // waits for this drain) writes its own snapshot to the same key.
    if (state.suspendSnapshot && !signal.aborted) {
      await this.deleteSessionSnapshot(state);
    }
    if (ready && !ready.startedNotified) {
      this.update((current) => ({ ...current, startedNotified: true }));
      this.post(ready, { event: "started" });
    }
  }

  /**
   * Whether the session's CLI conversation is in this fresh container:
   * restored with the snapshot, or (Claude Code) from its R2 transcript.
   */
  private async restoreConversation(
    container: Container,
    state: SessionState,
    fromSnapshot: boolean
  ): Promise<boolean> {
    const id = state.cliSessionId;
    if (state.harnessId !== "claude-code" || !isCliSessionId(id)) {
      return fromSnapshot;
    }
    const present = async (): Promise<boolean> => {
      const check = await runWithTimeout(
        container,
        transcriptPresentCommand(id),
        { timeoutMs: TRANSCRIPTS_TIMEOUT_MS }
      );
      return check.exitCode === 0 && !check.timedOut;
    };
    const inContainer = await present();
    let inStore = false;
    if (!inContainer) {
      const object = await this.env.REPO_SNAPSHOTS.get(
        transcriptKey(state, id)
      );
      inStore = object !== null;
      if (object) {
        const restored = await runWithTimeout(
          container,
          transcriptRestoreCommand(),
          {
            env: { HOME: AGENT_HOME },
            stdin: object.body,
            timeoutMs: TRANSCRIPTS_TIMEOUT_MS,
          }
        );
        if (restored.exitCode !== 0 || restored.timedOut) {
          logWarning(
            `run transcript restore failed (exit ${restored.exitCode}):`,
            cleanLog(restored.stderr, [], LOG_TAIL)
          );
        }
      }
    }
    const plan = conversationPlan({
      cliSessionId: id,
      hadConversation: true,
      inContainer,
      inStore,
    });
    return plan === "resume" || (plan === "restore" && (await present()));
  }

  /**
   * Uploads the session's current CLI transcript to R2 (Claude Code only;
   * transcript paths only, never credentials). `onlyIfChanged`: skipped
   * when nothing changed since the last upload. Best effort.
   */
  private async saveTranscript(
    container: Container,
    onlyIfChanged = false
  ): Promise<void> {
    const state = this.load();
    const id = state?.cliSessionId;
    if (
      !(
        state &&
        state.harnessId === "claude-code" &&
        isCliSessionId(id) &&
        container.running
      )
    ) {
      return;
    }
    const key = transcriptKey(state, id);
    try {
      if (onlyIfChanged) {
        const changed = await runWithTimeout(
          container,
          transcriptChangedCommand(id),
          { timeoutMs: TRANSCRIPTS_TIMEOUT_MS }
        );
        if (changed.stdout.trim() !== "changed") {
          return;
        }
      }
      const paths = await transcriptPaths(container, state);
      if (paths.length === 0) {
        return;
      }
      const result = await runStreaming<StagedUpload>(
        container,
        transcriptArchiveCommand(id, paths),
        {
          stderr: "pipe",
          timeoutMs: TRANSCRIPTS_TIMEOUT_MS,
          consume: (stdout) =>
            stageMultipartUpload(this.env.REPO_SNAPSHOTS, key, stdout),
        }
      );
      const upload = result.value;
      if (
        result.timedOut ||
        result.exitCode !== 0 ||
        result.consumeError !== undefined ||
        !upload
      ) {
        await upload?.abort();
        logWarning(
          `run transcript upload failed (exit ${result.exitCode}):`,
          cleanLog(result.stderrTail, [], LOG_TAIL)
        );
        return;
      }
      await upload.complete();
    } catch (error) {
      logWarning("run transcript upload failed:", errorMessage(error));
    }
  }

  private async checkoutRepo(
    container: Container,
    state: SessionState,
    secrets: RunSecrets,
    clean: (text: string) => string
  ): Promise<void> {
    if (state.repo.direct) {
      mountDirectFolder(container, state.repo.cloneUrl);
      return;
    }
    if (state.repo.scratch) {
      await prepareScratch(container);
      return;
    }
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

  /**
   * Unpacks a suspend's snapshot (work tree already on the work branch,
   * transcript); false (clone + checkout instead) when missing or broken.
   */
  private async restoreSessionSnapshot(
    container: Container,
    snapshot: SuspendSnapshot,
    clean: (text: string) => string
  ): Promise<boolean> {
    const object = await this.env.REPO_SNAPSHOTS.get(snapshot.key);
    if (!object) {
      logWarning("run session snapshot missing:", snapshot.key);
      return false;
    }
    const result = await runWithTimeout(container, restoreCommand(), {
      env: { HOME: AGENT_HOME },
      stdin: object.body,
      timeoutMs: RESTORE_TIMEOUT_MS,
    });
    if (result.timedOut || result.exitCode !== 0) {
      logWarning(
        `run session snapshot restore failed (exit ${result.exitCode}):`,
        clean(result.stderr)
      );
      return false;
    }
    return true;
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

  /**
   * The web browser for this turn (desktop runtime, docs/browser.md):
   * every agent gets it there; nothing elsewhere. Its token joins the redaction list.
   */
  private browserTurn(
    state: SessionState,
    plan: boolean,
    prompt: string,
    secretList: string[]
  ): { args: string[]; servers: McpServer[] } {
    const binding = this.env.BROWSER;
    if (!(state.browser && binding)) {
      return { args: [], servers: [] };
    }
    // A plan turn or a read-only role's agents may only look; a turn a
    // person's yes started may do the step they approved (the runtime's
    // proxy enforces both, browser-guard.ts).
    // Its task's tabs share one group in the person's browser (the thread's).
    const turn = binding.turn(
      browserAccessOf({ lookOnly: plan || state.readOnly === true, prompt }),
      state.sessionId,
      {
        key: state.threadId ?? state.sessionId,
        title: state.browserGroup ?? "Handoff",
      }
    );
    if (turn.server) {
      secretList.push(turn.token);
    }
    return { args: turn.args, servers: turn.server ? [turn.server] : [] };
  }

  /**
   * Apps on the person's computer for this turn (desktop runtime,
   * docs/desktop.md): only when they turned it on for this agent. Same
   * access levels as the browser; its token joins the redaction list.
   */
  private desktopTurn(
    state: SessionState,
    plan: boolean,
    prompt: string,
    secretList: string[]
  ): McpServer[] {
    const binding = this.env.DESKTOP;
    if (!(state.desktop && binding)) {
      return [];
    }
    const turn = binding.turn(
      browserAccessOf({ lookOnly: plan || state.readOnly === true, prompt })
    );
    secretList.push(turn.token);
    return [turn.server];
  }

  /** Runs the CLI, streaming items to Convex as they come. */
  private async runCli(
    prompt: string,
    turn: number,
    credential: HostRunCredential,
    secrets: RunSecrets,
    signal: AbortSignal,
    secretList: string[]
  ): Promise<TurnSummary & { timedOut: boolean }> {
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
    const parser = createTurnParser(
      state.harnessId,
      `t${turn}-`,
      state.lastTodos
    );
    const cliSessionId = (): string | undefined =>
      parser.summary().cliSessionId ?? presetId;
    /** The to-do list version last sent (0: none changed this turn). */
    let sentTodos = 0;
    /** The list, when it changed since the last callback (then marked sent). */
    const takeTodos = (): RunTodo[] | undefined => {
      const todos = parser.todos();
      if (!todos || todos.version === sentTodos) {
        return;
      }
      sentTodos = todos.version;
      return cleanTodos(todos.items, secretList);
    };
    const batcher = createItemBatcher({
      send: async (items) => {
        const todos = takeTodos();
        // The CLI took the prompt: its transcript has it now.
        this.update((current) => {
          const recorded =
            current.inFlight && !current.inFlight.recorded
              ? { inFlight: { ...current.inFlight, recorded: true } }
              : {};
          return todos || "inFlight" in recorded
            ? {
                ...current,
                ...recorded,
                ...(todos ? { lastTodos: todos } : {}),
              }
            : current;
        });
        if (items.length === 0 && !todos) {
          return;
        }
        this.post(this.load() ?? state, {
          event: "items",
          items,
          ...(todos ? { todos } : {}),
          ...(cliSessionId() ? { cliSessionId: cliSessionId() } : {}),
        });
        await this.flushOutbox();
      },
    });
    const add = (items: SessionItem[]): void => {
      batcher.add(items.map((item) => cleanItem(item, secretList)));
      if ((parser.todos()?.version ?? 0) !== sentTodos) {
        batcher.nudge();
      }
    };
    await writeSkills(container, state.harnessId, this.loadSkills());
    const plan = state.permissionMode === "plan";
    // The Handoff browser (desktop): one more MCP server, or Claude in
    // Chrome's flag. A read-only role's agents may only look.
    const browser = this.browserTurn(state, plan, prompt, secretList);
    const desktop = this.desktopTurn(state, plan, prompt, secretList);
    const mcp = await writeMcpConfig(
      container,
      state.harnessId,
      [...(secrets.mcpServers ?? []), ...browser.servers, ...desktop],
      secretList,
      plan,
      turnFiles(state, credential)
    );
    const spec = turnCommand({
      harnessId: state.harnessId,
      prompt: withHistory(state, presetId, turn, prompt),
      token: credential.token,
      credentialEnv: { ...mcp.env, ...credential.env },
      cleanEnv: !hostLoginsOf(this.env),
      repoEnv: secrets.env,
      extraArgs: [...mcp.args, ...browser.args],
      ...(state.model ? { model: state.model } : {}),
      permissionMode: state.permissionMode ?? "bypassPermissions",
      ...(presetId ? { cliSessionId: presetId } : {}),
      ...workTreeFlags(state.repo),
    });
    const signIn = signInWatch(state.harnessId);
    const watchSignIn = signIn.watch;
    // The browser's sign-in requests: a card in the thread while one waits.
    const stopSignins =
      browser.servers.length > 0
        ? this.env.BROWSER?.watchSignins?.(state.sessionId, (signin) => {
            this.post(this.load() ?? state, {
              event: "items",
              items: [],
              signin,
            });
            this.ctx.waitUntil(this.flushOutbox());
          })
        : undefined;
    let result: StreamResult<void>;
    try {
      if (state.harnessId === "antigravity") {
        await antigravityPreflight(container, spec.env);
      }
      result = await runStreaming(container, spec.cmd, {
        cwd: WORKDIR,
        env: spec.env,
        signal: AbortSignal.any([signal, signIn.signal]),
        stderr: "pipe",
        stderrTailChars: STDERR_TAIL_CHARS,
        timeoutMs: TURN_TIMEOUT_MS,
        onStderr: watchSignIn,
        ...(spec.stdin === undefined
          ? {}
          : { stdin: new Blob([spec.stdin]).stream() }),
        consume: async (stdout) => {
          const decoder = new TextDecoder();
          for await (const chunk of stdout) {
            const text = decoder.decode(chunk, { stream: true });
            watchSignIn(text);
            add(parser.feed(text));
          }
          add(parser.feed(decoder.decode()));
          add(parser.finish());
        },
      });
    } finally {
      stopSignins?.();
      if (mcp.written) {
        // The files hold bearer tokens (and logins): gone as soon as the
        // CLI exits.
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
      const { cliCostUsd: _old, conversationLost, ...rest } = current;
      return {
        ...rest,
        ...(sessionId ? { cliSessionId: sessionId } : {}),
        ...(conversationLost && !sessionId ? { conversationLost } : {}),
        ...(summary.costUsd === undefined
          ? {}
          : { cliCostUsd: summary.costUsd }),
      };
    });
    const { costUsd: _reported, ...rest } = summary;
    return {
      ...rest,
      ...(costUsd === undefined ? {} : { costUsd }),
      error: signIn.wanted()
        ? GOOGLE_SIGN_IN_NEEDED
        : turnError(summary, result),
      timedOut: result.timedOut,
    };
  }

  /** HEAD before the turn, so the turn's own commits and diff are known. */
  private async currentHead(): Promise<string | undefined> {
    const container = getContainer(this.ctx);
    const repo = this.load()?.repo;
    if (!container.running || (repo && isGitlessRepo(repo))) {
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
    if (isGitlessRepo(state.repo)) {
      // A plain folder already has the changes, a scratch workspace keeps
      // them: nothing to commit or push.
      return { result: { pushed: false, pushState: "nothing" } };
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
      ...(parsed.skippedFiles > 0 ? { skippedFiles: parsed.skippedFiles } : {}),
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
      this.setGitNotice(undefined);
      return {
        result: {
          ...onRemote(false, parsed.remoteExists),
          pushState: "nothing",
        },
      };
    }
    // A local folder (desktop app) is pushed through file://: no token.
    const canPush =
      secrets.gitToken !== "" || isLocalCloneUrl(state.repo.cloneUrl);
    const outcome: PushOutcome = canPush
      ? await pushWithRecovery(
          (cmd, options) => runWithTimeout(container, cmd, options),
          state.repo,
          secrets.gitToken,
          { fallbackMessage: commitMessage("", input.turn) }
        )
      : {
          pushState: "failed",
          code: "no_token",
          message: pushFailureMessage("no_token", state.repo, {}),
          historyRewritten: false,
        };
    this.setGitNotice(noticeAfterPush(outcome));
    if (outcome.pushState === "failed") {
      return {
        result: {
          ...onRemote(false, parsed.remoteExists),
          pushState: "failed",
          ...(outcome.code ? { pushErrorCode: outcome.code } : {}),
        },
        error: clean(outcome.message ?? "git push failed."),
      };
    }
    const onBranch = onRemote(true, true);
    return {
      result: {
        ...onBranch,
        // A recovery merge is the commit that went out.
        ...(outcome.head && (onBranch.commitSha || outcome.tookRemote)
          ? { commitSha: outcome.head }
          : {}),
        pushState: "pushed",
        historyRewritten: outcome.historyRewritten,
      },
    };
  }

  /** After an agent turn: commit + push, or discard for a read-only role. */
  private async turnEndGit(
    input: { prompt: string; turn: number; turnStart?: string },
    secrets: RunSecrets,
    secretList: string[]
  ): Promise<{ result: Omit<RunResult, "text">; error?: string }> {
    const state = this.load();
    if (state?.readOnly && !isGitlessRepo(state.repo)) {
      return await this.discardReadOnly(input.turnStart, secretList);
    }
    return await this.commitAndPush(input, secrets, secretList);
  }

  /**
   * A read-only role's turn end: no commit and no push (its git token can't
   * push anyway). Whatever the turn left in the work tree, and any commit
   * it added, is discarded and reported as `discardedChanges`, not as a
   * push error.
   */
  private async discardReadOnly(
    turnStart: string | undefined,
    secretList: string[]
  ): Promise<{ result: Omit<RunResult, "text">; error?: string }> {
    const container = getContainer(this.ctx);
    this.setGitNotice(undefined);
    if (!container.running) {
      return { result: { pushed: false } };
    }
    const discard = await runWithTimeout(container, discardCommand(turnStart), {
      env: { HOME: AGENT_HOME },
      timeoutMs: COMMIT_TIMEOUT_MS,
    });
    if (discard.timedOut || discard.exitCode !== 0) {
      logWarning(
        `read-only discard failed (exit ${discard.exitCode}):`,
        cleanLog(discard.stderr, secretList, LOG_TAIL)
      );
    }
    const { commits, dirty } = parseDiscardOutput(discard.stdout);
    return {
      result: {
        pushed: false,
        pushState: "nothing",
        ...(dirty || commits > 0 ? { discardedChanges: true } : {}),
      },
    };
  }

  /** Keeps (or clears) what the last push left for the next prompt. */
  private setGitNotice(notice: GitNotice | undefined): void {
    this.update((current) => {
      const { gitNotice: _old, ...rest } = current;
      return notice ? { ...rest, gitNotice: notice } : rest;
    });
  }

  /**
   * Queues one `kind: "run"` callback in the durable outbox (numbered,
   * delivered in order, retried until Convex answers; never throws).
   */
  private post(
    state: SessionState,
    body: Omit<RunCallback, "kind" | "organizationId" | "userId" | "sessionId">
  ): void {
    const payload = fitRunCallback({
      kind: "run",
      organizationId: state.organizationId,
      userId: state.userId,
      sessionId: state.sessionId,
      turn: state.turns,
      ...(state.cliSessionId && !body.cliSessionId
        ? { cliSessionId: state.cliSessionId }
        : {}),
      ...body,
    });
    if (body.event === "failed") {
      noteRunFailure(state.harnessId, body.errorCode);
    }
    const seq = this.outbox.enqueue(payload, {
      terminal: isTerminalRunEvent(body.event),
      turn: state.turns,
    });
    // The delivery `enqueue` started keeps the DO up until it settles.
    this.ctx.waitUntil(this.outbox.drain());
    // A changed to-do list behind other callbacks (the run's `started`,
    // which takes longest, or a slow batch): the list goes ahead on its
    // own, so the agent's progress shows now, not when those are through.
    // Its callback still goes in order, and still carries the list unless
    // this one landed first.
    if (payload.todos && this.outbox.status().pending > 1) {
      this.ctx.waitUntil(
        this.sendTodosAhead({
          kind: "run-todos",
          organizationId: payload.organizationId,
          userId: payload.userId,
          sessionId: payload.sessionId,
          seq,
          todos: payload.todos,
          ...(payload.turn === undefined ? {} : { turn: payload.turn }),
        })
      );
    }
  }

  /** Runs `work` after every to-do write before it (see `todoLane`). */
  private inTodoLane<T>(work: () => Promise<T>): Promise<T> {
    const run = this.todoLane.then(work);
    this.todoLane = run.catch(() => undefined);
    return run;
  }

  /** A list ahead of its callback, unless a newer one is queued or landed. */
  private sendTodosAhead(payload: RunTodosCallback): Promise<void> {
    this.todosAheadSeq = Math.max(this.todosAheadSeq, payload.seq);
    return this.inTodoLane(async () => {
      const superseded =
        payload.seq < this.todosAheadSeq || payload.seq <= this.todosLandedSeq;
      if (superseded) {
        return;
      }
      if (await sendRunTodos(this.callbacks, payload)) {
        this.todosLandedSeq = Math.max(this.todosLandedSeq, payload.seq);
      }
    });
  }

  /**
   * The outbox's delivery of one run callback. One carrying a list waits
   * for the to-do writes before it; when Convex already has that list or a
   * newer one (sent ahead), it goes without it, else it writes it in the
   * lane like any other list.
   */
  private async sendRun(payload: RunCallback): Promise<SendOutcome> {
    const { todos, ...rest } = payload;
    const seq = payload.seq ?? 0;
    if (!todos) {
      return await sendRunCallback(this.callbacks, payload);
    }
    const inLane = await this.inTodoLane(async () => {
      if (seq > 0 && seq <= this.todosLandedSeq) {
        return;
      }
      const outcome = await sendRunCallback(this.callbacks, payload);
      if (outcome === "ack") {
        this.todosLandedSeq = Math.max(this.todosLandedSeq, seq);
      }
      return outcome;
    });
    // Its list is there already: the rest needn't hold the lane.
    return inLane ?? (await sendRunCallback(this.callbacks, rest));
  }

  /** While a turn runs: an empty `items` batch every 5 minutes. */
  private heartbeat(state: SessionState): void {
    if (state.status !== "running") {
      return;
    }
    const now = Date.now();
    if (this.beatAt === 0) {
      this.beatAt = now; // A turn this instance didn't start: count from here.
      return;
    }
    if (now - this.beatAt < HEARTBEAT_MS) {
      return;
    }
    this.beatAt = now;
    this.post(state, { event: "items", items: [] });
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

  private saveSkills(skills: readonly RunSkill[]): void {
    skills.forEach((skill, index) => {
      this.ctx.storage.kv.put(`${SKILL_KEY_PREFIX}${index}`, skill);
    });
  }

  private loadSkills(): RunSkill[] {
    const skills: RunSkill[] = [];
    for (let index = 0; index < MAX_RUN_SKILLS; index += 1) {
      const skill = this.ctx.storage.kv.get<RunSkill>(
        `${SKILL_KEY_PREFIX}${index}`
      );
      if (!skill) {
        break;
      }
      skills.push(skill);
    }
    return skills;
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
