/**
 * Pure pieces of harness run sessions (`session.ts`): request validation,
 * the callback payload, item clamping and batching, and the git scripts run
 * around each turn. No Workers APIs, so tests import it.
 * Contract: docs/threads-runtime-design.md, "Runtime Worker: run sessions".
 */

import type { SigninEvent } from "./browser-signin.ts";
import { PERSON_APPROVED_MARK } from "./browser-spec.ts";
import type { ContainerSize } from "./container-sizes.ts";
import {
  CONTAINER_SIZES,
  DEFAULT_CONTAINER_SIZE,
  isContainerSize,
} from "./container-sizes.ts";
import { isLocalCloneUrl } from "./local-repo-spec.ts";
import type { McpServer } from "./mcp.ts";
import { parseMcpServers } from "./mcp.ts";
import type { PresentedFile } from "./presented-files.ts";
import { redact } from "./redact.ts";
import type { Parsed } from "./repo-prep-spec.ts";
import {
  AGENT_HOME,
  isGitHubCloneUrl,
  isSafeBranch,
  parseEnv,
  SNAPSHOT_DIRS,
  SNAPSHOT_PREFIX,
  WORKDIR,
} from "./repo-prep-spec.ts";
import type { RunErrorCode } from "./run-failure.ts";
import type { RunTodo } from "./run-todos.ts";
import { MAX_RUN_TODO_TITLE, MAX_RUN_TODOS } from "./run-todos.ts";
import type { RunSkill } from "./skills.ts";
import { parseRunSkills } from "./skills.ts";
import { MAX_TOKEN_LENGTH } from "./tokens.ts";
import { parseHistorySeed } from "./transcript-spec.ts";
import type { Owner, RunHarnessId } from "./types.ts";
import { isRunHarnessId, WORKSPACE_USER_ID } from "./types.ts";

/** Transcript entry, same shape as `SessionItem` in apps/web mock-thread.ts. */
export type SessionItem =
  | { id: string; text: string; type: "thought" }
  | { command: string; id: string; tool: string; type: "tool-call" }
  | { exitCode?: number; id: string; output: string; type: "tool-result" }
  | { authorId: string; id: string; text: string; type: "message" };

/** How much a worker turn may change: `plan` is read-only investigation. */
export type WorkerPermissionMode = "plan" | "bypassPermissions";

/**
 * What POST /run/capabilities reports. Convex refuses to start or message a
 * Plan-mode worker unless the runtime lists "plan" here: an older runtime
 * ignores `permissionMode` and would run the turn unattended (fail closed).
 */
export const RUN_CAPABILITIES = {
  permissionModes: ["plan", "bypassPermissions"],
  /**
   * Optional runtime features Convex may rely on. `sync`: every turn fetches
   * the base, work and `fetchRefs` refs first, and a rejected push is
   * recovered by merge (git-sync.ts). `outbox`: every run callback carries
   * `seq` (from 1, never reset) and `turn`, and is stored until Convex
   * acknowledges it. `status`: POST /run/status answers. `message-id`: a
   * repeated `/run/message` `messageId` is not queued twice.
   */
  features: ["sync", "outbox", "status", "message-id"] as string[],
} as const satisfies {
  features: readonly string[];
  permissionModes: readonly WorkerPermissionMode[];
};

export const isWorkerPermissionMode = (
  value: unknown
): value is WorkerPermissionMode =>
  value === "plan" || value === "bypassPermissions";

/** `authorId` of harness replies; Convex maps it to the worker agent. */
export const AGENT_AUTHOR = "agent";

export interface RunRepo {
  branch: string;
  cloneUrl: string;
  /**
   * A local folder without git (desktop app, `cloneUrl` is its file:// URL):
   * the agent works in the folder itself. No clone, branch, commit or push.
   */
  direct?: true;
  /** Extra refs to fetch before the turn (e.g. another session's branch). */
  fetchRefs?: string[];
  fullName: string;
  /**
   * No repository or folder at all (a research or discussion task): the
   * agent works in an empty scratch directory. No clone, branch, commit or
   * push; the other fields are placeholders (SCRATCH_REPO).
   */
  scratch?: true;
  /** Ref the work branch starts from when it is new; absent = `branch`. */
  startRef?: string;
  workBranch: string;
}

export interface RunStartInput extends Owner {
  /** The role may use the web browser (desktop runtime, docs/browser.md). */
  browser?: boolean;
  /**
   * The title of the session's tab group in the person's own browser
   * ("HND-12 Post on X"; docs/browser.md "Your own browser").
   */
  browserGroup?: string;
  /**
   * The person let this agent use apps on their computer (desktop runtime,
   * docs/desktop.md). Off unless turned on.
   */
  desktop?: boolean;
  /** Repo secrets for the agent's commands (never the git token). */
  env: Record<string, string>;
  /** GitHub installation token (write scope); "" = public clone, no push. */
  gitToken: string;
  harnessId: RunHarnessId;
  /** Container size (the agent role's); missing or unknown = basic. */
  instance: ContainerSize;
  /** Workspace MCP servers for the CLI (bearer headers are secrets). */
  mcpServers: McpServer[];
  model?: string;
  /** Absent = bypassPermissions. */
  permissionMode?: WorkerPermissionMode;
  prompt: string;
  /**
   * The role may not change the repository (read-only): nothing is
   * committed or pushed after a turn, and changes are discarded.
   */
  readOnly?: boolean;
  repo: RunRepo;
  sessionId: string;
  /** The role's skills, written into the agent's home before each turn. */
  skills?: RunSkill[];
  snapshotKey?: string;
  /** The session's thread (files presented from the sandbox are kept for it). */
  threadId?: string;
}

export interface RunMessageInput extends Owner {
  /** Replaces the stored browser flag (`RunStartInput.browser`); absent keeps it. */
  browser?: boolean;
  /** Replaces the stored desktop flag (`RunStartInput.desktop`); absent keeps it. */
  desktop?: boolean;
  /** Extra refs to fetch before the turn (e.g. another session's branch). */
  fetchRefs?: string[];
  /** Optional fresh installation token (they expire after an hour). */
  gitToken?: string;
  /** Session history summary, for a conversation that must start over. */
  historySeed?: string;
  /** Fresh MCP servers (OAuth tokens expire); absent = keep the stored ones. */
  mcpServers?: McpServer[];
  /** Caller's id for this message (dedupes a retried delivery). */
  messageId?: string;
  /** Replaces the stored mode before this turn; absent keeps it. */
  permissionMode?: WorkerPermissionMode;
  /** Replaces the stored read-only flag (`RunStartInput.readOnly`); absent keeps it. */
  readOnly?: boolean;
  runnerName: string;
  sessionId: string;
  text: string;
}

export interface RunStopInput extends Owner {
  runnerName: string;
  sessionId: string;
}

/** `POST /run/status`: the session reference, `flush` sends pending callbacks first. */
export interface RunStatusInput extends RunStopInput {
  flush?: boolean;
}

/** What `POST /run/status` answers (Convex's watchdog reconciles with it). */
export type RunStatusReply =
  | { exists: false }
  | {
      exists: true;
      status: "idle" | "running" | "stopped" | "suspending" | "suspended";
      turns: number;
      queueLength: number;
      /** A turn's prompt left the queue and its end was not reported yet. */
      inFlight: boolean;
      /** A drain runs in memory (a turn or a warm-up). */
      active: boolean;
      lastActivityAt: number;
      outbox: { pending: number; lastSeq: number; oldestAt?: number };
      /** The last terminal callback queued (with its `seq`), for a replay. */
      lastTerminal?: RunCallback;
    };

