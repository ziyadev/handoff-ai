const CLAUDE_TOKEN = /sk-ant-[a-z]{3}\d+-[A-Za-z0-9_-]+/gu;
const JWT = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/gu;
/** GitHub tokens: fine-grained PATs and the `gh?_` family. */
const GITHUB_TOKEN = /\b(?:github_pat_|gh[opsur]_)[A-Za-z0-9_]{10,}/gu;
/** Cursor user API keys. */
const CURSOR_KEY = /\bkey_[A-Za-z0-9]{16,}/gu;
/** Bearer credentials in headers or logs (e.g. MCP server tokens). */
const BEARER_VALUE = /\b(?<prefix>Bearer\s+)[A-Za-z0-9._~+/=:-]{8,}/giu;
const REDACTED = "[redacted]";
/** Only exact secrets this long are worth replacing (short ones match noise). */
const MIN_SECRET_LENGTH = 8;

/** Strips secret-shaped strings (Claude/GitHub/Cursor tokens, JWTs, bearer values) from text. */
export const redact = (text: string): string =>
  text
    .replace(CLAUDE_TOKEN, REDACTED)
    .replace(JWT, REDACTED)
    .replace(GITHUB_TOKEN, REDACTED)
    .replace(CURSOR_KEY, REDACTED)
    .replace(BEARER_VALUE, `$<prefix>${REDACTED}`);

/**
 * `redact`, plus every occurrence of the exact secret a run was given (in
 * case a vendor echoes a token whose shape we don't know).
 */
export const redactSecret = (text: string, secret?: string): string => {
  const clean = redact(text);
  return secret && secret.length >= MIN_SECRET_LENGTH
    ? clean.split(secret).join(REDACTED)
    : clean;
};

/** The only logger in the runtime: everything goes through `redact`. */
export const logWarning = (message: string, detail?: unknown): void => {
  const suffix = detail === undefined ? "" : ` ${String(detail)}`;
  console.warn(redact(`[harness] ${message}${suffix}`));
};
