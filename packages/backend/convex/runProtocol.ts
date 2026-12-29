import { v } from "convex/values";
import type { SigninEvent } from "./browserSigninModel";
import { parseSigninEvent, signinEventValidator } from "./browserSigninModel";
import type { PresentedFile } from "./presentedFileModel";
import { parsePresentedFiles, presentedFilesField } from "./presentedFileModel";
import type { SessionTodo } from "./sessionTodoModel";
import { parseSessionTodos } from "./sessionTodoModel";

// The runtime Worker's harness-run callback (POST /harness/callback with
// `kind: "run"`, docs/threads-runtime-design.md "Runtime Worker"). Hand-rolled
// validation like repoPrepProtocol.ts: clamps text instead of rejecting so a
// long tool output never drops a status update. Pure module.

/** Run callbacks carry up to 50 transcript items; other callbacks stay at 16KB. */
export const MAX_RUN_CALLBACK_BYTES = 64 * 1024;
export const MAX_RUN_ITEMS = 50;

const MAX_ID = 128;
const MAX_TEXT = 4000;
const MAX_TOOL = 128;
const MAX_COMMAND = 2000;
const MAX_RESULT_TEXT = 4096;
const MAX_ERROR = 4000;
const MAX_BRANCH = 255;
const MAX_COUNT = 1_000_000_000;
const MAX_COST = 10_000;
/** Tokens one turn may report (a long agentic turn reads millions). */
const MAX_TOKENS = 1_000_000_000;
const COMMIT_SHA = /^[0-9a-f]{7,40}$/u;
const MAX_TURN_COMMITS = 20;
const MAX_PUSH_ERROR_CODE = 64;
const MAX_COMMIT_SUBJECT = 200;
/** A reset time further out than this is ignored (bad clock / bad parse). */
const MAX_RESET_AHEAD_MS = 32 * 24 * 60 * 60_000;
/** A reset epoch below this is in seconds, not ms. */
const EPOCH_MS_FLOOR = 100_000_000_000;

/**
 * `failed` only: why the harness stopped, when the runtime knows.
 * `auth`: the harness login was rejected; `usage_limit`: the plan's usage
 * limit. (`needs_reconnect` is accepted as an alias of `auth`.)
 */
export const RUN_FAILURE_CODES = ["auth", "usage_limit"] as const;

/** Why a run's turn was cut short (`result.cutOff`). */
export const RUN_CUT_OFFS = ["timeout", "interrupted"] as const;
export type RunCutOff = (typeof RUN_CUT_OFFS)[number];

/** What happened to the work branch push at the end of a turn (`result.pushState`). */
export const RUN_PUSH_STATES = ["pushed", "nothing", "failed"] as const;
export type RunPushState = (typeof RUN_PUSH_STATES)[number];
export type RunFailureCode = (typeof RUN_FAILURE_CODES)[number];

export const RUN_EVENTS = [
  "started",
  "items",
  "turn-finished",
  "failed",
  "stopped",
  "suspended",
  "resumed",
  "remote-control-started",
  "remote-control-ended",
] as const;
export type RunEventName = (typeof RUN_EVENTS)[number];

const SUSPEND_REASONS = ["manual", "idle"] as const;
export type SuspendReasonName = (typeof SUSPEND_REASONS)[number];

/** Why Remote Control ended (`remote-control-ended`). */
export const REMOTE_CONTROL_END_REASONS = [
  "exited",
  "stopped",
  "timeout",
  "error",
  "session-ended",
] as const;
export type RemoteControlEndReason =
  (typeof REMOTE_CONTROL_END_REASONS)[number];

const MAX_URL = 2048;

export const runItemValidator = v.union(
  v.object({ type: v.literal("thought"), text: v.string() }),
  v.object({
    type: v.literal("tool-call"),
    tool: v.string(),
    command: v.string(),
  }),
  v.object({
    type: v.literal("tool-result"),
    output: v.string(),
    exitCode: v.optional(v.number()),
  }),
  v.object({ type: v.literal("message"), text: v.string() })
);