/** `POST /run/suspend`: same reference as stop. */
export type RunSuspendInput = RunStopInput;

export interface RunResumeInput extends RunStopInput {
  /** Optional fresh installation token (a fallback clone may need it). */
  gitToken?: string;
  /** Session history summary, for a conversation that must start over. */
  historySeed?: string;
}

/** Why a session was suspended: Convex asked, or 30 min without turns. */
export type SuspendReason = "manual" | "idle";

export type RunEvent =
  | "started"
  | "items"
  | "turn-finished"
  | "failed"
  | "stopped"
  | "suspended"
  | "resumed"
  | "remote-control-started"
  | "remote-control-ended";

/**
 * Events that end or change the session's lifecycle: kept in the outbox
 * until delivered (up to a day) and replayed by `/run/status`. `started`
 * and `items` may be dropped under pressure.
 */
export const TERMINAL_RUN_EVENTS: readonly RunEvent[] = [
  "turn-finished",
  "failed",
  "stopped",
  "suspended",
  "resumed",
  "remote-control-started",
  "remote-control-ended",
];

export const isTerminalRunEvent = (event: RunEvent): boolean =>
  TERMINAL_RUN_EVENTS.includes(event);

/** `remote-control-ended` only: why (see remote-control-spec.ts). */
export type RemoteControlEndReason =
  | "exited"
  | "stopped"
  | "timeout"
  | "error"
  | "session-ended";

/** A commit the turn added (short subject line). */
export interface TurnCommit {
  sha: string;
  subject: string;
}

export interface RunResult {
  /** Cumulative diff vs the base branch (`base...HEAD`). */
  additions?: number;
  /**
   * Files the final text links or mentions that exist on this computer
   * (local runtime only, presented-files.ts); absent = none.
   */
  attachments?: PresentedFile[];
  branch?: string;
  /** HEAD of the work branch; only set when this turn added commits. */
  commitSha?: string;
  /** Cost of this turn only (USD). */
  costUsd?: number;
  /** The turn was cut short (time limit or interruption). */
  cutOff?: "timeout" | "interrupted";
  deletions?: number;
  /**
   * A read-only role's turn left changes (or commits); they were discarded
   * instead of committed and pushed (`pushState: "nothing"`).
   */
  discardedChanges?: boolean;
  filesChanged?: number;
  /** The work branch was rewritten (force-pushed) by this turn. */
  historyRewritten?: boolean;
  /** Input tokens of this turn (incl. cached), where the CLI reports them. */
  inputTokens?: number;
  /** Commits this turn added (newest first, <= 20); [] = none. */
  newCommits?: TurnCommit[];
  /** Output tokens of this turn, where the CLI reports them. */
  outputTokens?: number;
  /** `pushState: "failed"` only: a short machine-readable reason (<= 64). */
  pushErrorCode?: string;
  pushed: boolean;
  /** Outcome of the end-of-turn push. */
  pushState?: "pushed" | "nothing" | "failed";
  /** New files left out of the commit (over 5 MB). */
  skippedFiles?: number;
  /** Final assistant text of the turn (<= 4 KB). */
  text: string;
  /** This turn's own diff (turn-start HEAD..HEAD). */
  turnAdditions?: number;
  turnDeletions?: number;
  turnFilesChanged?: number;
}

export interface RunCallback {
  cliSessionId?: string;
  /**
   * `remote-control-ended` only: the CLI may have rotated the login's
   * refresh token and it could not be read back (reconnect needed).
   */
  credentialsLost?: boolean;
  error?: string;
  /**
   * `failed` only: why, when it is one Convex acts on (run-failure.ts):
   * `auth` = the harness login is missing or dead (reconnect), `usage_limit`
   * = the plan's limit was hit. Absent = an ordinary failure.
   */
  errorCode?: RunErrorCode;
  event: RunEvent;
  items?: SessionItem[];
  kind: "run";
  organizationId: string;
  /** `suspended` only: why. */
  reason?: SuspendReason;
  /** `remote-control-ended` only: why. */
  remoteControlReason?: RemoteControlEndReason;
  /** `failed` with `usage_limit` only: when the limit resets (ms), if known. */
  resetsAt?: number;
  result?: RunResult;
  /** Per-run callback sequence number (orders and dedupes events). */
  seq?: number;
  sessionId: string;
  /**
   * `items` only: where one of the agent's browser sign-in requests is
   * (browser-signin.ts), for its card in the thread.
   */
  signin?: SigninEvent;
  /**
   * `suspended` only: when the workspace snapshot it resumes from was
   * written (an older one when this suspend saved none); absent = none.
   */
  snapshotSavedAt?: number;
  /**
   * `items` only: the agent's to-do list as of this callback (run-todos.ts),
   * when it changed since the last one. Always the whole list.
   */
  todos?: RunTodo[];
  /** Turn number within the run the event belongs to. */
  turn?: number;
  /** `remote-control-started` only: the claude.ai session URL. */
  url?: string;
  userId: string;
}

const MAX_ID_LENGTH = 128;
const MAX_USER_ID_LENGTH = 256;
const MAX_FULL_NAME_LENGTH = 200;
const MAX_MODEL_LENGTH = 128;
/** Prompts go to the CLI on stdin or as one argv item (Linux caps one at 128 KiB). */
export const MAX_PROMPT_LENGTH = 32_000;
const MAX_SNAPSHOT_KEY_LENGTH = 512;
const MAX_REF_LENGTH = 255;
const MAX_FETCH_REFS = 20;
const MAX_MESSAGE_ID_LENGTH = 128;

