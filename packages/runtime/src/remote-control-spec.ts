/**
 * Pure pieces of "Continue in Claude" (Claude Code Remote Control) for a
 * worker session (`session.ts`): the full claude.ai login's credentials,
 * the config seeding the interactive CLI needs, the tmux commands, and the
 * session URL the CLI writes to its transcript. No Workers APIs, so tests
 * import it.
 *
 * Verified against Claude Code 2.1.330:
 * - `claude --resume <id> --remote-control <name>` continues a `claude -p`
 *   conversation; after `/exit`, `claude -p --resume <id>` sees what was
 *   said remotely.
 * - It needs the full-scope claude.ai login in `$CLAUDE_CONFIG_DIR/
 *   .credentials.json` (`claudeAiOauth`); a `setup-token` token is refused,
 *   and CLAUDE_CODE_OAUTH_TOKEN / ANTHROPIC_* would override the login, so
 *   they are unset for this process.
 * - A new cwd shows a trust prompt that hangs: `.claude.json` is seeded.
 * - The session URL lands in the transcript as a
 *   `{"type":"system","subtype":"bridge_status","url":...}` line.
 */
import { withCleanEnv } from "./claude.ts";
import type { Parsed } from "./repo-prep-spec.ts";
import { AGENT_HOME, WORKDIR } from "./repo-prep-spec.ts";
import { isToken, parseRunnerRef } from "./run-spec.ts";
import { parseHistorySeed } from "./transcript-spec.ts";
import type { Owner } from "./types.ts";

export const CLAUDE_CONFIG_DIR = `${AGENT_HOME}/.claude`;
export const CREDENTIALS_FILE = `${CLAUDE_CONFIG_DIR}/.credentials.json`;
export const CLAUDE_JSON_FILE = `${CLAUDE_CONFIG_DIR}/.claude.json`;
export const SETTINGS_FILE = `${CLAUDE_CONFIG_DIR}/settings.json`;
/** Touched right before launch: transcripts newer than it are this run's. */
export const LAUNCH_MARKER = "/tmp/handoff-rc-launch";
export const RC_TMUX_SESSION = "handoff-rc";

/** The scope Remote Control sessions need (setup-token tokens lack it). */
export const REMOTE_CONTROL_SCOPE = "user:sessions:claude_code";

const MAX_NAME_LENGTH = 80;
const MAX_URL_LENGTH = 2048;
const DEFAULT_NAME = "Handoff worker";
const CLI_SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/u;
const MAX_USER_ID_LENGTH = 256;
// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/gu;
// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point.
const HAS_CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/u;
const SPACES = /\s+/gu;

// --- Requests ---------------------------------------------------------------------

export interface RemoteControlStartInput extends Owner {
  /** Whose full claude.ai login (vault) the Remote Control process uses. */
  driverUserId: string;
  /** Fresh installation token (the end of Remote Control pushes with it). */
  gitToken?: string;
  /** Session history summary, for a conversation that must start over. */
  historySeed?: string;
  /** Shown in the claude.ai session list. */
  name: string;
  runnerName: string;
  sessionId: string;
}

export interface RemoteControlStopInput extends Owner {
  /** Fresh installation token for the push after Remote Control. */
  gitToken?: string;
  runnerName: string;
  sessionId: string;
}

const optionalGitToken = (
  value: unknown
): { ok: true; value?: string } | { ok: false } => {
  if (value === undefined || value === null || value === "") {
    return { ok: true };
  }
  return isToken(value) ? { ok: true, value } : { ok: false };
};

/** One line, no control characters, at most 80 characters. */
export const remoteControlName = (raw: unknown): string => {
  const text =
    typeof raw === "string"
      ? raw.replace(CONTROL_CHARS, " ").replace(SPACES, " ").trim()
      : "";
  return (text || DEFAULT_NAME).slice(0, MAX_NAME_LENGTH).trim();
};

/** Validates a `POST /run/remote-control/start` body. */
export const parseRemoteControlStart = (
  body: unknown
): Parsed<RemoteControlStartInput> => {
  const ref = parseRunnerRef(body);
  if (!ref.ok) {
    return ref;
  }
  const { driverUserId, name, gitToken, historySeed } = body as Record<
    string,
    unknown
  >;
  const seed = parseHistorySeed(historySeed);
  const validDriver =
    typeof driverUserId === "string" &&
    driverUserId.length > 0 &&
    driverUserId.length <= MAX_USER_ID_LENGTH &&
    !HAS_CONTROL_CHARS.test(driverUserId);
  if (!validDriver) {
    return { ok: false, message: "Invalid driverUserId." };
  }
  const token = optionalGitToken(gitToken);
  if (!token.ok) {
    return { ok: false, message: "Invalid gitToken." };
  }
  return {
    ok: true,
    value: {
      ...ref.value,
      driverUserId,
      name: remoteControlName(name),
      ...(token.value ? { gitToken: token.value } : {}),
      ...(seed ? { historySeed: seed } : {}),
    },
  };
};