export type RunItem =
  | { text: string; type: "thought" }
  | { command: string; tool: string; type: "tool-call" }
  | { exitCode?: number; output: string; type: "tool-result" }
  | { text: string; type: "message" };

export const turnCommitValidator = v.object({
  sha: v.string(),
  subject: v.string(),
});

export interface TurnCommit {
  sha: string;
  subject: string;
}

export const runResultValidator = v.object({
  text: v.string(),
  pushed: v.boolean(),
  branch: v.optional(v.string()),
  commitSha: v.optional(v.string()),
  filesChanged: v.optional(v.number()),
  additions: v.optional(v.number()),
  deletions: v.optional(v.number()),
  costUsd: v.optional(v.number()),
  /** Tokens the turn used, where the CLI reports them. */
  inputTokens: v.optional(v.number()),
  outputTokens: v.optional(v.number()),
  newCommits: v.optional(v.array(turnCommitValidator)),
  turnFilesChanged: v.optional(v.number()),
  turnAdditions: v.optional(v.number()),
  turnDeletions: v.optional(v.number()),
  /** The turn was cut short (time limit or interruption). */
  cutOff: v.optional(v.union(v.literal("timeout"), v.literal("interrupted"))),
  /** Outcome of the end-of-turn push. */
  pushState: v.optional(
    v.union(v.literal("pushed"), v.literal("nothing"), v.literal("failed"))
  ),
  /** `pushState: "failed"` only: a short machine-readable reason. */
  pushErrorCode: v.optional(v.string()),
  /** Files left out of the commit (too large, ignored, ...). */
  skippedFiles: v.optional(v.number()),
  /** The work branch was rewritten (force-pushed) by this turn. */
  historyRewritten: v.optional(v.boolean()),
  /** A read-only role's turn left changes; the runtime discarded them. */
  discardedChanges: v.optional(v.boolean()),
  /** Files the final text presents, statted on the computer (desktop). */
  attachments: presentedFilesField,
});

export interface RunResult {
  /** Cumulative diff vs the base branch. */
  additions?: number;
  /** Files the final text presents, statted on the computer (desktop). */
  attachments?: PresentedFile[];
  branch?: string;
  /** Work branch HEAD (newer runtimes: only when the turn added commits). */
  commitSha?: string;
  /** Cost of this turn (added to the session, agent and thread). */
  costUsd?: number;
  /** The turn was cut short (time limit or interruption). */
  cutOff?: RunCutOff;
  deletions?: number;
  /** A read-only role's turn left changes; the runtime discarded them. */
  discardedChanges?: boolean;
  filesChanged?: number;
  /** The work branch was rewritten (force-pushed) by this turn. */
  historyRewritten?: boolean;
  /** Input tokens of this turn (incl. cached), where the CLI reports them. */
  inputTokens?: number;
  /** Commits this turn added, newest first; absent from older runtimes. */
  newCommits?: TurnCommit[];
  /** Output tokens of this turn, where the CLI reports them. */
  outputTokens?: number;
  /** `pushState: "failed"` only: a short machine-readable reason. */
  pushErrorCode?: string;
  pushed: boolean;
  /** Outcome of the end-of-turn push. */
  pushState?: RunPushState;
  /** Files left out of the commit (too large, ignored, ...). */
  skippedFiles?: number;
  text: string;
  /** This turn's own diff (with `newCommits`). */
  turnAdditions?: number;
  turnDeletions?: number;
  turnFilesChanged?: number;
}