const SAFE_ID = /^[A-Za-z0-9_-]+$/u;
/** Convex ids are 32 characters; anything this long is not one. */
const MAX_THREAD_ID = 64;
/** A tab group title (the browser shows a short one; groupTitleOf clips it). */
const MAX_BROWSER_GROUP = 200;
const FULL_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:[\]/-]*$/u;
const SNAPSHOT_FILE = /^[A-Za-z0-9_-]+\.tar\.zst$/u;
const GIT_REF = /^[A-Za-z0-9._/*-]+$/u;
// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/u;
const WHITESPACE = /\s/u;
const NUL = "\u0000";

const fail = <T>(message: string): Parsed<T> => ({ ok: false, message });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isSafeId = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_ID_LENGTH &&
  SAFE_ID.test(value);

const isUserId = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_USER_ID_LENGTH &&
  !CONTROL_CHARS.test(value);

export const isToken = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= MAX_TOKEN_LENGTH &&
  !WHITESPACE.test(value) &&
  !CONTROL_CHARS.test(value);

const isPromptText = (value: unknown): value is string =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  value.length <= MAX_PROMPT_LENGTH &&
  !value.includes(NUL);

/** `TaskRunner` name for a session: message/stop must reach the same DO. */
export const sessionRunnerName = (sessionId: string): string =>
  `session:${sessionId}`;

interface SessionRef extends Owner {
  sessionId: string;
}

const parseSessionRef = (body: unknown): Parsed<SessionRef> => {
  if (!isRecord(body)) {
    return fail("Body must be a JSON object.");
  }
  const { organizationId, userId, sessionId } = body;
  if (!isSafeId(organizationId)) {
    return fail("Invalid organizationId.");
  }
  if (!isUserId(userId)) {
    return fail("Invalid userId.");
  }
  if (!isSafeId(sessionId)) {
    return fail("Invalid sessionId.");
  }
  return { ok: true, value: { organizationId, userId, sessionId } };
};

/** A ref name to fetch or start from: 1-255 safe characters, no `..`. */
const isRunRef = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_REF_LENGTH &&
  GIT_REF.test(value) &&
  !value.includes("..");

/** Optional `fetchRefs`: absent = undefined; otherwise <= 20 valid refs. */
const parseFetchRefs = (
  value: unknown,
  field: string
): Parsed<string[] | undefined> => {
  if (value === undefined) {
    return { ok: true, value: undefined };
  }
  const valid =
    Array.isArray(value) &&
    value.length <= MAX_FETCH_REFS &&
    value.every(isRunRef);
  return valid ? { ok: true, value: [...value] } : fail(`Invalid ${field}.`);
};

/** The repo of a session without a repository: an empty scratch workspace. */
export const SCRATCH_REPO: RunRepo = {
  fullName: "scratch",
  cloneUrl: "",
  branch: "scratch",
  workBranch: "scratch-work",
  scratch: true,
};

/** The work tree is not a git clone (a plain folder or a scratch workspace). */
export const isGitlessRepo = (repo: RunRepo): boolean =>
  repo.direct === true || repo.scratch === true;

const parseRepo = (value: unknown): Parsed<RunRepo> => {
  if (!isRecord(value)) {
    return fail("Missing repo.");
  }
  if (value.scratch === true) {
    return { ok: true, value: { ...SCRATCH_REPO } };
  }
  const { fullName, cloneUrl, branch, workBranch } = value;
  if (
    typeof fullName !== "string" ||
    fullName.length > MAX_FULL_NAME_LENGTH ||
    !FULL_NAME.test(fullName)
  ) {
    return fail("Invalid repo.fullName.");
  }
  if (!(isGitHubCloneUrl(cloneUrl) || isLocalCloneUrl(cloneUrl))) {
    return fail("repo.cloneUrl must be https://github.com/<owner>/<repo>.git.");
  }
  if (!isSafeBranch(branch)) {
    return fail("Invalid repo.branch.");
  }
  if (!isSafeBranch(workBranch)) {
    return fail("Invalid repo.workBranch.");
  }
  if (workBranch === branch) {
    return fail("repo.workBranch must differ from repo.branch.");
  }
  const { startRef } = value;
  if (startRef !== undefined && !isRunRef(startRef)) {
    return fail("Invalid repo.startRef.");
  }
  const fetchRefs = parseFetchRefs(value.fetchRefs, "repo.fetchRefs");
  if (!fetchRefs.ok) {
    return fetchRefs;
  }
  const direct = value.direct === true;
  if (direct && !isLocalCloneUrl(cloneUrl)) {
    return fail("repo.direct is only for a local folder.");
  }
  return {
    ok: true,
    value: {
      fullName,
      cloneUrl,
      branch,
      workBranch,
      ...(direct ? { direct: true as const } : {}),
      ...(startRef === undefined ? {} : { startRef }),
      ...(fetchRefs.value ? { fetchRefs: fetchRefs.value } : {}),
    },
  };
};

const parseModel = (value: unknown): Parsed<string | undefined> => {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: undefined };
  }
  if (
    typeof value !== "string" ||
    value.length > MAX_MODEL_LENGTH ||
    !MODEL.test(value)
  ) {
    return fail("Invalid model.");
  }
  return { ok: true, value };
};

/** An optional boolean field (absent or null = unset). */
const parseOptionalFlag = (
  value: unknown,
  field: string
): Parsed<boolean | undefined> => {
  if (value === undefined || value === null) {
    return { ok: true, value: undefined };
  }
  return typeof value === "boolean"
    ? { ok: true, value }
    : fail(`${field} must be a boolean.`);
};

const parsePermissionMode = (
  value: unknown
): Parsed<WorkerPermissionMode | undefined> => {
  if (value === undefined || value === null) {
    return { ok: true, value: undefined };
  }
  return isWorkerPermissionMode(value)
    ? { ok: true, value }
    : fail("permissionMode must be plan or bypassPermissions.");
};

/** Only this org's snapshots: `repo-snapshots/v1/<org>/<repo>/<prep>.tar.zst`. */
const parseSnapshotKey = (
  value: unknown,
  organizationId: string
): Parsed<string | undefined> => {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: undefined };
  }
  if (typeof value !== "string" || value.length > MAX_SNAPSHOT_KEY_LENGTH) {
    return fail("Invalid snapshotKey.");
  }
  const prefix = `${SNAPSHOT_PREFIX}/${organizationId}/`;
  const rest = value.startsWith(prefix) ? value.slice(prefix.length) : "";
  const [repositoryId, file, ...extra] = rest.split("/");
  const valid =
    extra.length === 0 &&
    isSafeId(repositoryId) &&
    file !== undefined &&
    SNAPSHOT_FILE.test(file);
  return valid ? { ok: true, value } : fail("Invalid snapshotKey.");
};

/** A start's container size: missing = basic, unknown = rejected. */
const parseContainerSize = (value: unknown): Parsed<ContainerSize> => {
  if (value === undefined || value === null) {
    return { ok: true, value: DEFAULT_CONTAINER_SIZE };
  }
  return isContainerSize(value)
    ? { ok: true, value }
    : fail(`instance must be one of ${CONTAINER_SIZES.join(", ")}.`);
};

/** The optional extras of a start: the role's skills and the session's thread. */
const parseStartExtras = (
  record: Record<string, unknown>
): Parsed<
  Pick<
    RunStartInput,
    "browser" | "browserGroup" | "desktop" | "skills" | "threadId"
  >
> => {
  const skills = parseRunSkills(record.skills);
  if (!skills.ok) {
    return skills;
  }
  const browser = parseOptionalFlag(record.browser, "browser");
  if (!browser.ok) {
    return browser;
  }
  const desktop = parseOptionalFlag(record.desktop, "desktop");
  if (!desktop.ok) {
    return desktop;
  }
  const { threadId } = record;
  const validThread =
    threadId === undefined ||
    (typeof threadId === "string" &&
      SAFE_ID.test(threadId) &&
      threadId.length <= MAX_THREAD_ID);
  if (!validThread) {
    return fail("Invalid threadId.");
  }
  const { browserGroup } = record;
  const validGroup =
    browserGroup === undefined ||
    (typeof browserGroup === "string" &&
      browserGroup.length <= MAX_BROWSER_GROUP);
  if (!validGroup) {
    return fail("Invalid browserGroup.");
  }
  return {
    ok: true,
    value: {
      ...(skills.value.length > 0 ? { skills: skills.value } : {}),
      ...(browser.value ? { browser: true } : {}),
      ...(typeof browserGroup === "string" && browserGroup.trim()
        ? { browserGroup: browserGroup.trim() }
        : {}),
      ...(desktop.value ? { desktop: true } : {}),
      // An id, never a path: files the agent presents are kept under it.
      ...(typeof threadId === "string" ? { threadId } : {}),
    },
  };
};