/** Validates a `POST /run/remote-control/stop` body. */
export const parseRemoteControlStop = (
  body: unknown
): Parsed<RemoteControlStopInput> => {
  const ref = parseRunnerRef(body);
  if (!ref.ok) {
    return ref;
  }
  const token = optionalGitToken((body as Record<string, unknown>).gitToken);
  if (!token.ok) {
    return { ok: false, message: "Invalid gitToken." };
  }
  return {
    ok: true,
    value: { ...ref.value, ...(token.value ? { gitToken: token.value } : {}) },
  };
};

// --- Credentials ------------------------------------------------------------------

/** What the vault and Convex may know about a login (never the tokens). */
export interface RemoteControlMeta {
  /** Refresh token expiry (ms since epoch), when the CLI recorded one. */
  expiresAt?: number;
  subscriptionType?: string;
}

export type CredentialsCheck =
  | { ok: true; meta: RemoteControlMeta; plaintext: string }
  | { ok: false; reason: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    // Not JSON: callers treat it as missing.
  }
};

const finite = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/**
 * Checks a `claudeAiOauth` object (tokens present, full scope) and returns
 * it as the vault's plaintext. Error reasons never quote token values.
 */
export const checkClaudeAiOauth = (oauth: unknown): CredentialsCheck => {
  if (!isRecord(oauth)) {
    return { ok: false, reason: "No claude.ai login was written." };
  }
  const { accessToken, refreshToken, scopes, subscriptionType } = oauth;
  if (
    typeof accessToken !== "string" ||
    accessToken.length === 0 ||
    typeof refreshToken !== "string" ||
    refreshToken.length === 0
  ) {
    return { ok: false, reason: "The claude.ai login has no tokens." };
  }
  if (
    Array.isArray(scopes) &&
    !scopes.some((scope) => scope === REMOTE_CONTROL_SCOPE)
  ) {
    return {
      ok: false,
      reason: "This login can't start Remote Control sessions.",
    };
  }
  const expiresAt = finite(oauth.refreshTokenExpiresAt);
  const meta: RemoteControlMeta = {
    ...(expiresAt === undefined ? {} : { expiresAt }),
    ...(typeof subscriptionType === "string" && subscriptionType.length > 0
      ? { subscriptionType: subscriptionType.slice(0, 64) }
      : {}),
  };
  return { ok: true, meta, plaintext: JSON.stringify(oauth) };
};

/** The token values in a vault plaintext, for scrubbing output. */
export const credentialSecrets = (plaintext: string): string[] => {
  const oauth = parseJson(plaintext);
  if (!isRecord(oauth)) {
    return [];
  }
  return [oauth.accessToken, oauth.refreshToken].filter(
    (value): value is string => typeof value === "string" && value.length > 0
  );
};

/**
 * What reading the login back at the end of a Remote Control run found:
 * `unread` (the container is gone or the file couldn't be read), the same
 * login as last synced, or one the CLI rotated, with whether the vault
 * took it (`saved`; a newer login or a disconnect meanwhile also counts).
 */
export type LoginReadBack =
  | { kind: "unread" }
  | { kind: "unchanged" }
  | { kind: "rotated"; saved: boolean };

/**
 * Whether the vault's copy of the login is dead after a run. Only a
 * rotation the vault never got kills it (the CLI threw the old refresh
 * token away). An unreadable file is not a loss: the vault holds what was
 * synced on every tick, and if that copy really is stale the next refresh
 * fails and marks the login for a reconnect then.
 */
export const loginLostAfterRun = (readBack: LoginReadBack): boolean =>
  readBack.kind === "rotated" && !readBack.saved;

/** `$CLAUDE_CONFIG_DIR/.credentials.json` as the CLI writes it. */
export const parseClaudeCredentials = (fileText: string): CredentialsCheck => {
  const json = parseJson(fileText);
  return checkClaudeAiOauth(isRecord(json) ? json.claudeAiOauth : undefined);
};

