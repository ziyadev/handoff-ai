/**
 * Claude Code `claude auth login` driven through a PTY (bundle 2.1.329).
 * Policy: we never read, capture or store the Claude token. The CLI writes
 * its credentials into the per-user home inside the user's container.
 */
import { OutputBuffer, pump, runCommand, runWithTimeout } from "./container.ts";
import type { ProbeOutcome } from "./probe.ts";
import { PROBE_PROMPT, PROBE_TIMEOUT_MS, parseClaudeOutput } from "./probe.ts";
import type { Account } from "./types.ts";

export const CLAUDE_HOME = "/home/claude";
const PTY_SIZE = { cols: 500, rows: 50 } as const;
const PASTE_SUBMIT_DELAY_MS = 300;
const URL_TIMEOUT_MS = 45_000;
const VERIFY_TIMEOUT_MS = 60_000;

/** Vars that would make login a no-op or take the wrong path. */
const UNSET_VARS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "BROWSER",
  "DISPLAY",
];

const CLAUDE_ENV = {
  HOME: CLAUDE_HOME,
  CLAUDE_CONFIG_DIR: `${CLAUDE_HOME}/.claude`,
  TERM: "xterm-256color",
  CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN: "1",
  DISABLE_AUTOUPDATER: "1",
};

const withCleanEnv = (cmd: string[]): string[] => [
  "env",
  ...UNSET_VARS.flatMap((name) => ["-u", name]),
  ...cmd,
];

const OSC8_URL =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: OSC 8 escapes.
  /\x1b\]8;[^;\x07\x1b]*;(?<url>https:\/\/claude\.(?:com\/cai|ai)\/oauth\/authorize\?[^\x07\x1b]+)(?:\x07|\x1b\\)/u;
const PLAIN_URL =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escapes.
  /https:\/\/claude\.(?:com\/cai|ai)\/oauth\/authorize\?[^\s\x1b\x07"']+/u;
// biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escapes.
const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/gu;
// biome-ignore lint/suspicious/noControlCharactersInRegex: strip C0/DEL.
const CONTROL_CHARS = /[\x00-\x1f\x7f]/gu;
const WHITESPACE = /\s+/gu;
const HAS_WHITESPACE = /\s/u;
const LOGIN_FAILED = /(?:Couldn't log in|OAuth error):\s*(?<reason>[^\r\n]+)/u;
const INCOMPLETE_CODE = /doesn't look like the full code/iu;
const LOGIN_OK = /Login successful/u;

export const stripAnsi = (text: string): string => text.replace(ANSI, "");

/** The authorize URL, from the OSC 8 hyperlink or the visible text. */
export const extractAuthorizeUrl = (output: string): string | undefined => {
  const osc = OSC8_URL.exec(output)?.groups?.url;
  if (osc) {
    return osc;
  }
  return PLAIN_URL.exec(stripAnsi(output).replace(WHITESPACE, ""))?.[0];
};

/** Trims, strips control chars, requires `<code>#<state>`. */
export const normalizePasteCode = (input: string): string | undefined => {
  const code = input.replace(CONTROL_CHARS, "").trim();
  const [head, tail] = code.split("#");
  return head && tail && !HAS_WHITESPACE.test(code) ? code : undefined;
};

export type PasteOutcome =
  | { kind: "ok" }
  | { kind: "incomplete" }
  | { kind: "rejected"; reason: string }
  | { kind: "timeout" };

/** Reads what the CLI printed after a paste; undefined = still working. */
export const classifyPasteOutput = (
  output: string,
  exited: boolean
): PasteOutcome | undefined => {
  const text = stripAnsi(output);
  if (LOGIN_OK.test(text)) {
    return { kind: "ok" };
  }
  if (INCOMPLETE_CODE.test(text)) {
    return { kind: "incomplete" };
  }
  const reason = LOGIN_FAILED.exec(text)?.groups?.reason?.trim();
  if (reason) {
    return { kind: "rejected", reason };
  }
  return exited ? { kind: "rejected", reason: "Login exited." } : undefined;
};

export interface ClaudeStatus {
  account?: Account;
  loggedIn: boolean;
}

/** Parses `claude auth status` JSON (`--json` is the default). */
export const parseAuthStatus = (stdout: string): ClaudeStatus => {
  try {
    const status = JSON.parse(stdout) as Record<string, unknown>;
    if (status.loggedIn !== true) {
      return { loggedIn: false };
    }
    const email = typeof status.email === "string" ? status.email : undefined;
    const plan =
      typeof status.subscriptionType === "string"
        ? status.subscriptionType
        : undefined;
    return { loggedIn: true, account: { email, plan } };
  } catch {
    return { loggedIn: false };
  }
};

export const readAuthStatus = async (
  container: Container
): Promise<ClaudeStatus> => {
  const { stdout } = await runCommand(
    container,
    withCleanEnv(["claude", "auth", "status", "--json"]),
    CLAUDE_ENV
  );
  return parseAuthStatus(stdout);
};

export const logout = async (container: Container): Promise<void> => {
  await runCommand(
    container,
    withCleanEnv(["claude", "auth", "logout"]),
    CLAUDE_ENV
  );
};

/**
 * `claude -p` for `/connection/test`: one turn, no tools, cheapest model, no
 * saved session. Runs in the user's home with the same env rules as login.
 */
const PROBE_CMD = [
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
];

/** Sends the test prompt; "timeout" once `PROBE_TIMEOUT_MS` passes. */
export const probeClaude = async (
  container: Container
): Promise<ProbeOutcome | "timeout"> => {
  const result = await runWithTimeout(container, withCleanEnv(PROBE_CMD), {
    env: CLAUDE_ENV,
    cwd: CLAUDE_HOME,
    timeoutMs: PROBE_TIMEOUT_MS,
  });
  if (result.timedOut) {
    return "timeout";
  }
  return parseClaudeOutput(result.stdout, result.stderr, result.exitCode);
};

const HOME_DIR = ".claude";
const ARCHIVE_TIMEOUT_MS = 60_000;

const withTimeout = async <T>(
  work: Promise<T>,
  process: ExecProcess,
  what: string
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      process.kill();
      reject(new Error(`${what} timed out.`));
    }, ARCHIVE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, expired]);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Packs the CLI home (`/home/claude/.claude`) as a gzipped tar, inside the
 * container. Opaque bytes: never parsed here. Undefined if there is no home.
 */