export const runEventArgs = {
  organizationId: v.string(),
  userId: v.string(),
  sessionId: v.string(),
  event: v.union(
    v.literal("started"),
    v.literal("items"),
    v.literal("turn-finished"),
    v.literal("failed"),
    v.literal("stopped"),
    v.literal("suspended"),
    v.literal("resumed"),
    v.literal("remote-control-started"),
    v.literal("remote-control-ended")
  ),
  /** `suspended` only: manual (asked for) or idle (30 min watchdog). */
  reason: v.optional(v.union(v.literal("manual"), v.literal("idle"))),
  /** `suspended` only: when its workspace snapshot was written; absent = none. */
  snapshotSavedAt: v.optional(v.number()),
  /** `remote-control-started` only: the claude.ai session URL. */
  url: v.optional(v.string()),
  /** `remote-control-ended` only: the rotated login couldn't be read back. */
  credentialsLost: v.optional(v.boolean()),
  /** `remote-control-ended` only: why. */
  remoteControlReason: v.optional(
    v.union(
      v.literal("exited"),
      v.literal("stopped"),
      v.literal("timeout"),
      v.literal("error"),
      v.literal("session-ended")
    )
  ),
  cliSessionId: v.optional(v.string()),
  items: v.optional(v.array(runItemValidator)),
  result: v.optional(runResultValidator),
  error: v.optional(v.string()),
  /** `failed` only: structured reason (RUN_FAILURE_CODES). */
  errorCode: v.optional(v.union(v.literal("auth"), v.literal("usage_limit"))),
  /** `failed` + `usage_limit` only: when the limit resets (ms epoch). */
  resetsAt: v.optional(v.number()),
  /** Per-run callback sequence number (orders and dedupes events). */
  seq: v.optional(v.number()),
  /** Turn number within the run the event belongs to. */
  turn: v.optional(v.number()),
  /** `items` only: a browser sign-in request (browserSigninModel.ts). */
  signin: v.optional(signinEventValidator),
};

export interface RunEvent {
  cliSessionId?: string;
  credentialsLost?: boolean;
  error?: string;
  errorCode?: RunFailureCode;
  event: RunEventName;
  items?: RunItem[];
  organizationId: string;
  reason?: SuspendReasonName;
  remoteControlReason?: RemoteControlEndReason;
  resetsAt?: number;
  result?: RunResult;
  /** Per-run callback sequence number (orders and dedupes events). */
  seq?: number;
  sessionId: string;
  /** `items` only: where a browser sign-in request is (its card). */
  signin?: SigninEvent;
  snapshotSavedAt?: number;
  /**
   * `items` only: the agent's whole to-do list, when it changed. Applied on
   * its own (sessionTodoWrites.apply), never with the rest of the event.
   */
  todos?: SessionTodo[];
  /** Turn number within the run the event belongs to. */
  turn?: number;
  url?: string;
  userId: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const id = (value: unknown) =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_ID
    ? value
    : undefined;

const clip = (value: unknown, max: number) =>
  typeof value === "string" ? value.slice(0, max) : undefined;

const count = (value: unknown, max: number) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= max
    ? value
    : undefined;

const oneOf = <T extends string>(values: readonly T[], value: unknown) =>
  values.find((candidate) => candidate === value);

export const isRunCallback = (value: unknown) =>
  isRecord(value) && value.kind === "run";

/**
 * `kind: "run-todos"`: an agent's to-do list sent ahead of the run callback
 * that carries it, while that callback waits behind slower ones in the
 * runtime's outbox (packages/runtime/src/session.ts). Only the list, with
 * that callback's `seq`: it never stands in for the callback itself.
 */
export interface RunTodosEvent {
  organizationId: string;
  /** The `seq` of the run callback carrying the same list. */
  seq: number;
  sessionId: string;
  todos: SessionTodo[];
  turn?: number;
}

export const isRunTodosCallback = (value: unknown) =>
  isRecord(value) && value.kind === "run-todos";

const parseItem = (raw: unknown): RunItem | null => {
  if (!isRecord(raw)) {
    return null;
  }
  switch (raw.type) {
    case "thought": {
      const text = clip(raw.text, MAX_TEXT);
      return text ? { type: "thought", text } : null;
    }
    case "tool-call": {
      const tool = clip(raw.tool, MAX_TOOL);
      return tool
        ? {
            type: "tool-call",
            tool,
            command: clip(raw.command, MAX_COMMAND) ?? "",
          }
        : null;
    }
    case "tool-result": {
      const exitCode =
        typeof raw.exitCode === "number" && Number.isInteger(raw.exitCode)
          ? raw.exitCode
          : undefined;
      return {
        type: "tool-result",
        output: clip(raw.output, MAX_TEXT) ?? "",
        ...(exitCode === undefined ? {} : { exitCode }),
      };
    }
    case "message": {
      const text = clip(raw.text, MAX_TEXT);
      return text ? { type: "message", text } : null;
    }
    default:
      return null;
  }
};

const parseCommits = (raw: unknown): TurnCommit[] | undefined => {
  if (!Array.isArray(raw)) {
    return;
  }
  const commits: TurnCommit[] = [];
  for (const entry of raw.slice(0, MAX_TURN_COMMITS)) {
    if (
      isRecord(entry) &&
      typeof entry.sha === "string" &&
      COMMIT_SHA.test(entry.sha)
    ) {
      commits.push({
        sha: entry.sha,
        subject: clip(entry.subject, MAX_COMMIT_SUBJECT)?.trim() ?? "",
      });
    }
  }
  return commits;
};

const parseResult = (raw: unknown): RunResult | undefined => {
  if (!isRecord(raw)) {
    return;
  }
  const branch = clip(raw.branch, MAX_BRANCH)?.trim();
  const commitSha =
    typeof raw.commitSha === "string" && COMMIT_SHA.test(raw.commitSha)
      ? raw.commitSha
      : undefined;
  const result: RunResult = {
    text: clip(raw.text, MAX_RESULT_TEXT) ?? "",
    pushed: raw.pushed === true,
  };
  const fields = {
    branch: branch || undefined,
    commitSha,
    filesChanged: count(raw.filesChanged, MAX_COUNT),
    additions: count(raw.additions, MAX_COUNT),
    deletions: count(raw.deletions, MAX_COUNT),
    costUsd: count(raw.costUsd, MAX_COST),
    inputTokens: count(raw.inputTokens, MAX_TOKENS),
    outputTokens: count(raw.outputTokens, MAX_TOKENS),
    newCommits: parseCommits(raw.newCommits),
    turnFilesChanged: count(raw.turnFilesChanged, MAX_COUNT),
    turnAdditions: count(raw.turnAdditions, MAX_COUNT),
    turnDeletions: count(raw.turnDeletions, MAX_COUNT),
    cutOff: oneOf(RUN_CUT_OFFS, raw.cutOff),
    pushState: oneOf(RUN_PUSH_STATES, raw.pushState),
    pushErrorCode: clip(raw.pushErrorCode, MAX_PUSH_ERROR_CODE) || undefined,
    skippedFiles: count(raw.skippedFiles, MAX_COUNT),
    historyRewritten:
      typeof raw.historyRewritten === "boolean"
        ? raw.historyRewritten
        : undefined,
    discardedChanges: raw.discardedChanges === true ? true : undefined,
    attachments: parsePresentedFiles(raw.attachments),
  };
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) {
      Object.assign(result, { [key]: value });
    }
  }
  return result;
};

