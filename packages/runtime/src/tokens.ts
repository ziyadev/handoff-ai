/**
 * The single static token each harness is connected with (docs/harness-auth-plan.md,
 * "Single-token model"): its shape check, the env var it is injected as into
 * every task container, and how Claude's `setup-token` prints it.
 * Tokens never refresh, so parallel containers can share one safely.
 */
import type { TokenHarnessId } from "./types.ts";

export const MAX_TOKEN_LENGTH = 512;

/** The env var each CLI reads its token from (and nothing else). */
export const TOKEN_ENV: Record<TokenHarnessId, string> = {
  "claude-code": "CLAUDE_CODE_OAUTH_TOKEN",
  "github-copilot": "COPILOT_GITHUB_TOKEN",
  cursor: "CURSOR_API_KEY",
};

/**
 * Other credentials a CLI could pick up instead of ours (an API key would
 * silently win over the subscription token). Unset on every exec.
 */
export const CONFLICTING_ENV = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "COPILOT_GITHUB_TOKEN",
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "CURSOR_API_KEY",
  "BROWSER",
  "DISPLAY",
];

/** `claude setup-token` output (1-year, inference-only OAuth token). */
const CLAUDE_TOKEN_EXACT = /^sk-ant-oat\d+-[A-Za-z0-9_-]{20,}$/u;
/**
 * Anthropic Console API key (`sk-ant-api03-…`). Never accepted: Handoff runs
 * on Claude subscriptions only (no identity takes an API key).
 */
const CLAUDE_API_KEY = /^sk-ant-api\d+-/u;

/** Whether `token` is an Anthropic Console API key (always refused). */
export const isClaudeApiKey = (token: string): boolean =>
  CLAUDE_API_KEY.test(token);

/** Fine-grained PAT (the only GitHub token type with "Copilot Requests"). */
const GITHUB_FINE_GRAINED = /^github_pat_[A-Za-z0-9_]{20,}$/u;
const GITHUB_CLASSIC = /^ghp_/u;
/** Cursor user API keys (`key_…`); the format isn't documented, so stay loose. */
const CURSOR_KEY = /^[A-Za-z0-9_-]{20,}$/u;
// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/gu;
const WHITESPACE = /\s+/gu;
const OTHER_VENDOR = /^(?:sk-ant-|github_pat_|gh[opsur]_|sk-)/u;

export type TokenCheck =
  | { ok: true; token: string }
  | { ok: false; message: string };

const invalid = (message: string): TokenCheck => ({ ok: false, message });

const SHAPE_MESSAGES: Record<TokenHarnessId, string> = {
  "claude-code":
    "That isn't a Claude token. Run `claude setup-token` and paste the token it prints (it starts with sk-ant-oat).",
  "github-copilot":
    "That isn't a fine-grained GitHub token. Create one with the Copilot Requests permission (it starts with github_pat_).",
  cursor:
    "That doesn't look like a Cursor API key. Create one in the Cursor dashboard under API Keys.",
};

/** What a pasted Anthropic API key gets (subscriptions only). */
export const API_KEY_REFUSED =
  "Anthropic API keys aren't supported: Handoff runs on a Claude subscription. Run `claude setup-token` and paste the token it prints, or sign in instead.";

/**
 * Cleans a pasted token (drops whitespace and control characters a copy
 * adds) and checks its shape per harness. The same rules hold for every
 * identity, the workspace one (WORKSPACE_USER_ID) included. Never echoes
 * the token.
 */
export const normalizeToken = (
  harnessId: TokenHarnessId,
  raw: string
): TokenCheck => {
  const token = raw.replace(CONTROL_CHARS, "").replace(WHITESPACE, "");
  if (token.length === 0) {
    return invalid("Paste a token to continue.");
  }
  if (token.length > MAX_TOKEN_LENGTH) {
    return invalid("That token is too long. Copy it again and paste it.");
  }
  if (harnessId === "claude-code") {
    if (isClaudeApiKey(token)) {
      return invalid(API_KEY_REFUSED);
    }
    return CLAUDE_TOKEN_EXACT.test(token)
      ? { ok: true, token }
      : invalid(SHAPE_MESSAGES[harnessId]);
  }
  if (harnessId === "github-copilot") {
    if (GITHUB_CLASSIC.test(token)) {
      return invalid(
        "Classic tokens (ghp_) don't work with Copilot CLI. Create a fine-grained token with the Copilot Requests permission."
      );
    }
    return GITHUB_FINE_GRAINED.test(token)
      ? { ok: true, token }
      : invalid(SHAPE_MESSAGES[harnessId]);
  }
  return CURSOR_KEY.test(token) && !OTHER_VENDOR.test(token)
    ? { ok: true, token }
    : invalid(SHAPE_MESSAGES[harnessId]);
};

const ESCAPES =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escapes.
  /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[()][0-9A-Za-z]|[78=>])/gu;
const SETUP_TOKEN_MARKER = /Your OAuth token \(valid for 1 year\):/u;
/** Only a token that is followed by something is complete (PTY chunks split). */
const TERMINATED_TOKEN = /sk-ant-oat\d+-[A-Za-z0-9_-]{20,}(?=[^A-Za-z0-9_-])/u;

/**
 * The token `claude setup-token` prints after a successful sign-in, from
 * raw PTY output. Escapes become spaces (Ink positions words with cursor
 * moves), so a token is never glued to the text around it.
 */
export const extractSetupToken = (output: string): string | undefined => {
  const text = output.replace(ESCAPES, " ");
  const marker = SETUP_TOKEN_MARKER.exec(text);
  if (!marker) {
    return;
  }
  return TERMINATED_TOKEN.exec(text.slice(marker.index))?.[0];
};