/** The vault plaintext (a `claudeAiOauth` object) as a credentials file. */
export const credentialsFileContent = (plaintext: string): string =>
  JSON.stringify({ claudeAiOauth: JSON.parse(plaintext) as unknown });

/**
 * The credentials the CLI left behind, if they changed (refresh tokens
 * rotate). Undefined = nothing to write back (same, missing or broken).
 */
export const refreshedCredentials = (
  original: string,
  fileText: string
): { meta: RemoteControlMeta; plaintext: string } | undefined => {
  const check = parseClaudeCredentials(fileText);
  if (!check.ok) {
    return;
  }
  const before = parseJson(original);
  const after = parseJson(check.plaintext);
  const same =
    isRecord(before) &&
    isRecord(after) &&
    before.accessToken === after.accessToken &&
    before.refreshToken === after.refreshToken &&
    before.expiresAt === after.expiresAt;
  return same ? undefined : { meta: check.meta, plaintext: check.plaintext };
};

// --- Config seeding ---------------------------------------------------------------

const objectOf = (text: string | undefined): Record<string, unknown> => {
  const json = text ? parseJson(text) : undefined;
  return isRecord(json) ? json : {};
};

/**
 * `.claude.json` with the work tree trusted and onboarding done (the
 * interactive CLI would otherwise wait on a prompt nobody sees). Keeps
 * everything else; a broken file starts over.
 */
export const seedClaudeJson = (existing: string | undefined, cwd = WORKDIR) => {
  const config = objectOf(existing);
  const projects = isRecord(config.projects) ? config.projects : {};
  const project = isRecord(projects[cwd]) ? projects[cwd] : {};
  return JSON.stringify(
    {
      ...config,
      hasCompletedOnboarding: true,
      projects: {
        ...projects,
        [cwd]: { ...project, hasTrustDialogAccepted: true },
      },
    },
    null,
    2
  );
};

/**
 * `settings.json` with the bypass-permissions disclaimer accepted (workers
 * already run with --dangerously-skip-permissions; the interactive CLI
 * would otherwise ask first).
 */
export const seedSettingsJson = (existing: string | undefined): string =>
  JSON.stringify(
    { ...objectOf(existing), skipDangerousModePermissionPrompt: true },
    null,
    2
  );

// --- Commands ---------------------------------------------------------------------

/** Prints a file (nothing when it is missing). `$1` = path. */
export const readFileCommand = (path: string): string[] => [
  "sh",
  "-c",
  'cat "$1" 2>/dev/null; exit 0',
  "read",
  path,
];

/** Writes stdin to a file, mode 600, atomically. `$1` = path. */
export const writeFileCommand = (path: string): string[] => [
  "sh",
  "-c",
  'umask 077 && mkdir -p "$(dirname "$1")" && cat > "$1.tmp" && chmod 600 "$1.tmp" && mv "$1.tmp" "$1"',
  "write",
  path,
];

export const removeCredentialsCommand = (): string[] => [
  "rm",
  "-f",
  CREDENTIALS_FILE,
  `${CREDENTIALS_FILE}.tmp`,
];

/**
 * The transcript's size in bytes now (`$1` = CLI session id), so the URL
 * probe skips `bridge_status` lines of an earlier Remote Control run. Also
 * touches the launch marker.
 */
export const transcriptSizeCommand = (cliSessionId: string): string[] => [
  "sh",
  "-c",
  [
    `touch ${LAUNCH_MARKER}`,
    `cd ${CLAUDE_CONFIG_DIR}/projects 2>/dev/null || { echo 0; exit 0; }`,
    'cat ./*/"$1".jsonl 2>/dev/null | wc -c',
  ].join("\n"),
  "size",
  cliSessionId,
];

export const parseSize = (stdout: string): number => {
  const size = Number.parseInt(stdout.trim(), 10);
  return Number.isFinite(size) && size >= 0 ? size : 0;
};

/**
 * Prints `bridge_status` transcript lines written since the launch: the
 * resumed transcript past `$2` bytes, plus any other transcript touched
 * after the launch marker (in case the CLI started a new file).
 */
export const bridgeProbeCommand = (
  cliSessionId: string,
  offset: number
): string[] => [
  "sh",
  "-c",
  [
    `cd ${CLAUDE_CONFIG_DIR}/projects 2>/dev/null || exit 0`,
    "{",
    '  for f in ./*/"$1".jsonl; do [ -f "$f" ] && tail -c +"$(( $2 + 1 ))" "$f"; done',
    `  find . -name '*.jsonl' ! -name "$1.jsonl" -newer ${LAUNCH_MARKER} -exec cat {} + 2>/dev/null`,
    "} | grep -F '\"bridge_status\"' | tail -n 20",
    "exit 0",
  ].join("\n"),
  "bridge",
  cliSessionId,
  String(Math.max(0, Math.floor(offset))),
];

