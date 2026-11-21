import { env } from "./_generated/server";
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
  /** Claude only: which kind of login the runtime holds. */
  kind?: "full" | "legacy";
  /** Claude only: the runtime found the login dead. */
  needsReconnect?: boolean;
}

const MAX_ACCOUNT_FIELD_LENGTH = 320;

const accountField = (value: unknown): string | undefined =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_ACCOUNT_FIELD_LENGTH
    ? value
    : undefined;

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
  const { connected, account, kind, needsReconnect } = json as {
    account?: unknown;
    connected: boolean;
    kind?: unknown;
    needsReconnect?: unknown;
  };
  const claudeKind: "full" | "legacy" | undefined =
    kind === "full" || kind === "legacy" ? kind : undefined;
  const claude = {
    ...(claudeKind ? { kind: claudeKind } : {}),
    ...(needsReconnect === true ? { needsReconnect: true } : {}),
  };
  if (typeof account !== "object" || account === null) {
    return { connected, ...claude };
  }
  const { email, label, plan } = account as {
    email?: unknown;
    label?: unknown;
    plan?: unknown;
  };
  return {
    connected,
    ...claude,
    account: {
      email: accountField(email),
      label: accountField(label),
      plan: accountField(plan),
    },
  };
};

export interface RemoteControlLoginStatus {
  connected: boolean;
  expiresAt?: number;
  subscriptionType?: string;
}

/** The viewer's full claude.ai login for Remote Control (metadata only). */
export const remoteControlLoginStatusRequest = async (
  identity: WorkerIdentity
): Promise<RemoteControlLoginStatus> => {
  const json = await callWorker("POST", "/connection/remote-control/status", {
    userId: identity.userId,
    organizationId: identity.organizationId,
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
  const { connected, expiresAt, subscriptionType } = json as {
    connected: boolean;
    expiresAt?: unknown;
    subscriptionType?: unknown;
  };
  return {
    connected,
    ...(typeof expiresAt === "number" && Number.isFinite(expiresAt)
      ? { expiresAt }
      : {}),
    ...(accountField(subscriptionType)
      ? { subscriptionType: accountField(subscriptionType) }
      : {}),
  };
};

/** Deletes the viewer's Remote Control login from the runtime vault. */
export const remoteControlLogoutRequest = async (
  identity: WorkerIdentity
): Promise<void> => {
  await callWorker("POST", "/connection/remote-control/disconnect", {
    userId: identity.userId,
    organizationId: identity.organizationId,
  });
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
  repo: {
    branch: string;
    cloneUrl: string;
    fullName: string;
    workBranch: string;
  };
  sessionId: string;
  snapshotKey?: string;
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
 * would run the turn unattended, so a Plan-mode turn must not reach it.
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
      "The harness runtime can't run workers in Plan mode yet (update it first), so this Plan-mode turn didn't start.",
      { code: "internal" }
    );
  }
};

/** Sends a follow-up turn to a running session. */
export const messageRunRequest = async (
  identity: WorkerIdentity,
  run: {
    /** Fresh installation token (they expire); absent = keep the session's. */
    gitToken?: string;
    /** Session history, for a conversation that has to start over. */
    historySeed?: string;
    /** Fresh MCP servers (tokens expire); absent = keep the session's. */
    mcpServers?: WorkerMcpServer[];
    /** The thread's current mode for this turn (and the ones after it). */
    permissionMode: WorkerPermissionMode;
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