/** Validates a `POST /run/start` body. */
export const parseRunStart = (body: unknown): Parsed<RunStartInput> => {
  const ref = parseSessionRef(body);
  if (!ref.ok) {
    return ref;
  }
  const record = body as Record<string, unknown>;
  const { harnessId } = record;
  if (typeof harnessId !== "string" || !isRunHarnessId(harnessId)) {
    return fail(
      "harnessId must be claude-code, github-copilot, cursor, codex, antigravity or gemini-cli."
    );
  }
  const model = parseModel(record.model);
  if (!model.ok) {
    return model;
  }
  const permissionMode = parsePermissionMode(record.permissionMode);
  if (!permissionMode.ok) {
    return permissionMode;
  }
  const readOnly = parseOptionalFlag(record.readOnly, "readOnly");
  if (!readOnly.ok) {
    return readOnly;
  }
  const repo = parseRepo(record.repo);
  if (!repo.ok) {
    return repo;
  }
  const snapshotKey = parseSnapshotKey(
    record.snapshotKey,
    ref.value.organizationId
  );
  if (!snapshotKey.ok) {
    return snapshotKey;
  }
  if (!isToken(record.gitToken)) {
    return fail("Invalid gitToken.");
  }
  const env = parseEnv(record.env ?? {});
  if (!env.ok) {
    return env;
  }
  if (!isPromptText(record.prompt)) {
    return fail(`prompt must be 1-${MAX_PROMPT_LENGTH} characters.`);
  }
  const instance = parseContainerSize(record.instance);
  if (!instance.ok) {
    return instance;
  }
  const mcpServers = parseMcpServers(record.mcpServers);
  if (!mcpServers.ok) {
    return mcpServers;
  }
  const extras = parseStartExtras(record);
  if (!extras.ok) {
    return extras;
  }
  return {
    ok: true,
    value: {
      ...ref.value,
      ...extras.value,
      harnessId,
      repo: repo.value,
      gitToken: record.gitToken,
      env: env.value,
      prompt: record.prompt,
      instance: instance.value,
      mcpServers: mcpServers.value,
      ...(model.value ? { model: model.value } : {}),
      ...(permissionMode.value ? { permissionMode: permissionMode.value } : {}),
      ...(readOnly.value ? { readOnly: true } : {}),
      ...(snapshotKey.value ? { snapshotKey: snapshotKey.value } : {}),
    },
  };
};

export const parseRunnerRef = (
  body: unknown
): Parsed<SessionRef & { runnerName: string }> => {
  const ref = parseSessionRef(body);
  if (!ref.ok) {
    return ref;
  }
  const { runnerName } = body as Record<string, unknown>;
  if (runnerName !== sessionRunnerName(ref.value.sessionId)) {
    return fail("runnerName does not match sessionId.");
  }
  return { ok: true, value: { ...ref.value, runnerName } };
};

/** A message's `readOnly` / `browser` / `desktop` (absent = keep the stored one). */
const parseMessageFlags = (
  readOnly: unknown,
  browser: unknown,
  desktop: unknown
): Parsed<Pick<RunMessageInput, "browser" | "desktop" | "readOnly">> => {
  const readOnlyFlag = parseOptionalFlag(readOnly, "readOnly");
  if (!readOnlyFlag.ok) {
    return readOnlyFlag;
  }
  const browserFlag = parseOptionalFlag(browser, "browser");
  if (!browserFlag.ok) {
    return browserFlag;
  }
  const desktopFlag = parseOptionalFlag(desktop, "desktop");
  if (!desktopFlag.ok) {
    return desktopFlag;
  }
  return {
    ok: true,
    value: {
      ...(readOnlyFlag.value === undefined
        ? {}
        : { readOnly: readOnlyFlag.value }),
      ...(browserFlag.value === undefined
        ? {}
        : { browser: browserFlag.value }),
      ...(desktopFlag.value === undefined
        ? {}
        : { desktop: desktopFlag.value }),
    },
  };
};

/** Validates a `POST /run/message` body. */
export const parseRunMessage = (body: unknown): Parsed<RunMessageInput> => {
  const ref = parseRunnerRef(body);
  if (!ref.ok) {
    return ref;
  }
  const {
    text,
    gitToken,
    mcpServers,
    historySeed,
    permissionMode,
    messageId,
    fetchRefs,
    readOnly,
    browser,
    desktop,
  } = body as Record<string, unknown>;
  const seed = parseHistorySeed(historySeed);
  const mode = parsePermissionMode(permissionMode);
  if (!mode.ok) {
    return mode;
  }
  const flags = parseMessageFlags(readOnly, browser, desktop);
  if (!flags.ok) {
    return flags;
  }
  if (!isPromptText(text)) {
    return fail(`text must be 1-${MAX_PROMPT_LENGTH} characters.`);
  }
  if (gitToken !== undefined && !isToken(gitToken)) {
    return fail("Invalid gitToken.");
  }
  const servers =
    mcpServers === undefined ? undefined : parseMcpServers(mcpServers);
  if (servers && !servers.ok) {
    return servers;
  }
  const messageIdValid =
    messageId === undefined ||
    (typeof messageId === "string" &&
      messageId.length > 0 &&
      messageId.length <= MAX_MESSAGE_ID_LENGTH);
  if (!messageIdValid) {
    return fail(`messageId must be 1-${MAX_MESSAGE_ID_LENGTH} characters.`);
  }
  const refs = parseFetchRefs(fetchRefs, "fetchRefs");
  if (!refs.ok) {
    return refs;
  }
  return {
    ok: true,
    value: {
      ...ref.value,
      text,
      ...(gitToken ? { gitToken } : {}),
      ...(servers ? { mcpServers: servers.value } : {}),
      ...(seed ? { historySeed: seed } : {}),
      ...(mode.value ? { permissionMode: mode.value } : {}),
      ...flags.value,
      ...(typeof messageId === "string" ? { messageId } : {}),
      ...(refs.value ? { fetchRefs: refs.value } : {}),
    },
  };
};

/** Validates a `POST /run/stop` body. */
export const parseRunStop = (body: unknown): Parsed<RunStopInput> =>
  parseRunnerRef(body);

/** Validates a `POST /run/status` body. */
export const parseRunStatus = (body: unknown): Parsed<RunStatusInput> => {
  const ref = parseRunnerRef(body);
  if (!ref.ok) {
    return ref;
  }
  const { flush } = body as Record<string, unknown>;
  if (flush !== undefined && typeof flush !== "boolean") {
    return fail("flush must be a boolean.");
  }
  return { ok: true, value: { ...ref.value, ...(flush ? { flush } : {}) } };
};

/** Validates a `POST /run/suspend` body. */
export const parseRunSuspend = (body: unknown): Parsed<RunSuspendInput> =>
  parseRunnerRef(body);

/** Validates a `POST /run/resume` body. */
export const parseRunResume = (body: unknown): Parsed<RunResumeInput> => {
  const ref = parseRunnerRef(body);
  if (!ref.ok) {
    return ref;
  }
  const { gitToken, historySeed } = body as Record<string, unknown>;
  if (gitToken !== undefined && !isToken(gitToken)) {
    return fail("Invalid gitToken.");
  }
  const seed = parseHistorySeed(historySeed);
  return {
    ok: true,
    value: {
      ...ref.value,
      ...(gitToken ? { gitToken } : {}),
      ...(seed ? { historySeed: seed } : {}),
    },
  };
};