/** A Remote Control session URL: https://claude.ai/code/... only. */
export const isRemoteControlUrl = (value: unknown): value is string => {
  if (typeof value !== "string" || value.length > MAX_URL) {
    return false;
  }
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.hostname === "claude.ai" &&
      url.pathname.startsWith("/code/") &&
      url.pathname.length > "/code/".length
    );
  } catch {
    return false;
  }
};

/** A plausible reset time in ms (seconds are converted), or undefined. */
export const parseResetsAt = (
  value: unknown,
  now: number
): number | undefined => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return;
  }
  const ms = value < EPOCH_MS_FLOOR ? value * 1000 : value;
  return ms > now - MAX_RESET_AHEAD_MS && ms < now + MAX_RESET_AHEAD_MS
    ? Math.round(ms)
    : undefined;
};

/** `failed` only: `errorCode` (+ `resetsAt` for a usage limit), when valid. */
const parseFailureCode = (
  event: RunEventName,
  value: Record<string, unknown>
): Pick<RunEvent, "errorCode" | "resetsAt"> => {
  if (event !== "failed") {
    return {};
  }
  const raw = value.errorCode === "needs_reconnect" ? "auth" : value.errorCode;
  const errorCode = oneOf(RUN_FAILURE_CODES, raw);
  if (!errorCode) {
    return {};
  }
  if (errorCode !== "usage_limit") {
    return { errorCode };
  }
  const resetsAt = parseResetsAt(
    value.resetsAt ?? value.limitResetsAt,
    Date.now()
  );
  return resetsAt === undefined ? { errorCode } : { errorCode, resetsAt };
};

