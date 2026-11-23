/**
 * The connection test for token harnesses: one tiny real prompt through the
 * unmodified vendor CLI, in a fresh container, with the user's token as the
 * only credential (an env var on the exec, never written to disk by us).
 */
import { withCleanEnv } from "./claude.ts";
import { runCommand, runWithTimeout } from "./container.ts";
import type { ProbeOutcome } from "./probe.ts";
import {
  PROBE_PROMPT,
  PROBE_TIMEOUT_MS,
  parseClaudeOutput,
  parseCopilotOutput,
  parseCursorOutput,
} from "./probe.ts";
import { TOKEN_ENV, tokenEnvFor } from "./tokens.ts";
import type { Account, TokenHarnessId } from "./types.ts";

const AGENT_HOME = "/home/agent";
const WORKDIR = `${AGENT_HOME}/work`;
const STATUS_TIMEOUT_MS = 20_000;

interface ProbeSpec {
  cmd: string[];
  env: Record<string, string>;
  parse: (stdout: string, stderr: string, exitCode: number) => ProbeOutcome;
}

const BASE_ENV = {
  HOME: AGENT_HOME,
  DISABLE_AUTOUPDATER: "1",
  NO_COLOR: "1",
  TERM: "dumb",
};

/**
 * Non-interactive, cheapest settings each CLI offers, no tools, nothing
 * saved. Flags checked against the pinned versions' `--help`.
 */
const SPECS: Record<TokenHarnessId, ProbeSpec> = {
  "claude-code": {
    cmd: [
      "claude",
      "-p",
      PROBE_PROMPT,
      "--max-turns",
      "1",
      "--model",
      "haiku",
      "--tools",
      "",
      "--output-format",
      "json",
      "--no-session-persistence",
    ],
    env: { CLAUDE_CONFIG_DIR: `${AGENT_HOME}/.claude` },
    parse: parseClaudeOutput,
  },
  "github-copilot": {
    cmd: [
      "copilot",
      "-p",
      PROBE_PROMPT,
      "--silent",
      "--no-color",
      "--no-ask-user",
      "--no-auto-update",
      "--no-custom-instructions",
      "--disable-builtin-mcps",
    ],
    env: { COPILOT_AUTO_UPDATE: "false" },
    parse: parseCopilotOutput,
  },
  cursor: {
    cmd: [
      "cursor-agent",
      "--print",
      "--output-format",
      "json",
      "--mode",
      "ask",
      "--trust",
      PROBE_PROMPT,
    ],
    env: {},
    parse: parseCursorOutput,
  },
};

/** Env for one exec: the token under its CLI's variable, nothing else. */
export const probeEnv = (
  harnessId: TokenHarnessId,
  token: string
): Record<string, string> => ({
  ...BASE_ENV,
  ...SPECS[harnessId].env,
  [tokenEnvFor(harnessId, token)]: token,
});

/** The probe exec; `token` picks the variable left set (tokenEnvFor). */
export const probeCommand = (
  harnessId: TokenHarnessId,
  token?: string
): string[] =>
  withCleanEnv(
    SPECS[harnessId].cmd,
    token === undefined ? TOKEN_ENV[harnessId] : tokenEnvFor(harnessId, token)
  );

/** Sends the test prompt; "timeout" once `PROBE_TIMEOUT_MS` passes. */
export const runTokenProbe = async (
  container: Container,
  harnessId: TokenHarnessId,
  token: string
): Promise<ProbeOutcome | "timeout"> => {
  await runCommand(container, ["mkdir", "-p", WORKDIR]);
  const result = await runWithTimeout(
    container,
    probeCommand(harnessId, token),
    {
      env: probeEnv(harnessId, token),
      cwd: WORKDIR,
      timeoutMs: PROBE_TIMEOUT_MS,
    }
  );
  if (result.timedOut) {
    return "timeout";
  }
  return SPECS[harnessId].parse(result.stdout, result.stderr, result.exitCode);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const MAX_FIELD_LENGTH = 320;

const field = (value: unknown): string | undefined =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_FIELD_LENGTH
    ? value
    : undefined;

/** `cursor-agent status --format json`: the account email, if it says. */
export const parseCursorStatus = (stdout: string): Account | undefined => {
  try {
    const status: unknown = JSON.parse(stdout.trim());
    if (!isRecord(status) || status.isAuthenticated !== true) {
      return;
    }
    const user = isRecord(status.user) ? status.user : {};
    const email =
      field(status.email) ?? field(status.userEmail) ?? field(user.email);
    return email ? { email } : undefined;
  } catch {
    // Not JSON: no account to show.
  }
};

/** The account label the CLI exposes, where it has one (Cursor only). */
export const readCliAccount = async (
  container: Container,
  harnessId: TokenHarnessId,
  token: string
): Promise<Account | undefined> => {
  if (harnessId !== "cursor") {
    return;
  }
  const result = await runWithTimeout(
    container,
    withCleanEnv(
      ["cursor-agent", "status", "--format", "json"],
      TOKEN_ENV[harnessId]
    ),
    {
      env: probeEnv(harnessId, token),
      cwd: AGENT_HOME,
      timeoutMs: STATUS_TIMEOUT_MS,
    }
  );
  return result.timedOut ? undefined : parseCursorStatus(result.stdout);
};

export type GitHubCheck =
  | { kind: "ok"; account: Account }
  | { kind: "invalid" }
  | { kind: "unknown" };

const GITHUB_USER_URL = "https://api.github.com/user";
const GITHUB_TIMEOUT_MS = 10_000;
const HTTP_UNAUTHORIZED = 401;

/**
 * Who a GitHub token belongs to (`GET /user`, which any valid token may
 * call). 401 = the token is invalid; anything else is inconclusive.
 */
export const checkGitHubToken = async (token: string): Promise<GitHubCheck> => {
  try {
    const response = await fetch(GITHUB_USER_URL, {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "user-agent": "handoff-harness-runtime",
        "x-github-api-version": "2022-11-28",
      },
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
    if (response.status === HTTP_UNAUTHORIZED) {
      return { kind: "invalid" };
    }
    if (!response.ok) {
      return { kind: "unknown" };
    }
    const user: unknown = await response.json();
    if (!isRecord(user)) {
      return { kind: "unknown" };
    }
    return {
      kind: "ok",
      account: { label: field(user.login), email: field(user.email) },
    };
  } catch {
    return { kind: "unknown" };
  }
};