/**
 * How a request's owner relates to a session's: the same owner; the
 * workspace identity taking over a member's session of the same workspace
 * (`rehome`: one connection per workspace, every run on it); or anyone
 * else (refused).
 */
export const sessionOwnership = (
  state: Owner & { sessionId: string },
  ref: Owner & { sessionId: string }
): "same" | "rehome" | "other" => {
  if (
    state.sessionId !== ref.sessionId ||
    state.organizationId !== ref.organizationId
  ) {
    return "other";
  }
  if (state.userId === ref.userId) {
    return "same";
  }
  return ref.userId === WORKSPACE_USER_ID ? "rehome" : "other";
};

/**
 * A setup or turn step failed, with a message fit for the transcript.
 * `errorCode`: the `failed` callback's code (run-failure.ts), e.g. `auth`
 * when the harness isn't connected or its login expired.
 */
export class RunFailure extends Error {
  readonly errorCode?: RunErrorCode;

  constructor(message: string, errorCode?: RunErrorCode) {
    super(message);
    if (errorCode) {
      this.errorCode = errorCode;
    }
  }
}

// --- Items: clamping, redaction, batching ---------------------------------

export const MAX_TOOL_OUTPUT = 2048;
export const MAX_MESSAGE_TEXT = 4096;
export const MAX_COMMAND = 1024;
export const MAX_RUN_ERROR = 1000;
export const MAX_ITEMS_PER_POST = 50;
export const FLUSH_INTERVAL_MS = 1500;
/** Every callback body stays under 64 KB; keep headroom for the envelope. */
export const MAX_RUN_CALLBACK_BYTES = 56 * 1024;

const ELLIPSIS = "…";

/** Keeps the start of `text` (messages, commands). */
export const clampHead = (text: string, max: number): string =>
  text.length > max
    ? `${text.slice(0, max - ELLIPSIS.length)}${ELLIPSIS}`
    : text;

/** Keeps the end of `text` (tool output: errors are usually at the end). */
export const clampTail = (text: string, max: number): string =>
  text.length > max
    ? `${ELLIPSIS}${text.slice(text.length - max + ELLIPSIS.length)}`
    : text;

const REDACTED = "[redacted]";

/** Redacts exact secrets (longest first) and token shapes. */
export const scrub = (text: string, secrets: readonly string[]): string => {
  let clean = text;
  for (const secret of secrets) {
    clean = clean.split(secret).join(REDACTED);
  }
  return redact(clean);
};

/**
 * Room kept around a clamp before scrubbing: longer than any secret or
 * token shape, so one cut in half by the first clamp is cut off by the
 * second one, never shown in part.
 */
const SCRUB_MARGIN = 16 * 1024;

/**
 * Scrubs, then keeps the start of `text`. A huge text is cut first, so a
 * multi-MB output is never scanned whole (the runtime shares its process
 * with the app).
 */
const scrubHead = (text: string, secrets: readonly string[], max: number) =>
  clampHead(scrub(text.slice(0, max + SCRUB_MARGIN), secrets), max);

/** Scrubs, then keeps the end of `text` (see `scrubHead`). */
const scrubTail = (text: string, secrets: readonly string[], max: number) =>
  clampTail(
    scrub(text.slice(Math.max(0, text.length - max - SCRUB_MARGIN)), secrets),
    max
  );

/** Redacts and clamps one item to its per-type limit. */
export const cleanItem = (
  item: SessionItem,
  secrets: readonly string[]
): SessionItem => {
  switch (item.type) {
    case "tool-call":
      return {
        ...item,
        tool: scrubHead(item.tool, secrets, 100),
        command: scrubHead(item.command, secrets, MAX_COMMAND),
      };
    case "tool-result":
      return {
        ...item,
        output: scrubTail(item.output, secrets, MAX_TOOL_OUTPUT),
      };
    default:
      return {
        ...item,
        text: scrubHead(item.text, secrets, MAX_MESSAGE_TEXT),
      };
  }
};

const encoder = new TextEncoder();

export const jsonBytes = (value: unknown): number =>
  encoder.encode(JSON.stringify(value)).byteLength;

/** Room a callback keeps for the to-do list (cleanTodos fits it in). */
export const MAX_TODOS_BYTES = 12 * 1024;

/**
 * The to-do list as sent: redacted, clamped, and cut to MAX_TODOS_BYTES
 * (present-tense lines go first, then items from the end).
 */
export const cleanTodos = (
  todos: readonly RunTodo[],
  secrets: readonly string[]
): RunTodo[] => {
  let clean = todos.slice(0, MAX_RUN_TODOS).map((todo) => ({
    ...todo,
    title: clampHead(scrub(todo.title, secrets), MAX_RUN_TODO_TITLE),
    ...(todo.activeForm
      ? {
          activeForm: clampHead(
            scrub(todo.activeForm, secrets),
            MAX_RUN_TODO_TITLE
          ),
        }
      : {}),
  }));
  if (jsonBytes(clean) > MAX_TODOS_BYTES) {
    clean = clean.map(({ activeForm: _line, ...todo }) => todo);
  }
  while (clean.length > 0 && jsonBytes(clean) > MAX_TODOS_BYTES) {
    clean = clean.slice(0, -1);
  }
  return clean;
};

/**
 * Splits items into chunks of at most `maxItems` whose JSON stays under
 * `maxBytes` (items are already clamped, so one always fits).
 */
