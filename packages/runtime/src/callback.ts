/** Worker -> Convex status callback (`POST ${CONVEX_SITE_URL}/harness/callback`). */
import { logWarning } from "./redact.ts";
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
