import { userInfo } from "node:os";
import { CONVEX_SITE_URL, CONVEX_URL, WEB_URL } from "./config.ts";
import { errorMessage, log } from "./log.ts";

/**
 * The desktop app's own account. Handoff on a computer has one person, so
 * there is no sign-up form: on the first launch the host creates this
 * account with a random password (secrets.json), and the web app signs the
 * window in with it (apps/web/src/routes/api/desktop/sign-in.ts).
 *
 * The window proves itself with `DESKTOP_SIGN_IN_KEY`: the host puts it in
 * the URL the Tauri shell opens (the `HANDOFF_READY` line, which only the
 * shell reads), and the sign-in route keeps it in an httpOnly cookie. Other
 * programs and other people on the computer can reach 127.0.0.1:14000 but
 * don't have the key, as they don't have secrets.json.
 */
export const LOCAL_ACCOUNT_EMAIL = "you@handoff.local";

/** What the web server (same process) reads; see the web app's route. */
export const DESKTOP_SIGN_IN_GLOBAL = Symbol.for("handoff.desktopSignIn");

export interface DesktopSignIn {
  email: string;
  key: string;
  password: string;
}

const NAME_SEPARATORS = /[._\-\s]+/u;
/** Until they rename themselves (Settings > Account): "Hi Friend". */
const FALLBACK_NAME = "Friend";
/** Account names that aren't a person's. */
const NOT_A_NAME = new Set([
  "root",
  "unknown",
  "admin",
  "administrator",
  "user",
]);

/** "jane.doe" -> "Jane Doe": the computer's user name, as a profile name. */
const nameFromComputer = (): string => {
  let raw = process.env.USER ?? process.env.USERNAME ?? "";
  try {
    raw = userInfo().username || raw;
  } catch {
    // No passwd entry (some containers): keep the environment's.
  }
  if (NOT_A_NAME.has(raw.toLowerCase())) {
    raw = "";
  }
  const words = raw
    .split(NAME_SEPARATORS)
    .filter(Boolean)
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`);
  return words.join(" ") || FALLBACK_NAME;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** A Better Auth `user` row, read with the deployment's admin key. */
const findUser = async (
  adminKey: string,
  where: { field: string; value: string }[]
): Promise<unknown> => {
  const response = await fetch(`${CONVEX_URL}/api/function`, {
    method: "POST",
    headers: {
      Authorization: `Convex ${adminKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      componentPath: "betterAuth",
      path: "adapter:findOne",
      format: "json",
      args: { model: "user", where, select: ["email"] },
    }),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!(response.ok && isRecord(body) && body.status === "success")) {
    throw new Error(
      `reading accounts failed (HTTP ${response.status}): ${JSON.stringify(body).slice(0, 200)}`
    );
  }
  return body.value ?? null;
};

const createAccount = async (password: string): Promise<void> => {
  const response = await fetch(`${CONVEX_SITE_URL}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: WEB_URL },
    body: JSON.stringify({
      email: LOCAL_ACCOUNT_EMAIL,
      name: nameFromComputer(),
      password,
    }),
  });
  if (!response.ok) {
    throw new Error(
      `creating the account failed (HTTP ${response.status}): ${(await response.text()).slice(0, 200)}`
    );
  }
};

/**
 * Makes sure the desktop account exists and returns how to sign in with it.
 * Undefined when this computer already has an account made with the old
 * sign-up form (its owner keeps signing in with its password), or when the
 * account couldn't be read or made: the app then shows the sign-in form.
 */
export const ensureLocalAccount = async (
  adminKey: string,
  secrets: { DESKTOP_ACCOUNT_PASSWORD: string; DESKTOP_SIGN_IN_KEY: string }
): Promise<DesktopSignIn | undefined> => {
  const signIn: DesktopSignIn = {
    email: LOCAL_ACCOUNT_EMAIL,
    key: secrets.DESKTOP_SIGN_IN_KEY,
    password: secrets.DESKTOP_ACCOUNT_PASSWORD,
  };
  try {
    if (
      await findUser(adminKey, [{ field: "email", value: LOCAL_ACCOUNT_EMAIL }])
    ) {
      return signIn;
    }
    if (await findUser(adminKey, [])) {
      log(
        "account",
        "an account from the sign-up form exists: no auto sign-in"
      );
      return;
    }
    await createAccount(secrets.DESKTOP_ACCOUNT_PASSWORD);
    log("account", "created this computer's account");
    return signIn;
  } catch (error) {
    log("account", `no auto sign-in: ${errorMessage(error)}`);
  }
};