export const chunkItems = (
  items: readonly SessionItem[],
  maxItems = MAX_ITEMS_PER_POST,
  maxBytes = MAX_RUN_CALLBACK_BYTES - 1024 - MAX_TODOS_BYTES
): SessionItem[][] => {
  const chunks: SessionItem[][] = [];
  let current: SessionItem[] = [];
  let bytes = 2;
  for (const item of items) {
    const size = jsonBytes(item) + 1;
    if (
      current.length > 0 &&
      (current.length >= maxItems || bytes + size > maxBytes)
    ) {
      chunks.push(current);
      current = [];
      bytes = 2;
    }
    current.push(item);
    bytes += size;
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
};

export interface ItemBatcher {
  add: (items: readonly SessionItem[]) => void;
  /** Sends whatever is buffered; resolves once every send so far is done. */
  flush: () => Promise<void>;
  /**
   * Something besides items changed (the agent's to-do list): send it now,
   * with whatever items are buffered (none is fine). While a send is in
   * flight, nudges wait for it and then share one send, so a burst of
   * changes is one callback carrying the latest list.
   */
  nudge: () => void;
}

export interface BatcherOptions {
  intervalMs?: number;
  maxItems?: number;
  /** Called with each chunk, one at a time, in order. */
  send: (items: SessionItem[]) => Promise<void>;
}

/**
 * Buffers items and sends them in order: as soon as `maxItems` are
 * buffered, `intervalMs` after the first buffered item, or right away on a
 * nudge (once the send in flight, if any, is done).
 *
 * A nudge never waits on a timer: a to-do change is what a person watches
 * live, and the callback, the Convex HTTP action and the page's update
 * already take a few hundred ms on a busy machine (todo-progress.ts allows
 * 1500 ms in all).
 */
export const createItemBatcher = ({
  send,
  maxItems = MAX_ITEMS_PER_POST,
  intervalMs = FLUSH_INTERVAL_MS,
}: BatcherOptions): ItemBatcher => {
  let buffer: SessionItem[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let nudged = false;
  /** Chunks handed to `send` and not settled yet. */
  let inFlight = 0;
  let chain: Promise<void> = Promise.resolve();

  /** A send is done: a nudge that came meanwhile goes out now. */
  const settled = (): void => {
    inFlight -= 1;
    if (inFlight === 0 && nudged) {
      drain();
    }
  };

  const drain = (): Promise<void> => {
    clearTimeout(timer);
    timer = undefined;
    const pending = buffer;
    buffer = [];
    const chunks = chunkItems(pending, maxItems);
    if (chunks.length === 0 && nudged) {
      chunks.push([]);
    }
    nudged = false;
    for (const chunk of chunks) {
      inFlight += 1;
      chain = chain
        .then(() => send(chunk))
        .catch(() => undefined)
        .finally(settled);
    }
    return chain;
  };

  return {
    add: (items) => {
      if (items.length === 0) {
        return;
      }
      buffer.push(...items);
      if (buffer.length >= maxItems) {
        drain();
        return;
      }
      timer ??= setTimeout(drain, intervalMs);
    },
    flush: drain,
    nudge: () => {
      nudged = true;
      if (inFlight === 0) {
        drain();
      }
    },
  };
};

/** Trims `result.text` then `error` until the body fits `maxBytes`. */
export const fitRunCallback = (
  payload: RunCallback,
  maxBytes = MAX_RUN_CALLBACK_BYTES
): RunCallback => {
  let fitted = payload;
  while (jsonBytes(fitted) > maxBytes) {
    const over = jsonBytes(fitted) - maxBytes;
    if (fitted.result && fitted.result.text.length > 0) {
      const { text } = fitted.result;
      const keep = Math.max(0, text.length - over - 16);
      fitted = {
        ...fitted,
        result: { ...fitted.result, text: text.slice(0, keep) },
      };
    } else if (fitted.error) {
      const keep = Math.max(0, fitted.error.length - over - 16);
      fitted = { ...fitted, error: fitted.error.slice(0, keep) };
    } else {
      return fitted;
    }
  }
  return fitted;
};

// --- Git around turns -------------------------------------------------------

export const GIT_NAME = "Handoff Agent";
export const GIT_EMAIL = "agent@handoff.local";

/** Unpacks a repo-prep snapshot (zstd tar relative to /home/agent) from stdin. */
export const restoreCommand = (): string[] => [
  "sh",
  "-c",
  `rm -rf ${WORKDIR} && mkdir -p ${AGENT_HOME} && zstd -d -q -c | tar -C ${AGENT_HOME} -xf -`,
];

// --- Suspend / resume --------------------------------------------------------

/** Suspended sessions' workspaces, in the repo snapshot bucket. */
export const SESSION_SNAPSHOT_PREFIX = "session-snapshots/v1";

/** The turn a suspend may cut: its prompt left the queue when it started. */
export interface InFlightTurn {
  prompt: string;
  /** The CLI streamed output for it (it took the prompt). */
  recorded: boolean;
}

/**
 * The queue after a suspend. A cut turn's prompt goes back to the head
 * unless the saved Claude Code transcript already holds it (the CLI took it
 * and `--resume` will carry it): cut during setup, on another harness, or
 * without a saved transcript, it would be lost otherwise.
 */
export const queueAfterSuspend = (input: {
  harnessId: RunHarnessId;
  inFlight?: InFlightTurn;
  queue: readonly string[];
  transcriptsSaved: boolean;
}): string[] => {
  const { inFlight, queue } = input;
  if (!inFlight) {
    return [...queue];
  }
  const inTranscript =
    inFlight.recorded &&
    input.harnessId === "claude-code" &&
    input.transcriptsSaved;
  return inTranscript ? [...queue] : [inFlight.prompt, ...queue];
};

/** Turns lost to a runtime restart that are continued in a row. */
export const MAX_TURN_RECOVERIES = 2;

/** The prompt that continues a turn a runtime restart cut. */
export const RECOVERY_PROMPT =
  "Your previous turn was interrupted by an infrastructure restart. Check `git status` and `git log`, then continue the task.";

/**
 * The queue after a turn lost to a runtime restart. The CLI took the
 * prompt (its conversation, restored by `--resume`, holds it): continue
 * with `RECOVERY_PROMPT`. It never got it: the prompt itself runs again.
 * A turn a person's yes started (`PERSON_APPROVED_MARK`) keeps the yes:
 * its continuation may still do the step they approved, instead of being
 * stopped by Ask me first and asking them again.
 */
export const queueAfterInterruption = (
  inFlight: InFlightTurn | undefined,
  queue: readonly string[]
): string[] => {
  if (inFlight && !inFlight.recorded) {
    return [inFlight.prompt, ...queue];
  }
  const approved = inFlight?.prompt.includes(PERSON_APPROVED_MARK) ?? false;
  return [
    approved
      ? `${RECOVERY_PROMPT}\n\n${PERSON_APPROVED_MARK}`
      : RECOVERY_PROMPT,
    ...queue,
  ];
};

/** One per session, overwritten on every suspend, deleted on stop. */
export const sessionSnapshotKey = ({
  organizationId,
  sessionId,
}: Owner & { sessionId: string }): string =>
  `${SESSION_SNAPSHOT_PREFIX}/${organizationId}/${sessionId}.tar.zst`;

const CLI_SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/u;

/**
 * Prints the CLI conversation files to keep across a suspend, relative to
 * /home/agent, one per line: Claude Code's transcript
 * (`.claude/projects/<cwd>/<id>.jsonl`) and its per-session directory
 * (subagent transcripts, large tool results). Never the rest of the config
 * dir (credentials, settings). Other harnesses: nothing (their
 * conversation starts over after a resume). `$1` = CLI session id.
 */
export const transcriptPathsCommand = (
  harnessId: RunHarnessId,
  cliSessionId: string | undefined
): string[] | undefined => {
  if (
    harnessId !== "claude-code" ||
    !cliSessionId ||
    !CLI_SESSION_ID.test(cliSessionId)
  ) {
    return;
  }
  return [
    "sh",
    "-c",
    [
      `cd ${AGENT_HOME} || exit 90`,
      'for f in .claude/projects/*/"$1".jsonl .claude/projects/*/"$1"; do if [ -e "$f" ]; then printf "%s\\n" "$f"; fi; done',
      "exit 0",
    ].join("\n"),
    "transcripts",
    cliSessionId,
  ];
};

const TRANSCRIPT_PATH =
  /^\.claude\/projects\/[^/\s]+\/[A-Za-z0-9_-]+(?:\.jsonl)?$/u;

/** The transcript paths `transcriptPathsCommand` printed (others dropped). */
export const parseTranscriptPaths = (stdout: string): string[] =>
  stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => TRANSCRIPT_PATH.test(line) && !line.includes(".."));

/**
 * Writes a zstd tar (relative to /home/agent) of the work tree, the tool
 * caches and the given CLI transcript paths (`$@`) to stdout. Same status
 * handling as the repo-prep snapshot; restore with `restoreCommand`.
 */
export const sessionSnapshotCommand = (transcripts: readonly string[]) => [
  "sh",
  "-c",
  [
    `cd ${AGENT_HOME} || exit 90`,
    "[ -d work/.git ] || exit 93",
    `for d in work ${SNAPSHOT_DIRS.join(" ")}; do if [ -e "$d" ]; then set -- "$@" "$d"; fi; done`,
    "status=/tmp/handoff-tar-status",
    'rm -f "$status"',
    `{ tar -C ${AGENT_HOME} -cf - "$@"; echo $? > "$status"; } | zstd -T0 -3 -q -c`,
    "z=$?",
    't=$(cat "$status" 2>/dev/null || echo 99)',
    'if [ "$t" -ge 2 ]; then echo "tar exited with code $t" >&2; exit 91; fi',
    'if [ "$z" -ne 0 ]; then echo "zstd exited with code $z" >&2; exit 92; fi',
  ].join("\n"),
  "snapshot",
  ...transcripts,
];

const PULL_HEAD = /^refs\/pull\/(?<n>[0-9]+|\*)\/head$/u;
const HEADS_PREFIX = "refs/heads/";

/**
 * Where a fetched ref lands: `refs/heads/<x>` (or a bare `<x>`) in
 * `refs/remotes/origin/<x>`, `refs/pull/<n>/head` in
 * `refs/remotes/origin/pr/<n>`; globs keep their `*`. Other refs: undefined.
 */
export const trackingRefspec = (
  ref: string
): { dst: string; src: string } | undefined => {
  const pull = PULL_HEAD.exec(ref)?.groups?.n;
  if (pull) {
    return { src: ref, dst: `refs/remotes/origin/pr/${pull}` };
  }
  if (ref.startsWith(HEADS_PREFIX)) {
    const name = ref.slice(HEADS_PREFIX.length);
    return name ? { src: ref, dst: `refs/remotes/origin/${name}` } : undefined;
  }
  if (ref.startsWith("refs/")) {
    return;
  }
  return { src: `${HEADS_PREFIX}${ref}`, dst: `refs/remotes/origin/${ref}` };
};

/**
 * Fetches the base branch (and the work branch if a previous container
 * already pushed it), checks out the work branch, and sets the identity.
 * A new work branch starts from `startRef` when it can be fetched, else
 * from the base. A local work branch with commits the remote one lacks (or,
 * with no remote one, beyond its start) is kept as is: `reconcileCommand`
 * merges it with the remote later, local commits are never discarded.
 * `$1` = base branch, `$2` = work branch, `$3`/`$4` = the start ref and its
 * tracking ref ("" = none). Needs `gitAuthEnv`.
 */
export const checkoutCommand = (repo: RunRepo): string[] => {
  const start = repo.startRef ? trackingRefspec(repo.startRef) : undefined;
  return [
    "sh",
    "-c",
    [
      `cd ${WORKDIR} || exit 90`,
      'git fetch -q --depth=50 --no-tags origin "+refs/heads/$1:refs/remotes/origin/$1" || exit 91',
      'remote=""',
      'if git fetch -q --depth=50 --no-tags origin "+refs/heads/$2:refs/remotes/origin/$2" 2>/dev/null; then remote="refs/remotes/origin/$2"; fi',
      'start="refs/remotes/origin/$1"',
      'if [ -n "$remote" ]; then start="$remote"; elif [ -n "$4" ] && git fetch -q --depth=50 --no-tags origin "+$3:$4" 2>/dev/null; then start="$4"; fi',
      "keep=no",
      'if git rev-parse -q --verify "refs/heads/$2" >/dev/null && [ -n "$(git rev-list -n 1 "refs/heads/$2" --not "$start" 2>/dev/null)" ]; then keep=yes; fi',
      'if [ "$keep" = yes ]; then git checkout -q "$2" || exit 92; else git checkout -q -f -B "$2" "$start" || exit 92; fi',
      `git config user.name "${GIT_NAME}" && git config user.email "${GIT_EMAIL}" || exit 93`,
    ].join("\n"),
    "checkout",
    repo.branch,
    repo.workBranch,
    start?.src ?? "",
    start?.dst ?? "",
  ];
};

/** Prints the work tree's HEAD sha (taken before a turn starts). */
export const headCommand = (): string[] => [
  "sh",
  "-c",
  `cd ${WORKDIR} && git rev-parse HEAD`,
];

/** Commits listed per turn (newest first). */
export const MAX_TURN_COMMITS = 20;

/**
 * Newly added files over this size are left out of the turn's commit (the
 * only reason a file is left out).
 */
export const MAX_COMMIT_FILE_BYTES = 5 * 1024 * 1024;

/**
 * After a turn: commits any change (hooks off), leaving out newly added
 * files over 5 MB (printed as `skipped=<n>`), then prints
 * `head=<sha>`, `push=yes|no` (HEAD differs from what the remote work
 * branch, or else the base, points at), `remote=yes|no` (the work branch
 * exists on the remote) and `stat=<git diff --shortstat base...HEAD>`.
 * With the turn's starting HEAD (`$4`) it also prints `turnstat=<diff
 * --shortstat start HEAD>` and one `commit=<sha> <subject>` line per commit
 * the turn added. `$1` = base, `$2` = work branch, `$3` = commit message.
 * No token needed.
 */
export const commitCommand = (
  repo: RunRepo,
  message: string,
  turnStart?: string
): string[] => [
  "sh",
  "-c",
  [
    `cd ${WORKDIR} || exit 90`,
    "git add -A || exit 91",
    "skipped=0",
    'added="$(git rev-parse --git-dir)/handoff-added"',
    'git -c core.quotePath=false diff --cached --name-only --diff-filter=A > "$added" 2>/dev/null',
    "while IFS= read -r f; do",
    `  if [ -f "$f" ] && [ "$(wc -c < "$f" | tr -d ' ')" -gt ${MAX_COMMIT_FILE_BYTES} ] && git rm -q --cached -- "$f" >/dev/null 2>&1; then skipped=$((skipped + 1)); fi`,
    'done < "$added"',
    'rm -f "$added"',
    'echo "skipped=$skipped"',
    'if ! git diff --cached --quiet; then git -c core.hooksPath=/dev/null commit -q --no-verify -m "$3" || exit 92; fi',
    "head=$(git rev-parse HEAD) || exit 93",
    'if pushed=$(git rev-parse -q --verify "refs/remotes/origin/$2"); then echo "remote=yes"; else echo "remote=no"; pushed=$(git rev-parse "refs/remotes/origin/$1"); fi',
    'echo "head=$head"',
    'if [ "$head" = "$pushed" ]; then echo "push=no"; else echo "push=yes"; fi',
    'echo "stat=$(git diff --shortstat "refs/remotes/origin/$1...HEAD" 2>/dev/null)"',
    `if [ -n "$4" ] && git cat-file -e "$4^{commit}" 2>/dev/null; then echo "turnbase=yes"; echo "turnstat=$(git diff --shortstat "$4" HEAD 2>/dev/null)"; git log -n ${MAX_TURN_COMMITS} --format="commit=%H %s" "$4..HEAD" 2>/dev/null; fi`,
    "exit 0",
  ].join("\n"),
  "commit",
  repo.branch,
  repo.workBranch,
  message,
  turnStart ?? "",
];

/**
 * After a read-only role's turn (instead of `commitCommand`): nothing is
 * committed or pushed. Drops uncommitted changes (tracked edits and
 * untracked files; ignored files stay) and, with the turn's starting HEAD
 * (`$1`), commits the turn added. Prints `dirty=yes|no` and
 * `commits=<n>`. No token needed.
 */
export const discardCommand = (turnStart?: string): string[] => [
  "sh",
  "-c",
  [
    `cd ${WORKDIR} || exit 90`,
    'if [ -n "$(git status --porcelain)" ]; then echo "dirty=yes"; else echo "dirty=no"; fi',
    "git reset -q --hard HEAD || exit 91",
    "git clean -q -f -d || exit 92",
    "commits=0",
    'if [ -n "$1" ] && git cat-file -e "$1^{commit}" 2>/dev/null; then commits=$(git rev-list --count "$1..HEAD" 2>/dev/null || echo 0); fi',
    'if [ "$commits" -gt 0 ]; then git reset -q --hard "$1" || exit 93; fi',
    'echo "commits=$commits"',
    "exit 0",
  ].join("\n"),
  "discard",
  turnStart ?? "",
];

/** Parses `discardCommand` output: whether anything was discarded. */
export const parseDiscardOutput = (
  stdout: string
): { commits: number; dirty: boolean } => {
  let dirty = false;
  let commits = 0;
  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "dirty=yes") {
      dirty = true;
    } else if (trimmed.startsWith("commits=")) {
      commits = Number(trimmed.slice("commits=".length)) || 0;
    }
  }
  return { commits, dirty };
};

