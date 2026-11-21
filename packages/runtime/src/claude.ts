/**
 * Claude `claude setup-token` driven through a PTY (bundle 2.1.330): the
 * same sign-in screens as `claude auth login` (authorize URL, paste
 * `<code>#<state>`), but it ends by printing a 1-year, inference-only OAuth
 * token instead of writing a login to disk. We capture that token, encrypt
 * it into `UserVault` and inject it as `CLAUDE_CODE_OAUTH_TOKEN` into every
 * task container (docs/harness-auth-plan.md, "Single-token model"). It never
 * refreshes, so parallel containers can't log each other out.
 */
import { OutputBuffer, pump, runCommand } from "./container.ts";
import { CONFLICTING_ENV, extractSetupToken } from "./tokens.ts";
import type { LoginMode } from "./types.ts";

const LOGIN_HOME = "/home/claude";
const PTY_SIZE = { cols: 500, rows: 50 } as const;
const PASTE_SUBMIT_DELAY_MS = 300;
const URL_TIMEOUT_MS = 45_000;
const VERIFY_TIMEOUT_MS = 60_000;
const CREDENTIALS_WAIT_TRIES = 10;
const CREDENTIALS_WAIT_MS = 500;

const claudeEnv = (configDir: string) => ({
  HOME: LOGIN_HOME,
  CLAUDE_CONFIG_DIR: configDir,
  TERM: "xterm-256color",
  CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN: "1",
  DISABLE_AUTOUPDATER: "1",
});

/**
 * The login command per mode. `remote-control` runs the full claude.ai
 * login (`claude auth login --claudeai`, same authorize URL + pasted
 * `<code>#<state>` screens, bundle 2.1.330) in a throwaway config dir and
 * ends by writing `.credentials.json` there instead of printing a token.
 */
export const loginCommand = (mode: LoginMode): string[] =>
  mode === "remote-control"
    ? ["claude", "auth", "login", "--claudeai"]
    : ["claude", "setup-token"];

/**
 * Prefixes a command with `env -u` for every conflicting credential var,
 * except `keep` (the one var a run injects on purpose).
 */
