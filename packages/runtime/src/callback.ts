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
 * Sends `{ userId, organizationId, ...Attempt }`. Never throws: a failing
 * callback must not break the login. Retries briefly, then gives up.
 */
export const sendCallback = async (
  config: CallbackConfig,
  owner: Owner,
  attempt: Attempt
): Promise<void> => {
  if (!config.siteUrl) {
    return;
  }
  const body = JSON.stringify({ ...owner, ...attempt });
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
  logWarning(
    `callback for attempt ${attempt.attemptId} (${attempt.status}) failed`
  );
};