/**
 * The git token a turn pushes with: the latest one Convex sent (a follow-up's
 * fresh token may have replaced an expired one while the turn ran;
 * installation tokens last an hour), else the token the turn started with.
 */
export const pushGitToken = (
  turnToken: string,
  latestToken: string | undefined
): string => latestToken || turnToken;

/**
 * Runtime-owned ref (plus the work branch) recording the last commit this
 * sandbox pushed to the work branch. Updated only after a successful push;
 * `reconcileCommand` trusts a rewrite only up to it.
 */
export const LAST_PUSHED_REF_PREFIX = "refs/handoff/last-pushed/";

/**
 * Pushes HEAD to the work branch, never forced (needs `gitAuthEnv`; git's
 * stderr says why it failed), then records HEAD as the last pushed commit
 * (`LAST_PUSHED_REF_PREFIX`). `$1` = work branch. Use `pushWithRecovery`.
 */
export const pushCommand = (repo: RunRepo): string[] => [
  "sh",
  "-c",
  [
    `cd ${WORKDIR} || exit 90`,
    'git push -q --no-verify origin "HEAD:refs/heads/$1" || exit 91',
    'git update-ref "refs/remotes/origin/$1" HEAD',
    `git update-ref "${LAST_PUSHED_REF_PREFIX}$1" HEAD`,
    'git branch -q --set-upstream-to="origin/$1" >/dev/null 2>&1',
    "exit 0",
  ].join("\n"),
  "push",
  repo.workBranch,
];