export const withCleanEnv = (cmd: string[], keep?: string): string[] => [
  "env",
  ...CONFLICTING_ENV.filter((name) => name !== keep).flatMap((name) => [
    "-u",
    name,
  ]),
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
const LOGIN_SUCCESSFUL = /Login successful/u;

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
  | { kind: "ok"; token: string }
  | { kind: "incomplete" }
  | { kind: "rejected"; reason: string }
  | { kind: "timeout" };

/**
 * Reads what the CLI printed after a paste; undefined = still working.
 * The token is only ever returned here, never logged.
 */
export const classifyPasteOutput = (
  output: string,
  exited: boolean
): PasteOutcome | undefined => {
  const token = extractSetupToken(output);
  if (token) {
    return { kind: "ok", token };
  }
  // Ink places words with cursor moves: keep them apart.
  const text = output.replace(ANSI, " ");
  if (INCOMPLETE_CODE.test(text)) {
    return { kind: "incomplete" };
  }
  const reason = LOGIN_FAILED.exec(text)?.groups?.reason?.trim();
  if (reason) {
    return { kind: "rejected", reason };
  }
  return exited ? { kind: "rejected", reason: "Login exited." } : undefined;
};

export type AuthLoginOutcome =
  | { kind: "done" }
  | { kind: "incomplete" }
  | { kind: "rejected"; reason: string }
  | { kind: "timeout" };

/**
 * `claude auth login` after a paste; undefined = still working. `done`
 * means it said so or exited without an error: the credentials file it
 * wrote is the real verdict (`parseClaudeCredentials`).
 */
export const classifyAuthLoginOutput = (
  output: string,
  exited: boolean
): AuthLoginOutcome | undefined => {
  const text = output.replace(ANSI, " ");
  if (INCOMPLETE_CODE.test(text)) {
    return { kind: "incomplete" };
  }
  const reason = LOGIN_FAILED.exec(text)?.groups?.reason?.trim();
  if (reason) {
    return { kind: "rejected", reason };
  }
  if (LOGIN_SUCCESSFUL.test(text) || exited) {
    return { kind: "done" };
  }
};

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One `claude setup-token` (or, for Remote Control, `claude auth login`)
 * process in a PTY. State/PKCE live in it.
 */
export class ClaudeLogin {
  readonly authorizeUrl: string;
  private readonly configDir: string;
  private readonly container: Container;
  private readonly process: ExecProcess;
  private readonly output: OutputBuffer;
  private readonly writer: WritableStreamDefaultWriter<Uint8Array>;

  private constructor(
    spawned: { container: Container; configDir: string; process: ExecProcess },
    output: OutputBuffer,
    authorizeUrl: string
  ) {
    const { process } = spawned;
    if (!process.stdin) {
      throw new Error("claude login has no stdin.");
    }
    this.container = spawned.container;
    this.configDir = spawned.configDir;
    this.process = process;
    this.output = output;
    this.authorizeUrl = authorizeUrl;
    this.writer = process.stdin.getWriter();
  }

  get alive(): boolean {
    return !this.output.isClosed;
  }

  static async spawn(
    container: Container,
    mode: LoginMode = "setup-token"
  ): Promise<ClaudeLogin> {
    // The full login writes credentials to disk: a fresh dir per process.
    const configDir =
      mode === "remote-control"
        ? `${LOGIN_HOME}/rc-${crypto.randomUUID()}`
        : `${LOGIN_HOME}/.claude`;
    await runCommand(container, ["mkdir", "-p", "-m", "700", configDir]);
    const process = await container.exec(withCleanEnv(loginCommand(mode)), {
      pty: PTY_SIZE,
      env: claudeEnv(configDir),
      stdin: "pipe",
      cwd: LOGIN_HOME,
    });
    const output = new OutputBuffer();
    pump(process.stdout, output).catch(() => undefined);
    const url = await output.wait(extractAuthorizeUrl, URL_TIMEOUT_MS);
    if (!url) {
      process.kill();
      throw new Error("claude login printed no authorize URL.");
    }
    return new ClaudeLogin({ container, configDir, process }, output, url);
  }

  /** Pastes `<code>#<state>` into the same PTY and waits for the verdict. */
  async submit(code: string): Promise<PasteOutcome> {
    await this.paste(code);
    const outcome = await this.output.wait(
      (text) => classifyPasteOutput(text, this.output.isClosed),
      VERIFY_TIMEOUT_MS
    );
    return (
      outcome ??
      classifyPasteOutput(this.output.recent(), true) ?? { kind: "timeout" }
    );
  }

  /** `claude auth login`: pastes the code and waits for its verdict. */
  async submitAuthLogin(code: string): Promise<AuthLoginOutcome> {
    await this.paste(code);
    const outcome = await this.output.wait(
      (text) => classifyAuthLoginOutput(text, this.output.isClosed),
      VERIFY_TIMEOUT_MS
    );
    return outcome ?? { kind: "timeout" };
  }

  /**
   * The `.credentials.json` `claude auth login` wrote (raw; never logged),
   * then deletes the throwaway config dir. Empty when there is none.
   */
  async takeCredentialsFile(): Promise<string> {
    const text = await this.readCredentialsFile(CREDENTIALS_WAIT_TRIES);
    await runCommand(this.container, ["rm", "-rf", this.configDir]);
    return text;
  }

  /** "Login successful" can come before the file lands: poll briefly. */
  private async readCredentialsFile(tries: number): Promise<string> {
    const read = await runCommand(this.container, [
      "sh",
      "-c",
      'cat "$1" 2>/dev/null; exit 0',
      "read",
      `${this.configDir}/.credentials.json`,
    ]);
    if (read.stdout.trim() || tries <= 1) {
      return read.stdout;
    }
    await delay(CREDENTIALS_WAIT_MS);
    return this.readCredentialsFile(tries - 1);
  }

  private async paste(code: string): Promise<void> {
    const encoder = new TextEncoder();
    this.output.mark();
    await this.writer.write(encoder.encode(code));
    await delay(PASTE_SUBMIT_DELAY_MS);
    await this.writer.write(encoder.encode("\r"));
  }

  close(): void {
    try {
      this.process.kill();
    } catch {
      // Already exited.
    }
  }
}
