import { CONVEX_SITE_URL, CONVEX_URL, WEB_URL } from "./config.ts";
import type { DesktopSignIn } from "./local-account.ts";
import { errorMessage, log } from "./log.ts";

/**
 * Whether the first-run onboarding (the web app's `/onboarding` route, in its
 * own small window) still has to run. The host asks the backend's
 * `onboarding:status` query as this computer's account: it signs in with the
 * account's password (Better Auth), trades the session for a Convex token,
 * runs the query and signs that session out again.
 *
 * Anything that goes wrong (an older backend without the query, an account
 * from the old sign-up form) counts as done: the app then opens as usual.
 *
 * `HANDOFF_ONBOARDING=always|never` overrides the answer (tests, debugging).
 */
const OVERRIDE_ENV = "HANDOFF_ONBOARDING";
const STATUS_QUERY = "onboarding:status";
const REQUEST_TIMEOUT_MS = 8000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const request = (url: string, init: RequestInit = {}): Promise<Response> =>
  fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });

/** `Set-Cookie` headers as a `Cookie` header (name=value pairs only). */
const cookieHeader = (response: Response): string =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

const signInSession = async (account: DesktopSignIn): Promise<string> => {
  const response = await request(`${CONVEX_SITE_URL}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: WEB_URL },
    body: JSON.stringify({ email: account.email, password: account.password }),
  });
  const cookies = cookieHeader(response);
  if (!(response.ok && cookies)) {
    throw new Error(`signing in failed (HTTP ${response.status})`);
  }
  return cookies;
};

const convexToken = async (cookies: string): Promise<string> => {
  const response = await request(`${CONVEX_SITE_URL}/api/auth/convex/token`, {
    headers: { Cookie: cookies, Origin: WEB_URL },
  });
  const body: unknown = await response.json().catch(() => null);
  if (!(response.ok && isRecord(body) && typeof body.token === "string")) {
    throw new Error(`no Convex token (HTTP ${response.status})`);
  }
  return body.token;
};

const signOut = async (cookies: string): Promise<void> => {
  await request(`${CONVEX_SITE_URL}/api/auth/sign-out`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookies,
      Origin: WEB_URL,
    },
    body: "{}",
  }).catch(() => undefined);
};

const queryStatus = async (token: string): Promise<boolean> => {
  const response = await request(`${CONVEX_URL}/api/query`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ path: STATUS_QUERY, args: {}, format: "json" }),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!(isRecord(body) && body.status === "success" && isRecord(body.value))) {
    throw new Error(
      `${STATUS_QUERY} failed (HTTP ${response.status}): ${JSON.stringify(body).slice(0, 200)}`
    );
  }
  return body.value.needed === true;
};

export const onboardingNeeded = async (
  account: DesktopSignIn | undefined
): Promise<boolean> => {
  const override = process.env[OVERRIDE_ENV];
  if (override === "always" || override === "never") {
    log("onboarding", `${OVERRIDE_ENV}=${override}`);
    return override === "always";
  }
  if (!account) {
    return false;
  }
  try {
    const cookies = await signInSession(account);
    try {
      const needed = await queryStatus(await convexToken(cookies));
      log("onboarding", needed ? "not done yet" : "done");
      return needed;
    } finally {
      await signOut(cookies);
    }
  } catch (error) {
    log("onboarding", `counted as done: ${errorMessage(error)}`);
    return false;
  }
};