export interface CommitState {
  additions: number;
  deletions: number;
  filesChanged: number;
  head?: string;
  needsPush: boolean;
  remoteExists: boolean;
  /** New files left out of the commit (over 5 MB). */
  skippedFiles: number;
  /** Set when the turn's starting HEAD was known. */
  turn?: {
    additions: number;
    commits: TurnCommit[];
    deletions: number;
    filesChanged: number;
  };
}

const SHA = /^[0-9a-f]{40,64}$/u;
const FILES = /(?<n>\d+) files? changed/u;
const INSERTIONS = /(?<n>\d+) insertions?\(\+\)/u;
const DELETIONS = /(?<n>\d+) deletions?\(-\)/u;

const count = (pattern: RegExp, text: string): number =>
  Number(pattern.exec(text)?.groups?.n ?? 0);

const MAX_COMMIT_SUBJECT = 200;

const parseCommitLine = (value: string): TurnCommit | null => {
  const space = value.indexOf(" ");
  const sha = space < 0 ? value : value.slice(0, space);
  if (!SHA.test(sha)) {
    return null;
  }
  const subject = space < 0 ? "" : value.slice(space + 1).trim();
  return {
    sha,
    subject: clampHead(subject.replace(CONTROL_CHARS, " "), MAX_COMMIT_SUBJECT),
  };
};

/** Parses `commitCommand` output. */
export const parseCommitOutput = (stdout: string): CommitState => {
  const fields = new Map<string, string>();
  const commits: TurnCommit[] = [];
  for (const line of stdout.split("\n")) {
    const at = line.indexOf("=");
    if (at <= 0) {
      continue;
    }
    const key = line.slice(0, at);
    const value = line.slice(at + 1).trim();
    if (key === "commit") {
      const commit = parseCommitLine(value);
      if (commit && commits.length < MAX_TURN_COMMITS) {
        commits.push(commit);
      }
    } else {
      fields.set(key, value);
    }
  }
  const head = fields.get("head") ?? "";
  const stat = fields.get("stat") ?? "";
  const turnStat = fields.get("turnstat") ?? "";
  return {
    ...(SHA.test(head) ? { head } : {}),
    needsPush: fields.get("push") === "yes",
    remoteExists: fields.get("remote") === "yes",
    skippedFiles: Number(fields.get("skipped") ?? 0) || 0,
    filesChanged: count(FILES, stat),
    additions: count(INSERTIONS, stat),
    deletions: count(DELETIONS, stat),
    ...(fields.get("turnbase") === "yes"
      ? {
          turn: {
            commits,
            filesChanged: count(FILES, turnStat),
            additions: count(INSERTIONS, turnStat),
            deletions: count(DELETIONS, turnStat),
          },
        }
      : {}),
  };
};

/** The SHA a `headCommand` printed, if it is one. */
export const parseHead = (stdout: string): string | undefined => {
  const head = stdout.trim();
  return SHA.test(head) ? head : undefined;
};

/**
 * This turn's cost from the CLI's reported total. Claude Code's
 * `total_cost_usd` is cumulative for a resumed conversation (it continues
 * from the total its transcript saved), so a resumed turn costs the
 * difference from the previous turn's total. A total below the previous one
 * means the CLI started counting afresh: it is this turn's own cost.
 */
export const turnCostUsd = (
  reportedUsd: number | undefined,
  previousTotalUsd: number | undefined
): number | undefined => {
  if (reportedUsd === undefined) {
    return;
  }
  if (previousTotalUsd === undefined || reportedUsd < previousTotalUsd) {
    return reportedUsd;
  }
  return reportedUsd - previousTotalUsd;
};

const MAX_SUBJECT = 72;

/** Commit subject from the turn's prompt (first non-empty line). */
export const commitMessage = (prompt: string, turn: number): string => {
  const line =
    prompt
      .split("\n")
      .map((part) => part.trim())
      .find((part) => part.length > 0) ?? "";
  const subject = clampHead(line.replace(CONTROL_CHARS, " "), MAX_SUBJECT);
  return subject
    ? `${subject}\n\nHandoff agent, turn ${turn}.`
    : `Uncommitted changes from turn ${turn}`;
};