/** A Remote Control session URL (https://claude.ai/code/...). */
export const isBridgeUrl = (value: unknown): value is string => {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH) {
    return false;
  }
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.hostname === "claude.ai" &&
      url.pathname.startsWith("/code/") &&
      url.pathname.length > "/code/".length
    );
  } catch {
    return false;
  }
};

/** The newest session URL in `bridge_status` transcript lines. */
export const parseBridgeUrl = (stdout: string): string | undefined => {
  const lines = stdout.split("\n").reverse();
  for (const line of lines) {
    const event = parseJson(line.trim());
    if (
      isRecord(event) &&
      event.type === "system" &&
      event.subtype === "bridge_status" &&
      isBridgeUrl(event.url)
    ) {
      return event.url;
    }
  }
};

/** Env of the tmux server (and so of the CLI): no token vars at all. */
export const remoteControlEnv = (
  repoEnv: Record<string, string>,
  conflicting: readonly string[]
): Record<string, string> => ({
  ...Object.fromEntries(
    Object.entries(repoEnv).filter(([name]) => !conflicting.includes(name))
  ),
  HOME: AGENT_HOME,
  CLAUDE_CONFIG_DIR,
  // Root in the container: --dangerously-skip-permissions needs it.
  IS_SANDBOX: "1",
  TERM: "xterm-256color",
  DISABLE_AUTOUPDATER: "1",
});

/**
 * Starts the interactive CLI detached in tmux (argv form: no shell
 * quoting), with every credential env var unset so the claude.ai login in
 * `.credentials.json` is the one it uses. Same permission posture as `-p`.
 */
export const launchCommand = (
  cliSessionId: string | undefined,
  name: string,
  /** A new conversation's first prompt (the session history summary). */
  initialPrompt?: string
): string[] => {
  if (cliSessionId !== undefined && !CLI_SESSION_ID.test(cliSessionId)) {
    throw new Error("Invalid CLI session id.");
  }
  return [
    "tmux",
    "new-session",
    "-d",
    "-s",
    RC_TMUX_SESSION,
    "-x",
    "200",
    "-y",
    "50",
    "-c",
    WORKDIR,
    ...withCleanEnv([
      "claude",
      ...(cliSessionId ? ["--resume", cliSessionId] : []),
      "--remote-control",
      remoteControlName(name),
      "--dangerously-skip-permissions",
      ...(initialPrompt && !cliSessionId ? ["--", initialPrompt] : []),
    ]),
  ];
};

/**
 * The newest top-level transcript written since the launch (a fresh
 * Remote Control conversation): prints `<mtime> <id>.jsonl`.
 */
export const newTranscriptIdCommand = (): string[] => [
  "sh",
  "-c",
  [
    `cd ${CLAUDE_CONFIG_DIR}/projects 2>/dev/null || exit 0`,
    `find . -mindepth 2 -maxdepth 2 -name '*.jsonl' -newer ${LAUNCH_MARKER} -printf '%T@ %f\\n' 2>/dev/null | sort -n | tail -n 1`,
    "exit 0",
  ].join("\n"),
];

/** The CLI session id from `newTranscriptIdCommand` (`<mtime> <id>.jsonl`). */
export const parseTranscriptId = (stdout: string): string | undefined => {
  const file = stdout.trim().split(" ").at(-1) ?? "";
  const id = file.endsWith(".jsonl") ? file.slice(0, -".jsonl".length) : "";
  return CLI_SESSION_ID.test(id) ? id : undefined;
};

/** Exit 0 while the Remote Control process is alive. */
export const aliveCommand = (): string[] => [
  "tmux",
  "has-session",
  "-t",
  RC_TMUX_SESSION,
];

/** Types `/exit` + Enter into the CLI (the graceful way out). */
export const exitKeysCommand = (): string[] => [
  "sh",
  "-c",
  `tmux send-keys -t ${RC_TMUX_SESSION} -l /exit && sleep 0.5 && tmux send-keys -t ${RC_TMUX_SESSION} Enter`,
];

/** Ctrl+C twice (the CLI's second way out). */
export const interruptKeysCommand = (): string[] => [
  "sh",
  "-c",
  `tmux send-keys -t ${RC_TMUX_SESSION} C-c && sleep 0.5 && tmux send-keys -t ${RC_TMUX_SESSION} C-c`,
];

