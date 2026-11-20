/**
 * `POST /connection/test`: pure helpers shared by the Claude and Codex
 * probes. A probe sends one tiny real prompt through the user's own login
 * with the unmodified CLI and passes when the reply contains `PROBE_TOKEN`.
 */
import { redact } from "./redact.ts";
import type { Account, ApiError, ConnectionTest, ErrorCode } from "./types.ts";

export const PROBE_TOKEN = "HANDOFF_OK";
export const PROBE_PROMPT = `Reply with exactly: ${PROBE_TOKEN}`;
/** Budget for the CLI run itself (container start comes on top). */
export const PROBE_TIMEOUT_MS = 90_000;
const MAX_TEXT_LENGTH = 300;

const NOT_LOGGED_IN =
  /not logged in|please run \/login|\b401\b|unauthori[sz]ed|invalid (?:api key|bearer|token)|refresh_token_(?:reused|expired|invalidated)|token (?:has )?(?:expired|been revoked)|sign in again|log in again|login again/iu;
const RATE_LIMITED =
  /rate.?limit|usage limit|\b429\b|too many requests|quota|limit reached|hit your (?:usage )?limit|out of (?:credits|usage)/iu;

/** Collapses whitespace, redacts secret-shaped strings, bounds the length. */
export const cleanText = (text: string): string => {
  const flat = redact(text).replace(/\s+/gu, " ").trim();
  return flat.length > MAX_TEXT_LENGTH
    ? `${flat.slice(0, MAX_TEXT_LENGTH - 1)}…`
    : flat;
};

/** Maps CLI failure text to a contract error code. */
export const classifyFailure = (text: string): ErrorCode => {
  if (RATE_LIMITED.test(text)) {
    return "rate_limited";
  }
  if (NOT_LOGGED_IN.test(text)) {
    return "not_logged_in";
  }
  return "internal";
};

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  not_logged_in: "The harness is not signed in. Reconnect it.",
  rate_limited: "The plan's usage limit was hit. Try again later.",
  timeout: "The harness did not answer in time.",
};

export const probeError = (code: ErrorCode, detail?: string): ApiError => {
  const base = MESSAGES[code] ?? "The test prompt failed.";
  const extra = detail ? cleanText(detail) : "";
  return { code, message: extra ? `${base} (${extra})` : base };
};

/** The probe's verdict from what the CLI replied (or why it failed). */
export const probeResult = (
  outcome: { reply?: string; failure?: string },
  durationMs: number,
  account?: Account
): ConnectionTest => {
  const reply = outcome.reply ? cleanText(outcome.reply) : undefined;
  if (reply?.includes(PROBE_TOKEN)) {
    return { ok: true, reply, durationMs, account };
  }
  if (outcome.failure) {
    const code = classifyFailure(outcome.failure);
    return {
      ok: false,
      durationMs,
      account,
      error: probeError(code, outcome.failure),
    };
  }
  return {
    ok: false,
    reply,
    durationMs,
    account,
    error: probeError(
      "internal",
      reply ? `Unexpected reply: ${reply}` : "Empty reply."
    ),
  };
};

export const timedOut = (
  durationMs: number,
  account?: Account
): ConnectionTest => ({
  ok: false,
  durationMs,
  account,
  error: probeError("timeout"),
});

export const notLoggedIn = (durationMs: number): ConnectionTest => ({
  ok: false,
  durationMs,
  error: probeError("not_logged_in"),
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null; // Not JSON (log line or partial output).
  }
};

export interface ProbeOutcome {
  failure?: string;
  reply?: string;
}

/**
 * `claude -p --output-format json`: one result object with `result`,
 * `is_error` and `api_error_status`. Anything else counts as a failure.
 */
export const parseClaudeOutput = (
  stdout: string,
  stderr: string,
  exitCode: number
): ProbeOutcome => {
  const result = parseJson(stdout.trim());
  if (!isRecord(result) || typeof result.result !== "string") {
    return {
      failure: stderr.trim() || stdout.trim() || `claude exited ${exitCode}.`,
    };
  }
  if (result.is_error === true || exitCode !== 0) {
    const status =
      typeof result.api_error_status === "number"
        ? ` (HTTP ${result.api_error_status})`
        : "";
    return { failure: `${result.result}${status}` };
  }
  return { reply: result.result };
};

/**
 * `codex exec --json`: JSONL events. The reply is the last `agent_message`
 * item; a failure is `turn.failed` (or the last `error` event).
 */
export const parseCodexOutput = (
  stdout: string,
  stderr: string,
  exitCode: number
): ProbeOutcome => {
  let reply: string | undefined;
  let failed: string | undefined;
  let lastError: string | undefined;
  for (const line of stdout.split("\n")) {
    const event = parseJson(line.trim());
    if (!isRecord(event)) {
      continue;
    }
    const { item, error } = event;
    if (
      event.type === "item.completed" &&
      isRecord(item) &&
      item.type === "agent_message" &&
      typeof item.text === "string"
    ) {
      reply = item.text;
    } else if (
      event.type === "turn.failed" &&
      isRecord(error) &&
      typeof error.message === "string"
    ) {
      failed = error.message;
    } else if (event.type === "error" && typeof event.message === "string") {
      lastError = event.message;
    }
  }
  if (reply !== undefined && exitCode === 0) {
    return { reply };
  }
  const failure =
    failed ?? lastError ?? (stderr.trim() || `codex exited ${exitCode}.`);
  return reply === undefined ? { failure } : { reply, failure };
};