/** `seq` and `turn`, each only when valid. */
const parseSequence = (
  value: Record<string, unknown>
): Pick<RunEvent, "seq" | "turn"> => {
  const seq = count(value.seq, MAX_COUNT);
  const turn = count(value.turn, MAX_COUNT);
  return {
    ...(seq === undefined ? {} : { seq }),
    ...(turn === undefined ? {} : { turn }),
  };
};

const parseTodosField = (
  event: RunEventName,
  value: Record<string, unknown>
): Pick<RunEvent, "todos"> => {
  const todos = event === "items" ? parseSessionTodos(value.todos) : undefined;
  return todos ? { todos } : {};
};

/** Validates a `kind: "run-todos"` body; null if malformed or unnumbered. */
export const parseRunTodos = (value: unknown): RunTodosEvent | null => {
  if (!isRecord(value)) {
    return null;
  }
  const organizationId = id(value.organizationId);
  const sessionId = id(value.sessionId);
  const { seq, turn } = parseSequence(value);
  const todos = parseSessionTodos(value.todos);
  if (!(organizationId && sessionId && seq !== undefined && todos)) {
    return null;
  }
  return {
    organizationId,
    sessionId,
    seq,
    todos,
    ...(turn === undefined ? {} : { turn }),
  };
};

const parseSigninField = (
  event: RunEventName,
  value: Record<string, unknown>
): Pick<RunEvent, "signin"> => {
  const signin = event === "items" ? parseSigninEvent(value.signin) : undefined;
  return signin ? { signin } : {};
};

/** Validates a run callback body; null if malformed. */
export const parseRunEvent = (value: unknown): RunEvent | null => {
  if (!isRecord(value)) {
    return null;
  }
  const organizationId = id(value.organizationId);
  const userId = id(value.userId);
  const sessionId = id(value.sessionId);
  const event = oneOf(RUN_EVENTS, value.event);
  if (!(organizationId && userId && sessionId && event)) {
    return null;
  }
  const parsed: RunEvent = { organizationId, userId, sessionId, event };
  const cliSessionId = id(value.cliSessionId);
  if (cliSessionId) {
    parsed.cliSessionId = cliSessionId;
  }
  if (Array.isArray(value.items)) {
    const items = value.items
      .slice(0, MAX_RUN_ITEMS)
      .map(parseItem)
      .filter((item): item is RunItem => item !== null);
    if (items.length > 0) {
      parsed.items = items;
    }
  }
  const result = parseResult(value.result);
  if (result) {
    parsed.result = result;
  }
  const error = clip(value.error, MAX_ERROR);
  if (error) {
    parsed.error = error;
  }
  const reason = event === "suspended" && oneOf(SUSPEND_REASONS, value.reason);
  if (reason) {
    parsed.reason = reason;
  }
  const { snapshotSavedAt } = value;
  const savedAtValid =
    event === "suspended" &&
    typeof snapshotSavedAt === "number" &&
    Number.isFinite(snapshotSavedAt) &&
    snapshotSavedAt > 0;
  if (savedAtValid) {
    parsed.snapshotSavedAt = snapshotSavedAt;
  }
  if (event === "remote-control-started") {
    if (!isRemoteControlUrl(value.url)) {
      return null; // Started without a usable URL: nothing to show.
    }
    parsed.url = value.url;
  }
  const rcReason =
    event === "remote-control-ended" &&
    oneOf(REMOTE_CONTROL_END_REASONS, value.remoteControlReason);
  if (rcReason) {
    parsed.remoteControlReason = rcReason;
  }
  if (event === "remote-control-ended" && value.credentialsLost === true) {
    parsed.credentialsLost = true;
  }
  Object.assign(parsed, parseFailureCode(event, value));
  Object.assign(parsed, parseSequence(value));
  Object.assign(parsed, parseTodosField(event, value));
  Object.assign(parsed, parseSigninField(event, value));
  return parsed;
};
