/**
 * Claude `claude setup-token` driven through a PTY (bundle 2.1.329): the
 * same sign-in screens as `claude auth login` (authorize URL, paste
 * `<code>#<state>`), but it ends by printing a 1-year, inference-only OAuth
 * token instead of writing a login to disk. We capture that token, encrypt
 * it into `UserVault` and inject it as `CLAUDE_CODE_OAUTH_TOKEN` into every
 * task container (docs/harness-auth-plan.md, "Single-token model"). It never
 * refreshes, so parallel containers can't log each other out.
 */
import { OutputBuffer, pump, runCommand } from "./container.ts";
import { CONFLICTING_ENV, extractSetupToken } from "./tokens.ts";

const LOGIN_HOME = "/home/claude";
const PTY_SIZE = { cols: 500, rows: 50 } as const;
const PASTE_SUBMIT_DELAY_MS = 300;
const URL_TIMEOUT_MS = 45_000;
const VERIFY_TIMEOUT_MS = 60_000;

const CLAUDE_ENV = {
  HOME: LOGIN_HOME,
  CLAUDE_CONFIG_DIR: `${LOGIN_HOME}/.claude`,
  TERM: "xterm-256color",
  CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN: "1",
  DISABLE_AUTOUPDATER: "1",
};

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

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** One `claude setup-token` process in a PTY. State/PKCE live in it. */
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
      throw new Error("claude setup-token has no stdin.");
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
    await runCommand(container, ["mkdir", "-p", `${LOGIN_HOME}/.claude`]);
    const process = await container.exec(
      withCleanEnv(["claude", "setup-token"]),
      { pty: PTY_SIZE, env: CLAUDE_ENV, stdin: "pipe", cwd: LOGIN_HOME }
    );
    const output = new OutputBuffer();
    pump(process.stdout, output).catch(() => undefined);
    const url = await output.wait(extractAuthorizeUrl, URL_TIMEOUT_MS);
    if (!url) {
      process.kill();
      throw new Error("claude setup-token printed no authorize URL.");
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
