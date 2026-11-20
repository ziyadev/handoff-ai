const CLAUDE_TOKEN = /sk-ant-oat\d+-[A-Za-z0-9_-]+/gu;
const JWT = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/gu;
const REDACTED = "[redacted]";

/** Strips secret-shaped strings (Claude OAuth tokens, JWTs) from text. */
export const redact = (text: string): string =>
  text.replace(CLAUDE_TOKEN, REDACTED).replace(JWT, REDACTED);

/** The only logger in the runtime: everything goes through `redact`. */
export const logWarning = (message: string, detail?: unknown): void => {
  const suffix = detail === undefined ? "" : ` ${String(detail)}`;
  console.warn(redact(`[harness] ${message}${suffix}`));
};