export const archiveHome = async (
  container: Container
): Promise<Uint8Array<ArrayBuffer> | undefined> => {
  const process = await container.exec(
    ["sh", "-c", `test -d ${HOME_DIR} || exit 3; tar -czf - ${HOME_DIR}`],
    { cwd: CLAUDE_HOME, stdout: "pipe", stderr: "ignore" }
  );
  const output = await withTimeout(process.output(), process, "Archiving");
  if (output.exitCode === 3) {
    return;
  }
  if (output.exitCode !== 0 || output.stdout.byteLength === 0) {
    throw new Error(`tar exited ${output.exitCode}.`);
  }
  return new Uint8Array(output.stdout);
};

/** Unpacks an `archiveHome` archive into `/home/claude` of a fresh container. */
export const restoreHome = async (
  container: Container,
  archive: Uint8Array<ArrayBuffer>
): Promise<void> => {
  const stdin = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(archive);
      controller.close();
    },
  });
  const process = await container.exec(
    ["sh", "-c", `mkdir -p ${CLAUDE_HOME} && tar -xzf - -C ${CLAUDE_HOME}`],
    { stdin, stdout: "ignore", stderr: "ignore" }
  );
  const exitCode = await withTimeout(process.exitCode, process, "Restoring");
  if (exitCode !== 0) {
    throw new Error(`tar exited ${exitCode}.`);
  }
};

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** One `claude auth login` process in a PTY. State/PKCE live in it. */
export class ClaudeLogin {
  readonly authorizeUrl: string;
  private readonly process: ExecProcess;
  private readonly output: OutputBuffer;
  private readonly writer: WritableStreamDefaultWriter<Uint8Array>;

  private constructor(
    process: ExecProcess,
    output: OutputBuffer,
    authorizeUrl: string
  ) {
    if (!process.stdin) {
      throw new Error("claude auth login has no stdin.");
    }
    this.process = process;
    this.output = output;
    this.authorizeUrl = authorizeUrl;
    this.writer = process.stdin.getWriter();
  }

  get alive(): boolean {
    return !this.output.isClosed;
  }

  static async spawn(container: Container): Promise<ClaudeLogin> {
    await runCommand(container, ["mkdir", "-p", `${CLAUDE_HOME}/.claude`]);
    const process = await container.exec(
      withCleanEnv(["claude", "auth", "login", "--claudeai"]),
      { pty: PTY_SIZE, env: CLAUDE_ENV, stdin: "pipe" }
    );
    const output = new OutputBuffer();
    pump(process.stdout, output).catch(() => undefined);
    const url = await output.wait(extractAuthorizeUrl, URL_TIMEOUT_MS);
    if (!url) {
      process.kill();
      throw new Error("claude auth login printed no authorize URL.");
    }
    return new ClaudeLogin(process, output, url);
  }

  /** Pastes `<code>#<state>` into the same PTY and waits for the verdict. */
  async submit(code: string): Promise<PasteOutcome> {
    const encoder = new TextEncoder();
    this.output.mark();
    await this.writer.write(encoder.encode(code));
    await delay(PASTE_SUBMIT_DELAY_MS);
    await this.writer.write(encoder.encode("\r"));
    const outcome = await this.output.wait(
      (text) => classifyPasteOutput(text, this.output.isClosed),
      VERIFY_TIMEOUT_MS
    );
    return (
      outcome ??
      classifyPasteOutput(this.output.recent(), true) ?? { kind: "timeout" }
    );
  }

  close(): void {
    try {
      this.process.kill();
    } catch {
      // Already exited.
    }
  }
}
