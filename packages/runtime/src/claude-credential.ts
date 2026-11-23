/**
 * One Claude credential per user (the `claude-code` vault entry), used by
 * worker turns and Remote Control alike. Pure pieces; the vault
 * (`vault.ts`) and run sessions (`session.ts`) apply them.
 *
 * Kinds:
 * - `full`: the claude.ai login `claude auth login --claudeai` writes
 *   (`claudeAiOauth`: access + refresh token). The current one.
 * - `legacy`: a `claude setup-token` token (1 year, inference only), from
 *   users who connected before; turns keep working, Remote Control needs
 *   a reconnect.
 * - `api-key`: an Anthropic Console API key (`sk-ant-api…`), only ever the
 *   workspace key. Injected as `ANTHROPIC_API_KEY`; never refreshed; no
 *   Remote Control.
 *
 * Refresh tokens rotate, so the vault is the single owner of the refresh
 * token. A worker turn never sees it: it gets only the current access
 * token, as `CLAUDE_CODE_OAUTH_TOKEN` (the CLI treats that as an opaque
 * bearer token and never refreshes it, 2.1.330). When the access token
 * gets close to expiry, exactly one caller (a lock in the UserVault DO)
 * refreshes: it runs the CLI itself in its container with the full login
 * and the expiry forced into the past (the CLI refreshes before its first
 * API call), reads the rotated login back and writes it to the vault
 * (compare-and-swap). Our servers never call Anthropic's OAuth endpoint.
 * While a Remote Control run holds the user's lease, its interactive CLI
 * is the refresher (it writes back every 30 s); nobody else refreshes.
 */

import { withCleanEnv } from "./claude.ts";
import { isClaudeApiKey } from "./tokens.ts";

/** A turn runs up to an hour: hand out tokens good for longer than that. */
export const ACCESS_MIN_VALIDITY_MS = 90 * 60 * 1000;
/** Below this a token is not handed out at all. */
export const ACCESS_FLOOR_MS = 5 * 60 * 1000;
/** How long one refresher may hold the refresh lock. */
export const REFRESH_LOCK_MS = 3 * 60 * 1000;

export type StoredClaude =
  | { kind: "api-key"; token: string }
  | { kind: "legacy"; token: string }
  | {
      accessToken: string;
      expiresAt?: number;
      hasRefreshToken: boolean;
      kind: "full";
    };

const LEGACY_TOKEN = /^sk-ant-[A-Za-z0-9_-]+$/u;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    // A setup-token is a plain string.
  }
};

/** What a `claude-code` vault plaintext holds (undefined = unusable). */
export const parseStoredClaude = (
  plaintext: string
): StoredClaude | undefined => {
  const json = parseJson(plaintext);
  if (isRecord(json)) {
    const { accessToken, refreshToken, expiresAt } = json;
    if (typeof accessToken !== "string" || accessToken.length === 0) {
      return;
    }
    return {
      kind: "full",
      accessToken,
      hasRefreshToken: typeof refreshToken === "string" && refreshToken !== "",
      ...(typeof expiresAt === "number" && Number.isFinite(expiresAt)
        ? { expiresAt }
        : {}),
    };
  }
  if (isClaudeApiKey(plaintext)) {
    return { kind: "api-key", token: plaintext };
  }
  return LEGACY_TOKEN.test(plaintext)
    ? { kind: "legacy", token: plaintext }
    : undefined;
};

export type TurnDecision =
  | { action: "use"; token: string }
  | { action: "refresh" }
  | { action: "wait" }
  | { action: "expired" };

/**
 * Which credential a worker turn gets now: the stored token while it is
 * good for a whole turn; otherwise one refresher (`refresh`), and while
 * someone else refreshes (or Remote Control does), the current token if it
 * still has a few minutes, else `wait`.
 */
export const decideTurnCredential = (input: {
  now: number;
  refreshing: boolean;
  remoteControlActive: boolean;
  stored: StoredClaude;
}): TurnDecision => {
  const { stored, now } = input;
  if (stored.kind === "legacy" || stored.kind === "api-key") {
    return { action: "use", token: stored.token };
  }
  const remaining =
    stored.expiresAt === undefined
      ? Number.POSITIVE_INFINITY
      : stored.expiresAt - now;
  const use: TurnDecision = { action: "use", token: stored.accessToken };
  if (remaining >= ACCESS_MIN_VALIDITY_MS) {
    return use;
  }
  if (input.remoteControlActive || input.refreshing) {
    return remaining >= ACCESS_FLOOR_MS ? use : { action: "wait" };
  }
  if (!stored.hasRefreshToken) {
    return remaining >= ACCESS_FLOOR_MS ? use : { action: "expired" };
  }
  return { action: "refresh" };
};

/** The login as a credentials file with its expiry forced into the past. */
export const forcedRefreshFile = (plaintext: string): string => {
  const oauth = parseJson(plaintext);
  return JSON.stringify({
    claudeAiOauth: { ...(isRecord(oauth) ? oauth : {}), expiresAt: 1 },
  });
};

/**
 * The rotated login the CLI wrote after a forced refresh, or undefined when
 * it didn't refresh (same access token, no future expiry, or junk).
 */
export const refreshedLogin = (
  before: string,
  fileText: string,
  now: number
): { accessToken: string; plaintext: string } | undefined => {
  const file = parseJson(fileText);
  const oauth = isRecord(file) ? file.claudeAiOauth : undefined;
  if (!isRecord(oauth)) {
    return;
  }
  const previous = parseStoredClaude(before);
  const { accessToken, refreshToken, expiresAt } = oauth;
  const valid =
    typeof accessToken === "string" &&
    accessToken.length > 0 &&
    typeof refreshToken === "string" &&
    refreshToken.length > 0 &&
    typeof expiresAt === "number" &&
    expiresAt > now &&
    !(previous?.kind === "full" && previous.accessToken === accessToken);
  return valid ? { accessToken, plaintext: JSON.stringify(oauth) } : undefined;
};

/**
 * The CLI call that makes it refresh: one tiny prompt (cheapest model, one
 * turn). Run with `claudeRefreshEnv` in the throwaway config dir.
 */
export const claudeRefreshCommand = (): string[] =>
  withCleanEnv([
    "claude",
    "-p",
    "--model",
    "haiku",
    "--max-turns",
    "1",
    "Reply with OK",
  ]);

/** The refresh's env: its own config dir, no token variable at all. */
export const claudeRefreshEnv = (dir: string): Record<string, string> => ({
  HOME: dir,
  CLAUDE_CONFIG_DIR: dir,
  DISABLE_AUTOUPDATER: "1",
  IS_SANDBOX: "1",
  NO_COLOR: "1",
  TERM: "dumb",
});
