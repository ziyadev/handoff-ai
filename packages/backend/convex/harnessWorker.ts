import { env } from "./_generated/server";
import type { FileUndo } from "./activityModel";
import type { ContainerSize } from "./containerSizes";
import type {
  Account,
  AttemptError,
  ConnectionTestResult,
  HarnessId,
  LiveHarnessId,
  LoginMode,
  TokenConnectResult,
  WorkerAttempt,
} from "./harnessProtocol";
import {
  parseAttempt,
  parseConnectionTest,
  parseTokenConnect,
  parseWorkerError,
} from "./harnessProtocol";
import type { PresentedFile } from "./presentedFileModel";
import { parsePresentedFiles } from "./presentedFileModel";
import type { WorkerPermissionMode } from "./threadModel";
import type { WorkerMcpServer } from "./workerMcp";

// HTTP client for the harness runtime Worker (packages/runtime), see
// docs/harness-auth-plan.md "Interfaces" (Worker HTTP API). Use only from actions.
// Every body carries the caller's `{ userId, organizationId }`, which callers
// derive server-side (never from client arguments).

/** Container start + CLI launch can take a while on a cold start. */
const REQUEST_TIMEOUT_MS = 60_000;
/**
 * `/connection/test`: container start + a real prompt (the Worker gives the
 * CLI 90s) + Codex write-back, possibly queued behind another Codex test.
 */
const TEST_TIMEOUT_MS = 180_000;
const TRAILING_SLASHES = /\/+$/u;

export interface WorkerIdentity {
  organizationId: string;
  userId: string;
}

/** A failed Worker call, with a code from the contract (or ours). */
export class WorkerError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(
    message: string,
    options: { code: string; status?: number; cause?: unknown }
  ) {
    super(message, { cause: options.cause });
    this.name = "WorkerError";
    this.code = options.code;
    this.status = options.status ?? 0;
  }
}

export const workerConfigured = (): boolean =>
  Boolean(env.HARNESS_WORKER_URL && env.SERVICE_SECRET);

/** `{ code, message }` for any thrown value (Worker errors keep theirs). */
export const attemptErrorOf = (error: unknown): AttemptError =>
  error instanceof WorkerError
    ? { code: error.code, message: error.message }
    : {
        code: "internal",
        message: "Something went wrong talking to the harness runtime.",
      };

