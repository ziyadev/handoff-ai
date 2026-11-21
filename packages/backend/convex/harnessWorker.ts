import { env } from "./_generated/server";
import type {
  Account,
  AttemptError,
  ConnectionTestResult,
  HarnessId,
  LiveHarnessId,
  TokenConnectResult,
  WorkerAttempt,
} from "./harnessProtocol";
import {
  parseAttempt,
  parseConnectionTest,
  parseTokenConnect,
  parseWorkerError,
} from "./harnessProtocol";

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
  attemptId: string
): Promise<WorkerAttempt> =>
  expectAttempt(
    await callWorker("POST", "/login/start", {
      userId: identity.userId,
      organizationId: identity.organizationId,
      harnessId,
      attemptId,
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
  const { connected, account } = json as {
    account?: unknown;
    connected: boolean;
  };
  if (typeof account !== "object" || account === null) {
    return { connected };
  }
  const { email, label, plan } = account as {
    email?: unknown;
    label?: unknown;
    plan?: unknown;
  };
  return {
    connected,
    account: {
      email: accountField(email),
      label: accountField(label),
      plan: accountField(plan),
    },
  };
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
