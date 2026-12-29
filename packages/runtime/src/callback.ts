/** Worker -> Convex status callback (`POST ${CONVEX_SITE_URL}/harness/callback`). */
import type { SendOutcome } from "./outbox.ts";
import { logWarning } from "./redact.ts";
import type { RunTodo } from "./run-todos.ts";
import type { Attempt, Owner } from "./types.ts";

const RETRY_DELAYS_MS = [500, 1500, 4000];
const REQUEST_TIMEOUT_MS = 10_000;

export interface CallbackConfig {
  secret: string;
  siteUrl: string;
}

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const postOnce = async (
  config: CallbackConfig,
  body: string
): Promise<boolean> => {
  try {
    const response = await fetch(new URL("/harness/callback", config.siteUrl), {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.secret}`,
        "content-type": "application/json",
      },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    // 4xx (other than 429) won't get better by retrying.
    return response.ok || (response.status < 500 && response.status !== 429);
  } catch {
    return false;
  }
};

/**
 * What a `/harness/callback` status means for a run callback (outbox.ts):
 * 2xx = applied, ignored or a replay; 400, 404 and 413 (and other 4xx)
 * cannot get better by retrying; 401, 408, 429 and 5xx (including
 * `apply_failed`) are retried.
 */
export const callbackOutcome = (status: number): SendOutcome => {
  if (status >= 200 && status < 300) {
    return "ack";
  }
  const retried =
    status === 401 || status === 408 || status === 429 || status >= 500;
  if (retried || status < 400) {
    return "retry";
  }
  return "drop";
};

/**
 * One delivery attempt of a run callback (the outbox retries). Never
 * throws: a timeout or a network error is `retry`. Without a Convex URL
 * (local tests) there is nowhere to send it: `drop`.
 */
export const sendRunCallback = async (
  config: CallbackConfig,
  payload: object
): Promise<SendOutcome> => {
  if (!config.siteUrl) {
    return "drop";
  }
  try {
    const response = await fetch(new URL("/harness/callback", config.siteUrl), {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.secret}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    // Free the connection; the body is not needed.
    await response.body?.cancel().catch(() => undefined);
    return callbackOutcome(response.status);
  } catch {
    return "retry";
  }
};

/**
 * An agent's to-do list sent ahead of the run callback that carries it
 * (`seq` is that callback's), while the callback waits in the outbox behind
 * slower ones: the list shows without waiting for them. Once it landed,
 * the callback goes without it (session.ts, `todoLane`); Convex keeps the
 * newest `seq` either way.
 */
export interface RunTodosCallback {
  kind: "run-todos";
  organizationId: string;
  seq: number;
  sessionId: string;
  todos: RunTodo[];
  turn?: number;
  userId: string;
}

/**
 * One attempt at a `run-todos` callback; never throws. True when Convex has
 * the list (or a newer one). Nothing to retry: the run callback it runs
 * ahead of still carries the list, and sends it when this didn't land.
 */
export const sendRunTodos = async (
  config: CallbackConfig,
  payload: RunTodosCallback
): Promise<boolean> => {
  if (!config.siteUrl) {
    return false;
  }
  try {
    const response = await fetch(new URL("/harness/callback", config.siteUrl), {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.secret}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => undefined);
    return response.ok;
  } catch {
    // The run callback brings the list anyway.
    return false;
  }
};

/**
 * POSTs one JSON body to `/harness/callback`. Never throws: a failing
 * callback must not break the caller's work. Retries briefly, then gives up
 * (logging `label`).
 */
export const postCallback = async (
  config: CallbackConfig,
  payload: object,
  label: string
): Promise<void> => {
  if (!config.siteUrl) {
    return;
  }
  const body = JSON.stringify(payload);
  const attemptFrom = async (index: number): Promise<boolean> => {
    if (await postOnce(config, body)) {
      return true;
    }
    const wait = RETRY_DELAYS_MS[index];
    if (wait === undefined) {
      return false;
    }
    await delay(wait);
    return attemptFrom(index + 1);
  };
  if (await attemptFrom(0)) {
    return;
  }
  logWarning(`callback for ${label} failed`);
};

/** Login status: `{ userId, organizationId, ...Attempt }` (no `kind`). */
export const sendCallback = (
  config: CallbackConfig,
  owner: Owner,
  attempt: Attempt
): Promise<void> =>
  postCallback(
    config,
    { ...owner, ...attempt },
    `attempt ${attempt.attemptId} (${attempt.status})`
  );