const callWorker = async (
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>,
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<unknown> => {
  const base = env.HARNESS_WORKER_URL;
  const secret = env.SERVICE_SECRET;
  if (!(base && secret)) {
    throw new WorkerError(
      "Harness sign-in isn't configured on this deployment yet.",
      { code: "not_configured" }
    );
  }
  let response: Response;
  try {
    response = await fetch(`${base.replace(TRAILING_SLASHES, "")}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${secret}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new WorkerError(
      "Couldn't reach the harness runtime. Try again in a moment.",
      { code: "unreachable", cause: error }
    );
  }
  let json: unknown = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  if (!response.ok) {
    const error = parseWorkerError(json);
    throw new WorkerError(
      error?.message ?? `The harness runtime failed (HTTP ${response.status}).`,
      { code: error?.code ?? "internal", status: response.status }
    );
  }
  return json;
};

const expectAttempt = (value: unknown, attemptId: string): WorkerAttempt => {
  const attempt = parseAttempt(value);
  if (attempt?.attemptId !== attemptId) {
    throw new WorkerError("The harness runtime sent an unexpected response.", {
      code: "internal",
    });
  }
  return attempt;
};

const attemptPath = (attemptId: string, action?: "code" | "cancel") =>
  `/login/${encodeURIComponent(attemptId)}${action ? `/${action}` : ""}`;

export const startLoginRequest = async (
  identity: WorkerIdentity,
  harnessId: HarnessId,
  attemptId: string,
  mode?: LoginMode
): Promise<WorkerAttempt> =>
  expectAttempt(
    await callWorker("POST", "/login/start", {
      userId: identity.userId,
      organizationId: identity.organizationId,
      harnessId,
      attemptId,
      ...(mode ? { mode } : {}),
    }),
    attemptId
  );

export const submitCodeRequest = async (
  identity: WorkerIdentity,
  attemptId: string,
  code: string
): Promise<WorkerAttempt> =>
  expectAttempt(
    await callWorker("POST", attemptPath(attemptId, "code"), {
      userId: identity.userId,
      organizationId: identity.organizationId,
      code,
    }),
    attemptId
  );

export const cancelLoginRequest = async (
  identity: WorkerIdentity,
  attemptId: string
): Promise<WorkerAttempt> =>
  expectAttempt(
    await callWorker("POST", attemptPath(attemptId, "cancel"), {
      userId: identity.userId,
      organizationId: identity.organizationId,
    }),
    attemptId
  );

export interface ConnectionStatus {
  account?: Account;
  connected: boolean;
  /**
   * `host`, not connected: the sign-in stopped working (expired, or a run
   * was refused), so the person must sign in again. Absent = never signed
   * in, or signed out on purpose.
   */
  expired?: boolean;
  /** Claude only: which kind of login the runtime holds. */
  kind?: "full" | "legacy";
  /** Claude only: the runtime found the login dead. */
  needsReconnect?: boolean;
  /** `host`: the login on the user's computer (desktop app). */
  source?: "host";
}

const MAX_ACCOUNT_FIELD_LENGTH = 320;

const accountField = (value: unknown): string | undefined =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_ACCOUNT_FIELD_LENGTH
    ? value
    : undefined;

/** The account fields of a Worker answer (unknown / oversized ones dropped). */
const accountOf = (value: object): Account => {
  const { email, label, plan } = value as {
    email?: unknown;
    label?: unknown;
    plan?: unknown;
  };
  return {
    email: accountField(email),
    label: accountField(label),
    plan: accountField(plan),
  };
};

/** Whether the CLI is logged in, per the Worker (no prompt is sent). */
export const connectionStatusRequest = async (
  identity: WorkerIdentity,
  harnessId: HarnessId
): Promise<ConnectionStatus> => {
  const json = await callWorker("POST", "/connection/status", {
    userId: identity.userId,
    organizationId: identity.organizationId,
    harnessId,
  });
  if (
    typeof json !== "object" ||
    json === null ||
    typeof (json as { connected?: unknown }).connected !== "boolean"
  ) {
    throw new WorkerError("The harness runtime sent an unexpected response.", {
      code: "internal",
    });
  }
  const { connected, account, expired, kind, needsReconnect, source } =
    json as {
      account?: unknown;
      connected: boolean;
      expired?: unknown;
      kind?: unknown;
      needsReconnect?: unknown;
      source?: unknown;
    };
  const claudeKind: "full" | "legacy" | undefined =
    kind === "full" || kind === "legacy" ? kind : undefined;
  const claude = {
    ...(claudeKind ? { kind: claudeKind } : {}),
    ...(needsReconnect === true ? { needsReconnect: true } : {}),
    ...(source === "host" ? { source: "host" as const } : {}),
    ...(expired === true && !connected ? { expired: true } : {}),
  };
  if (typeof account !== "object" || account === null) {
    return { connected, ...claude };
  }
  return { connected, ...claude, account: accountOf(account) };
};

/**
 * Hands a pasted token to the Worker, which validates it with a real prompt
 * and stores it (encrypted) only if that works. The token is never logged,
 * stored or returned by Convex; the response carries only the verdict.
 */
export const connectTokenRequest = async (
  identity: WorkerIdentity,
  harnessId: LiveHarnessId,
  token: string
): Promise<TokenConnectResult> => {
  const json = await callWorker(
    "POST",
    "/connection/token",
    {
      userId: identity.userId,
      organizationId: identity.organizationId,
      harnessId,
      token,
    },
    TEST_TIMEOUT_MS
  );
  const result = parseTokenConnect(json);
  if (!result) {
    throw new WorkerError("The harness runtime sent an unexpected response.", {
      code: "internal",
    });
  }
  return result;
};

/** Sends a tiny real prompt through the user's own login (Worker-side). */
export const connectionTestRequest = async (
  identity: WorkerIdentity,
  harnessId: HarnessId
): Promise<ConnectionTestResult> => {
  const json = await callWorker(
    "POST",
    "/connection/test",
    {
      userId: identity.userId,
      organizationId: identity.organizationId,
      harnessId,
    },
    TEST_TIMEOUT_MS
  );
  const result = parseConnectionTest(json);
  if (!result) {
    throw new WorkerError("The harness runtime sent an unexpected response.", {
      code: "internal",
    });
  }
  return result;
};

export const disconnectRequest = async (
  identity: WorkerIdentity,
  harnessId: HarnessId
): Promise<void> => {
  await callWorker("POST", "/connection/disconnect", {
    userId: identity.userId,
    organizationId: identity.organizationId,
    harnessId,
  });
};

export interface AdoptResult {
  account?: Account;
  /**
   * True: moved now. False: a repeat call (the member has nothing left and
   * the workspace already holds a credential; `account` / `kind` describe
   * it). Nothing at either end is a 404 `not_found` error instead.
   */
  adopted: boolean;
  /** Claude only: which kind of login the workspace holds (`token` dropped). */
  kind?: "full" | "legacy";
  /** The member whose credential the workspace now holds (newer runtimes). */
  sourceUserId?: string;
}

/**
 * Moves a member's stored credential for `harnessId` into the workspace
 * identity (POST /connection/adopt): re-sealed there, OVERWRITING what the
 * workspace held, and deleted at the source. Errors: 404 `not_found`, 409
 * `invalid_token` / `busy`. Only the migration (harnessMigration.ts) calls it.
 */
export const adoptRequest = async (
  identity: WorkerIdentity,
  input: { fromUserId: string; harnessId: HarnessId }
): Promise<AdoptResult> => {
  const json = await callWorker("POST", "/connection/adopt", {
    organizationId: identity.organizationId,
    userId: identity.userId,
    fromUserId: input.fromUserId,
    harnessId: input.harnessId,
  });
  if (
    typeof json !== "object" ||
    json === null ||
    typeof (json as { adopted?: unknown }).adopted !== "boolean"
  ) {
    throw new WorkerError("The harness runtime sent an unexpected response.", {
      code: "internal",
    });
  }
  const { adopted, account, kind, sourceUserId } = json as {
    account?: unknown;
    adopted: boolean;
    kind?: unknown;
    sourceUserId?: unknown;
  };
  const claudeKind: "full" | "legacy" | undefined =
    kind === "full" || kind === "legacy" ? kind : undefined;
  return {
    adopted,
    ...(accountField(sourceUserId)
      ? { sourceUserId: String(sourceUserId) }
      : {}),
    ...(claudeKind ? { kind: claudeKind } : {}),
    ...(typeof account === "object" && account !== null
      ? { account: accountOf(account) }
      : {}),
  };
};

// ---- Repository sandbox prep (RepoPrep Durable Object) ----------------------------

export type PrepInstance = "basic" | "standard-1" | "standard-2";

export interface RepoPrepStart {
  env: Record<string, string>;
  installCommand: string | null;
  instance: PrepInstance;
  prepId: string;
  repo: { branch: string; cloneUrl: string; fullName: string };
  repositoryId: string;
  token: string;
}

/** Starts a prep run; the Worker answers at once and reports progress via the callback. */
export const startRepoPrep = async (
  identity: WorkerIdentity,
  prep: RepoPrepStart
): Promise<void> => {
  await callWorker("POST", "/repo-prep/start", {
    ...identity,
    ...prep,
  });
};

/** Stops the repository's in-flight prep, if any. */
export const cancelRepoPrep = async (
  identity: WorkerIdentity,
  repositoryId: string
): Promise<boolean> => {
  const json = await callWorker("POST", "/repo-prep/cancel", {
    ...identity,
    repositoryId,
  });
  return (
    typeof json === "object" &&
    json !== null &&
    "cancelled" in json &&
    json.cancelled === true
  );
};

/** Cancels any run and deletes every R2 snapshot of the repository. */
export const deleteRepoPrep = async (
  identity: WorkerIdentity,
  repositoryId: string
): Promise<void> => {
  await callWorker("POST", "/repo-prep/delete", { ...identity, repositoryId });
};

// ---- Harness runs (TaskRunner Durable Object) -------------------------------------
// docs/threads-runtime-design.md "Runtime Worker: run sessions". Progress and
// transcript items come back through POST /harness/callback (`kind: "run"`).

export interface RunStart {
  /** The role may use the web browser (desktop runtime, docs/browser.md). */
  browser?: boolean;
  /** Its tab group's title in the person's own browser (browserGroupTitle). */
  browserGroup?: string;
  /** A person let the role use apps on the computer (docs/desktop.md). */
  desktop?: boolean;
  env: Record<string, string>;
  /** Installation token scoped to the repository (never stored). */
  gitToken: string;
  harnessId: LiveHarnessId;
  /** Container size of the session (the role's, at least the repo's). */
  instance: ContainerSize;
  /** Workspace MCP servers with fresh bearer tokens (workerMcp.ts). */
  mcpServers?: WorkerMcpServer[];
  model?: string;
  /** The worker CLI's permission mode (threadPermissions.workerPermissionMode). */
  permissionMode: WorkerPermissionMode;
  prompt: string;
  /** The role is read-only: the runtime never commits or pushes its turns. */
  readOnly?: boolean;
  /**
   * The repository to clone, or `{ scratch: true }`: no repository (a
   * research task), the agent works in an empty scratch directory.
   */
  repo:
    | {
        branch: string;
        cloneUrl: string;
        /** A local folder without git: the agent works in the folder itself. */
        direct?: true;
        /** Extra refs the runtime fetches before the turn. */
        fetchRefs?: string[];
        fullName: string;
        /** Ref a new work branch starts from; absent = `branch`. */
        startRef?: string;
        workBranch: string;
      }
    | { scratch: true };
  sessionId: string;
  /** The role's skills (skills.ts), written into the agent's home. */
  skills?: { files: { content: string; path: string }[]; name: string }[];
  snapshotKey?: string;
  /** Files the agent presents from its sandbox are kept for this thread. */
  threadId: string;
}

/** Starts a session's container and first turn; returns the runner's name. */
export const startRunRequest = async (
  identity: WorkerIdentity,
  run: RunStart
): Promise<{ runnerName: string }> => {
  const json = await callWorker("POST", "/run/start", {
    ...identity,
    ...run,
  });
  const runnerName =
    typeof json === "object" &&
    json !== null &&
    "runnerName" in json &&
    typeof json.runnerName === "string" &&
    json.runnerName.length > 0
      ? json.runnerName
      : null;
  if (!runnerName) {
    throw new WorkerError("The harness runtime sent an unexpected response.", {
      code: "internal",
    });
  }
  return { runnerName };
};

/**
 * Fails closed unless the runtime says it runs workers in plan mode
 * (POST /run/capabilities). An older runtime ignores `permissionMode` and
 * would run the turn unattended, so a Plan only turn must not reach it.
 */
export const requirePlanModeSupport = async (
  identity: WorkerIdentity
): Promise<void> => {
  let json: unknown = null;
  try {
    json = await callWorker("POST", "/run/capabilities", { ...identity });
  } catch {
    // Unknown route (older runtime) or unreachable: treat as unsupported.
  }
  const modes =
    typeof json === "object" && json !== null && "permissionModes" in json
      ? json.permissionModes
      : null;
  if (!(Array.isArray(modes) && modes.includes("plan"))) {
    throw new WorkerError(
      "The harness runtime can't run workers in Plan only mode yet (update it first), so this Plan only turn didn't start.",
      { code: "internal" }
    );
  }
};

/** Sends a follow-up turn to a running session. */
export const messageRunRequest = async (
  identity: WorkerIdentity,
  run: {
    /** The role may use the web browser (replaces the stored flag). */
    browser?: boolean;
    /** The role may use apps on the computer (replaces the stored flag). */
    desktop?: boolean;
    /** Extra refs the runtime fetches before the turn. */
    fetchRefs?: string[];
    /** Fresh installation token (they expire); absent = keep the session's. */
    gitToken?: string;
    /** Session history, for a conversation that has to start over. */
    historySeed?: string;
    /** Fresh MCP servers (tokens expire); absent = keep the session's. */
    mcpServers?: WorkerMcpServer[];
    /** Caller's id for this message (dedupes a retried delivery). */
    messageId?: string;
    /** The thread's current mode for this turn (and the ones after it). */
    permissionMode: WorkerPermissionMode;
    /** The role is read-only (replaces the stored flag). */
    readOnly?: boolean;
    runnerName: string;
    sessionId: string;
    text: string;
  }
): Promise<void> => {
  await callWorker("POST", "/run/message", { ...identity, ...run });
};

/** Stops a session (the Worker reports `stopped` through the callback). */
export const stopRunRequest = async (
  identity: WorkerIdentity,
  run: { runnerName: string; sessionId: string }
): Promise<void> => {
  await callWorker("POST", "/run/stop", { ...identity, ...run });
};

/** Suspends a session: workspace + CLI transcript to R2, container freed. */
export const suspendRunRequest = async (
  identity: WorkerIdentity,
  run: { runnerName: string; sessionId: string }
): Promise<void> => {
  await callWorker("POST", "/run/suspend", { ...identity, ...run });
};

/**
 * Starts "Continue in Claude" (Remote Control) in a session's container
 * under `driverUserId`'s claude.ai login. Answers at once; the URL comes
 * back as a `remote-control-started` run callback.
 */
export const startRemoteControlRequest = async (
  identity: WorkerIdentity,
  run: {
    driverUserId: string;
    /** Fresh installation token for the push after Remote Control. */
    gitToken?: string;
    /** Session history, for a conversation that has to start over. */
    historySeed?: string;
    name: string;
    runnerName: string;
    sessionId: string;
  }
): Promise<void> => {
  await callWorker("POST", "/run/remote-control/start", {
    ...identity,
    ...run,
  });
};

/**
 * Ends Remote Control (`/exit`, then kill); `remote-control-ended` follows.
 * `stopping: false` = the runtime has none running for the session.
 */
export const stopRemoteControlRequest = async (
  identity: WorkerIdentity,
  run: { gitToken?: string; runnerName: string; sessionId: string }
): Promise<{ stopping: boolean }> => {
  const json = await callWorker("POST", "/run/remote-control/stop", {
    ...identity,
    ...run,
  });
  const stopping =
    typeof json === "object" &&
    json !== null &&
    "stopping" in json &&
    json.stopping === true;
  return { stopping };
};

/** A Worker answer that settles it (a 4xx refusal), vs. not knowing. */
export const isDefiniteRefusal = (error: unknown): boolean =>
  error instanceof WorkerError &&
  error.status >= 400 &&
  error.status < 500 &&
  error.status !== 408 &&
  error.status !== 429;

/** Brings a suspended session's container back (`resumed` callback). */
export const resumeRunRequest = async (
  identity: WorkerIdentity,
  run: {
    gitToken?: string;
    historySeed?: string;
    runnerName: string;
    sessionId: string;
  }
): Promise<void> => {
  await callWorker("POST", "/run/resume", { ...identity, ...run });
};

// ---- Run status (POST /run/status, read by the session watchdog) ---------------------

const STATUS_TIMEOUT_MS = 15_000;
const HTTP_NOT_FOUND = 404;
const RUN_STATUSES = [
  "idle",
  "running",
  "stopped",
  "suspending",
  "suspended",
] as const;
export type RuntimeRunStatus = (typeof RUN_STATUSES)[number];

export interface RuntimeRunState {
  active: boolean;
  inFlight: boolean;
  kind: "status";
  lastActivityAt: number;
  /** A run callback body (with `seq`), validated by `parseRunEvent` later. */
  lastTerminal?: Record<string, unknown>;
  outbox: { lastSeq: number; oldestAt?: number; pending: number };
  queueLength: number;
  status: RuntimeRunStatus;
  turns: number;
}

export type RunStatusResult =
  | RuntimeRunState
  | { kind: "missing" }
  | { kind: "unsupported" }
  | { error: string; kind: "unreachable" };

const isRecordValue = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const finiteNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const parseOutbox = (value: unknown): RuntimeRunState["outbox"] | null => {
  if (!isRecordValue(value)) {
    return null;
  }
  const pending = finiteNumber(value.pending);
  const lastSeq = finiteNumber(value.lastSeq);
  if (pending === null || lastSeq === null) {
    return null;
  }
  const oldestAt = finiteNumber(value.oldestAt);
  return { pending, lastSeq, ...(oldestAt === null ? {} : { oldestAt }) };
};

/** Validates a `/run/status` body that says `exists: true`. */
const parseRunState = (
  json: Record<string, unknown>
): RuntimeRunState | null => {
  const status = RUN_STATUSES.find((name) => name === json.status);
  const outbox = parseOutbox(json.outbox);
  const turns = finiteNumber(json.turns);
  const queueLength = finiteNumber(json.queueLength);
  const lastActivityAt = finiteNumber(json.lastActivityAt);
  const { inFlight, active } = json;
  if (
    !(status && outbox) ||
    turns === null ||
    queueLength === null ||
    lastActivityAt === null ||
    typeof inFlight !== "boolean" ||
    typeof active !== "boolean"
  ) {
    return null;
  }
  const state: RuntimeRunState = {
    kind: "status",
    status,
    turns,
    queueLength,
    inFlight,
    active,
    lastActivityAt,
    outbox,
  };
  if (json.lastTerminal !== undefined) {
    if (!isRecordValue(json.lastTerminal)) {
      return null;
    }
    state.lastTerminal = json.lastTerminal;
  }
  return state;
};

/** What the runtime knows of a session's run; never throws. */
export const statusRunRequest = async (
  identity: WorkerIdentity,
  run: { flush?: boolean; runnerName: string; sessionId: string }
): Promise<RunStatusResult> => {
  let json: unknown;
  try {
    json = await callWorker(
      "POST",
      "/run/status",
      { ...identity, ...run },
      STATUS_TIMEOUT_MS
    );
  } catch (error) {
    if (error instanceof WorkerError && error.status === HTTP_NOT_FOUND) {
      return { kind: "unsupported" };
    }
    return {
      kind: "unreachable",
      error: error instanceof Error ? error.message : "unreachable",
    };
  }
  if (!isRecordValue(json) || typeof json.exists !== "boolean") {
    return { kind: "unreachable", error: "Malformed status response." };
  }
  if (!json.exists) {
    return { kind: "missing" };
  }
  const state = parseRunState(json);
  return state ?? { kind: "unreachable", error: "Malformed status response." };
};

// ---- Local repositories (desktop app's runtime only) -------------------------------
// packages/runtime/src/local/local-repos.ts. Expected refusals come back as
// `{ ok: false, code, message }` with HTTP 200.

/** Git work on a folder may take a while on a big repository. */
const LOCAL_REPO_TIMEOUT_MS = 120_000;

export type LocalRepoInspection =
  | {
      branch: string;
      cloneUrl: string;
      /** Not a git repository: agents work in the folder itself. */
      direct: boolean;
      name: string;
      ok: true;
      path: string;
    }
  | { code: string; message: string; ok: false };

export type LocalMergeResult =
  | {
      alreadyMerged: boolean;
      commitSha: string;
      ok: true;
      where: string;
    }
  | { code: string; conflicts?: string[]; message: string; ok: false };

const stringField = (record: Record<string, unknown>, key: string): string =>
  typeof record[key] === "string" ? record[key] : "";

/** A refusal `{ ok: false, code, message }`, or null when `json` isn't one. */
const localRefusal = (
  json: Record<string, unknown>
): { code: string; message: string; ok: false } | null =>
  json.ok === false
    ? {
        ok: false,
        code: stringField(json, "code") || "failed",
        message:
          stringField(json, "message") || "The local runtime refused it.",
      }
    : null;

const malformed = (): WorkerError =>
  new WorkerError("The harness runtime sent an unexpected response.", {
    code: "internal",
  });

/** How long the native folder dialog may stay open (runtime: 10 minutes). */
const PICK_FOLDER_TIMEOUT_MS = 11 * 60_000;

/** Opens the native "choose a folder" dialog on the user's computer. */
export const pickLocalFolderRequest = async (
  title?: string
): Promise<
  { ok: true; path: string } | { code: string; message: string; ok: false }
> => {
  const json = await callWorker(
    "POST",
    "/local-repo/pick",
    title ? { title } : {},
    PICK_FOLDER_TIMEOUT_MS
  );
  if (!isRecordValue(json)) {
    throw malformed();
  }
  const refusal = localRefusal(json);
  if (refusal) {
    return refusal;
  }
  const path = stringField(json, "path");
  if (!path) {
    throw malformed();
  }
  return { ok: true, path };
};

/** A folder on the computer that matches a search (`/local-repo/find`). */
export interface LocalFolderCandidate {
  /** A git repository (agents work on a branch); else they work in it directly. */
  git: boolean;
  name: string;
  path: string;
  /** 100 = exact name or a well-known folder; lower = a looser match. */
  score: number;
}

const FIND_FOLDERS_TIMEOUT_MS = 15_000;

const candidateOf = (value: unknown): LocalFolderCandidate | null => {
  if (!isRecordValue(value)) {
    return null;
  }
  const path = stringField(value, "path");
  if (!path) {
    return null;
  }
  return {
    path,
    name: stringField(value, "name") || path,
    git: value.git === true,
    score: typeof value.score === "number" ? value.score : 0,
  };
};

/**
 * Looks for folders on the computer by name or well-known name ("my
 * desktop"), best match first. `extraPaths`: folders already added.
 */
export const findLocalFoldersRequest = async (input: {
  extraPaths?: string[];
  query: string;
}): Promise<
  | { candidates: LocalFolderCandidate[]; ok: true }
  | { code: string; message: string; ok: false }
> => {
  const json = await callWorker(
    "POST",
    "/local-repo/find",
    input,
    FIND_FOLDERS_TIMEOUT_MS
  );
  if (!isRecordValue(json)) {
    throw malformed();
  }
  const refusal = localRefusal(json);
  if (refusal) {
    return refusal;
  }
  if (!Array.isArray(json.candidates)) {
    throw malformed();
  }
  return {
    ok: true,
    candidates: json.candidates
      .map(candidateOf)
      .filter((candidate) => candidate !== null),
  };
};

/** How long starting the file manager may take. */
const OPEN_FOLDER_TIMEOUT_MS = 15_000;

/** Shows a local folder in the computer's file manager. */
export const openLocalFolderRequest = async (
  path: string
): Promise<{ ok: true } | { code: string; message: string; ok: false }> => {
  const json = await callWorker(
    "POST",
    "/local-repo/open",
    { path },
    OPEN_FOLDER_TIMEOUT_MS
  );
  if (!isRecordValue(json)) {
    throw malformed();
  }
  return localRefusal(json) ?? { ok: true };
};

/** How long statting the files a message links may take. */
const RESOLVE_FILES_TIMEOUT_MS = 15_000;

/**
 * The files `text` presents that exist on the computer and may be shown
 * (`POST /files/resolve`, desktop runtime). `roots` are the workspace's
 * registered folders, which the runtime keeps as its allowlist; files in an
 * agent's sandbox are copied out for `threadId`.
 */
export const resolvePresentedFilesRequest = async (input: {
  roots: string[];
  text: string;
  threadId: string;
}): Promise<PresentedFile[]> => {
  const json = await callWorker(
    "POST",
    "/files/resolve",
    input,
    RESOLVE_FILES_TIMEOUT_MS
  );
  if (!isRecordValue(json)) {
    throw malformed();
  }
  return parsePresentedFiles(json.attachments) ?? [];
};

/** Checks a folder on the computer (and optionally `git init`s it). */
export const inspectLocalRepoRequest = async (input: {
  initGit: boolean;
  path: string;
}): Promise<LocalRepoInspection> => {
  const json = await callWorker(
    "POST",
    "/local-repo/inspect",
    input,
    LOCAL_REPO_TIMEOUT_MS
  );
  if (!isRecordValue(json)) {
    throw malformed();
  }
  const refusal = localRefusal(json);
  if (refusal) {
    return refusal;
  }
  const result = {
    ok: true as const,
    path: stringField(json, "path"),
    branch: stringField(json, "branch"),
    name: stringField(json, "name"),
    cloneUrl: stringField(json, "cloneUrl"),
    direct: json.direct === true,
  };
  if (!(result.path && result.branch && result.cloneUrl)) {
    throw malformed();
  }
  return result;
};

/** Merges a pushed work branch into `base` in the user's folder. */
export const mergeLocalBranchRequest = async (input: {
  base: string;
  branch: string;
  message: string;
  path: string;
}): Promise<LocalMergeResult> => {
  const json = await callWorker(
    "POST",
    "/local-repo/merge",
    input,
    LOCAL_REPO_TIMEOUT_MS
  );
  if (!isRecordValue(json)) {
    throw malformed();
  }
  const refusal = localRefusal(json);
  if (refusal) {
    const conflicts = Array.isArray(json.conflicts)
      ? json.conflicts.filter(
          (item): item is string => typeof item === "string"
        )
      : [];
    return conflicts.length > 0 ? { ...refusal, conflicts } : refusal;
  }
  return {
    ok: true,
    alreadyMerged: json.alreadyMerged === true,
    commitSha: stringField(json, "commitSha"),
    where: stringField(json, "where"),
  };
};

/**
 * A read of a pushed branch in a local folder (`/local-repo/compare` or
 * `/local-repo/file`): GitHub-shaped data, or the runtime's refusal.
 */
export const readLocalRepoRequest = async (
  route: "compare" | "file",
  input: Record<string, string>
): Promise<
  { data: unknown; ok: true } | { code: string; message: string; ok: false }
> => {
  const json = await callWorker("POST", `/local-repo/${route}`, input);
  if (isRecordValue(json)) {
    const refusal = localRefusal(json);
    if (refusal) {
      return refusal;
    }
  }
  return { ok: true, data: json };
};

/** How long a browser route may take (Chromium's download is the slowest). */
const BROWSER_TIMEOUT_MS = 10 * 60_000;

/**
 * The Handoff browser's routes on the desktop runtime (`/browser/status`,
 * `open`, `install`, and `extension/*` for the person's own browser;
 * packages/runtime/src/local/browser.ts).
 * Answers the runtime's JSON (`ok`, the status fields or `message`).
 */
export const browserRequest = async (
  route:
    | "extension/check"
    | "extension/install"
    | "extension/pair"
    | "extension/unpair"
    | "install"
    | "open"
    | "signin"
    | "status",
  body: Record<string, unknown> = {}
): Promise<Record<string, unknown>> => {
  const json = await callWorker(
    "POST",
    `/browser/${route}`,
    body,
    BROWSER_TIMEOUT_MS
  );
  if (!isRecordValue(json)) {
    throw malformed();
  }
  return json;
};

/**
 * Apps on the computer, on the desktop runtime (`/desktop/status`, `stop`,
 * `resume`, `settings`; packages/runtime/src/local/desktop.ts).
 */
export const desktopRequest = async (
  route: "resume" | "settings" | "status" | "stop",
  body: Record<string, unknown> = {}
): Promise<Record<string, unknown>> => {
  const json = await callWorker("POST", `/desktop/${route}`, body);
  if (!isRecordValue(json)) {
    throw malformed();
  }
  return json;
};

/** Room past a command's own timeout for starting and stopping it. */
const COMPUTER_SLACK_MS = 15_000;

/**
 * Runs a "do this on my computer" command on the desktop runtime
 * (`/computer/run`, packages/runtime/src/local/computer.ts): the runtime
 * checks it again, runs it in its shell with the timeout and answers what
 * came out.
 */
export const computerRequest = async (input: {
  command: string;
  confirmedDestructive: boolean;
  shell: string;
  timeoutSeconds: number;
}): Promise<Record<string, unknown>> => {
  const json = await callWorker(
    "POST",
    "/computer/run",
    input,
    input.timeoutSeconds * 1000 + COMPUTER_SLACK_MS
  );
  if (!isRecordValue(json)) {
    throw malformed();
  }
  return json;
};

/** Reading this computer's battery, CPU and disks takes about a second. */
const COMPUTER_METRICS_TIMEOUT_MS = 15_000;

/**
 * One reading of the person's computer (desktop app: the runtime's
 * `/computer/metrics`, packages/runtime src/local/computer.ts): battery,
 * CPU per core, memory, disks. For apps' computer sources (apps.ts).
 */
export const computerMetricsRequest = async (): Promise<unknown> =>
  await callWorker(
    "GET",
    "/computer/metrics",
    undefined,
    COMPUTER_METRICS_TIMEOUT_MS
  );

/** A database read waits for its own timeout (at most 30 s) plus connecting. */
const DATABASE_TIMEOUT_MS = 50_000;

/**
 * The desktop runtime's `/databases/*` (packages/runtime
 * src/local/databases/routes.ts): connect, forget, query, schema, discover
 * for apps' database sources (databases.ts). A database problem comes back
 * as `{ ok: false, code, message }`, not a throw.
 */
export const databaseRequest = async (
  path: "connect" | "discover" | "forget" | "query" | "schema",
  body?: Record<string, unknown>
): Promise<Record<string, unknown>> => {
  const json = await callWorker(
    body ? "POST" : "GET",
    `/databases/${path}`,
    body,
    DATABASE_TIMEOUT_MS
  );
  if (!isRecordValue(json)) {
    throw malformed();
  }
  return json;
};

/** A file move on the computer can wait on a slow disk, never long. */
const MOVE_FILE_TIMEOUT_MS = 30_000;

/**
 * Moves or renames a file on the person's computer (desktop app: the
 * host's `/local/routine-files/move`, apps/desktop/host routine-files.ts).
 * Both paths must be inside one of `roots`; an existing file is never
 * replaced. Returns where the file ended up.
 */
export const moveRoutineFileRequest = async (input: {
  from: string;
  roots: string[];
  routineId: string;
  to: string;
}): Promise<
  | { from: string; ok: true; to: string }
  | { code: string; message: string; ok: false }
> => {
  const json = await callWorker(
    "POST",
    "/local/routine-files/move",
    input,
    MOVE_FILE_TIMEOUT_MS
  );
  if (!isRecordValue(json)) {
    throw malformed();
  }
  const refusal = localRefusal(json);
  if (refusal) {
    return refusal;
  }
  const from = stringField(json, "from");
  const to = stringField(json, "to");
  if (!(from && to)) {
    throw malformed();
  }
  return { ok: true, from, to };
};

/** An agent's file change on the person's computer, before Undo existed for it. */
export type FileActionInput =
  | { content: string; op: "write"; path: string; roots: string[] }
  | {
      find: string;
      op: "edit";
      path: string;
      replace: string;
      roots: string[];
    }
  | { op: "move"; path: string; roots: string[]; to: string }
  | { op: "delete"; path: string; roots: string[] };

export type FileActionReply =
  | {
      created: boolean;
      noUndo?: string;
      ok: true;
      path: string;
      to?: string;
      undo: FileUndo | null;
    }
  | { code: string; message: string; ok: false };

/**
 * Makes one file change on the person's computer (desktop app: the host's
 * `/local/file-actions/apply`, apps/desktop/host file-actions.ts), keeping
 * what Undo needs first. Returns where it landed and the way back.
 */
export const fileActionRequest = async (
  input: FileActionInput
): Promise<FileActionReply> => {
  const json = await callWorker(
    "POST",
    "/local/file-actions/apply",
    input,
    MOVE_FILE_TIMEOUT_MS
  );
  if (!isRecordValue(json)) {
    throw malformed();
  }
  const refusal = localRefusal(json);
  if (refusal) {
    return refusal;
  }
  const path = stringField(json, "path");
  if (!path) {
    throw malformed();
  }
  const to = stringField(json, "to");
  const noUndo = stringField(json, "noUndo");
  return {
    ok: true,
    path,
    created: json.created === true,
    ...(to ? { to } : {}),
    ...(noUndo ? { noUndo } : {}),
    undo: isRecordValue(json.undo) ? (json.undo as FileUndo) : null,
  };
};

/**
 * Puts one file change back (`/local/file-actions/undo`): a `conflict`
 * says what changed since; `forceable` when `force` may put it back anyway.
 */
export const undoFileActionRequest = async (input: {
  force: boolean;
  roots: string[];
  undo: FileUndo;
}): Promise<
  | { ok: true; path: string }
  | { code: string; forceable?: boolean; message: string; ok: false }
> => {
  const json = await callWorker(
    "POST",
    "/local/file-actions/undo",
    input,
    MOVE_FILE_TIMEOUT_MS
  );
  if (!isRecordValue(json)) {
    throw malformed();
  }
  const refusal = localRefusal(json);
  if (refusal) {
    return { ...refusal, forceable: json.forceable === true };
  }
  return { ok: true, path: stringField(json, "path") };
};

/**
 * The usual folders on the person's computer (Downloads, Desktop, …), for
 * folder routine templates. Empty when the host can't say.
 */
export const routinePlacesRequest = async (): Promise<
  Record<string, string>
> => {
  const json = await callWorker(
    "GET",
    "/local/routine-files/places",
    undefined,
    MOVE_FILE_TIMEOUT_MS
  );
  if (!(isRecordValue(json) && isRecordValue(json.places))) {
    return {};
  }
  const places: Record<string, string> = {};
  for (const [key, value] of Object.entries(json.places)) {
    if (typeof value === "string") {
      places[key] = value;
    }
  }
  return places;
};

/**
 * This computer for the trigger builder (routineWhen.ts): its usual folders
 * (home included) and its platform. Empty when the host can't say.
 */
export const routineComputerRequest = async (): Promise<{
  places: Record<string, string>;
  platform?: string;
}> => {
  const json = await callWorker(
    "GET",
    "/local/routine-files/places",
    undefined,
    MOVE_FILE_TIMEOUT_MS
  );
  if (!(isRecordValue(json) && isRecordValue(json.places))) {
    return { places: {} };
  }
  const places: Record<string, string> = {};
  for (const [key, value] of Object.entries(json.places)) {
    if (typeof value === "string") {
      places[key] = value;
    }
  }
  const home = stringField(json, "home");
  if (home) {
    places.home = home;
  }
  const platform = stringField(json, "platform");
  return { places, ...(platform ? { platform } : {}) };
};

/** A test run of a watcher's check never takes long (the host caps it too). */
const WATCHER_CHECK_TIMEOUT_MS = 30_000;

/**
 * Runs a check the trigger builder wrote once, in the host's watcher
 * sandbox (`/local/routine-watch/check`, apps/desktop/host
 * watcher-sandbox.ts): what it says right now, or why it failed.
 */
export const watcherCheckRequest = async (input: {
  code: string;
  network: boolean;
}): Promise<
  | { details?: string; fired: boolean; ok: true }
  | { message: string; ok: false }
> => {
  const json = await callWorker(
    "POST",
    "/local/routine-watch/check",
    input,
    WATCHER_CHECK_TIMEOUT_MS
  );
  if (!isRecordValue(json)) {
    throw malformed();
  }
  const refusal = localRefusal(json);
  if (refusal) {
    return { ok: false, message: refusal.message };
  }
  const details = stringField(json, "details");
  return {
    ok: true,
    fired: json.fired === true,
    ...(details ? { details } : {}),
  };
};