/** Ends tmux (and anything left in it). */
export const killCommand = (): string[] => [
  "sh",
  "-c",
  "tmux kill-server 2>/dev/null; exit 0",
];

/**
 * Kills every process left in the container (earlier `-p` turns, their MCP
 * servers, a stale tmux) except pid 1 (the keep-alive) and this script's
 * own ancestors (the exec that runs it), before the login is written.
 */
export const killStrayCommand = (): string[] => [
  "sh",
  "-c",
  [
    'keep=" 1 $$ "',
    "p=$$",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion.
    'while [ "${p:-1}" -gt 1 ]; do',
    "  p=$(awk '/^PPid:/{print $2}' /proc/\"$p\"/status 2>/dev/null)",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion.
    '  keep="$keep${p:-1} "',
    "done",
    "for d in /proc/[0-9]*; do",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion.
    '  pid="${d#/proc/}"',
    '  case "$keep" in *" $pid "*) continue ;; esac',
    '  kill -9 "$pid" 2>/dev/null',
    "done",
    "exit 0",
  ].join("\n"),
];

/** Patterns the work tree's `.git/info/exclude` gets (never committed). */
export const EXCLUDED_PATTERNS = [".credentials.json", ".claude/"] as const;

/** Adds `EXCLUDED_PATTERNS` to `.git/info/exclude` (once). */
export const gitExcludeCommand = (): string[] => [
  "sh",
  "-c",
  [
    `cd ${WORKDIR} || exit 0`,
    "[ -d .git ] || exit 0",
    "mkdir -p .git/info",
    'for p in "$@"; do grep -qxF "$p" .git/info/exclude 2>/dev/null || printf "%s\\n" "$p" >> .git/info/exclude; done',
  ].join("\n"),
  "exclude",
  ...EXCLUDED_PATTERNS,
];

/** Exit code of `scrubTokensCommand` when a token is still staged. */
export const TOKENS_STILL_STAGED = 3;

/**
 * Before a commit: tokens (one per line on stdin, never in argv) are
 * replaced with `[REDACTED]` in text files of the work tree, everything is
 * staged, then the index is checked again (binaries too): exit 3 = a token
 * is still in the staged content (do not commit). Prints the number of
 * files it rewrote. Token values never reach stdout or stderr.
 */
export const scrubTokensCommand = (): string[] => [
  "sh",
  "-c",
  [
    `cd ${WORKDIR} || exit 0`,
    "[ -d .git ] || exit 0",
    "umask 077",
    "t=$(mktemp)",
    'trap \'rm -f "$t" "$t.n"\' EXIT',
    'cat > "$t"',
    '[ -s "$t" ] || { echo 0; exit 0; }',
    'git -c core.quotePath=false grep -I -l --untracked -F -f "$t" 2>/dev/null | while IFS= read -r f; do',
    '  while IFS= read -r tok || [ -n "$tok" ]; do',
    '    [ -n "$tok" ] && sed -i "s/$tok/[REDACTED]/g" "$f"',
    '  done < "$t"',
    "  echo x",
    'done > "$t.n"',
    "git add -A >/dev/null 2>&1",
    `if git grep -q --cached -F -f "$t" 2>/dev/null; then git reset -q >/dev/null 2>&1; exit ${TOKENS_STILL_STAGED}; fi`,
    'wc -l < "$t.n"',
  ].join("\n"),
];

/** Token values safe to use as a sed pattern (the shapes the CLI writes). */
const SED_SAFE_TOKEN = /^[A-Za-z0-9_-]{16,}$/u;

/** The scrub script's stdin: sed-safe tokens, one per line. */
export const scrubInput = (tokens: readonly string[]): string =>
  [...new Set(tokens)]
    .filter((token) => SED_SAFE_TOKEN.test(token))
    .map((token) => `${token}\n`)
    .join("");

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu;

/** Emails (the CLI shows the account) become `[email]`. */
export const redactEmails = (text: string): string =>
  text.replace(EMAIL, "[email]");

/** SHA-256 hex of a credentials plaintext (what was last synced). */
export const credentialsDigest = async (plaintext: string): Promise<string> => {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(plaintext)
  );
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
};

/** The pane's last lines, for an error message when the launch fails. */
export const captureCommand = (): string[] => [
  "tmux",
  "capture-pane",
  "-p",
  "-t",
  RC_TMUX_SESSION,
  "-S",
  "-30",
];
