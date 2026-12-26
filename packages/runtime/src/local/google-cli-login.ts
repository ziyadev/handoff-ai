/**
 * Signs a Google CLI in from Settings > AI subscription, with the CLI's own
 * sign-in (its Google OAuth; nothing is stored by Handoff):
 *
 * - Antigravity CLI: `agy login` opens the browser on Google's sign-in page
 *   (a localhost callback) and prints the URL too; it works without a
 *   terminal. Done when `agy login --status` exits 0.
 * - Gemini CLI: there is no `gemini login`; its sign-in runs inside the
 *   interactive UI, or over ACP (`gemini --acp`, Agent Client Protocol on
 *   stdio): `initialize`, then `authenticate` with `oauth-personal` opens
 *   the browser (localhost callback), saves `~/.gemini/oauth_creds.json`
 *   and selects Google sign-in in its settings. Without a browser (Linux
 *   with no display) it prints the URL and reads the authorization code
 *   from stdin instead.
 *
 * Either way the sign-in page's URL is picked from the CLI's output (shown
 * as "Open sign-in page"), and a pasted code goes to its stdin.
 */
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { spawn as nodeSpawn } from "node:child_process";

export type CliLoginStatus = "pending" | "done" | "error";

export interface CliLoginView {
  message?: string;
  /** The CLI waits for an authorization code pasted from the browser. */
  needsCode: boolean;
  /** While it runs: the last line it printed (an install's progress). */
  progress?: string;
  status: CliLoginStatus;
  /** Google's sign-in page, when the CLI printed it. */
  url?: string;
}

export interface CliLogin {
  cancel: () => void;
  /** Settles when the sign-in is done, failed or cancelled. */
  finished: Promise<void>;
  submitCode: (code: string) => void;
  view: () => CliLoginView;
}

/** What a stdout line means: done, failed, or nothing (undefined). */
export type LineOutcome = "done" | { error: string } | undefined;

export interface CliLoginSpec {
  args: string[];
  cwd: string;
  env: Record<string, string>;
  /** Lines written to stdin at the start (the ACP requests). */
  input?: string[];
  /** Reads one stdout line (the ACP responses). */
  onLine?: (line: string) => LineOutcome;
  platform?: NodeJS.Platform;
  /** Windows: `args` is cmd.exe's command line, passed as is. */
  verbatim?: boolean;
  /** How often `signedIn` is checked while it runs; false: only at the end. */
  pollMs?: number | false;
  /** Spawned as is, never through a shell (a Windows `.cmd`: `hostLaunch`). */
  program: string;
  /** Whether the CLI is signed in now (polled; the source of truth). */
  signedIn: () => Promise<boolean>;
  /** Tests: spawns the CLI. */
  spawn?: (
    program: string,
    args: string[],
    options: SpawnOptions
  ) => ChildProcess;
  /** What runs, for its messages (default a sign-in). */
  task?: "sign-in" | "install";
  timeoutMs?: number;
}

const POLL_MS = 2000;
const TIMEOUT_MS = 10 * 60 * 1000;
const MAX_OUTPUT = 64 * 1024;

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
/** CSI, OSC and charset escapes. */
const ANSI = new RegExp(
  `${ESC}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${BEL}]*${BEL}|[()][0-9A-Za-z])`,
  "gu"
);
const GOOGLE_URL = /https:\/\/accounts\.google\.com\/[^\s"'<>`]+/u;
const CODE_PROMPT = /authori[sz]ation code/iu;
const LINE_BREAK = /\r?\n/u;
const NOISE =
  /^(?:waiting|opening|if the browser|please visit|skipping|project hooks)/iu;

/** Terminal escapes out (the CLIs draw on stdout even without a TTY). */
export const stripAnsi = (text: string): string => text.replace(ANSI, "");

/** Google's sign-in URL in a CLI's output, if it printed one. */
export const signInUrl = (text: string): string | undefined =>
  GOOGLE_URL.exec(stripAnsi(text))?.[0];

/** Whether the CLI asks for the code from the browser's last page. */
export const asksForCode = (text: string): boolean =>
  CODE_PROMPT.test(stripAnsi(text));

/** The last line of output worth showing when a sign-in fails. */
export const lastMessage = (text: string): string | undefined =>
  stripAnsi(text)
    .split(LINE_BREAK)
    .map((line) => line.trim())
    .filter((line) => line && !NOISE.test(line) && !line.startsWith("https://"))
    .at(-1);

/** Stops the CLI and anything it started (Windows: the whole tree). */
const stop = (child: ChildProcess, platform: NodeJS.Platform): void => {
  if (child.exitCode !== null || child.killed) {
    return;
  }
  if (platform === "win32" && child.pid) {
    nodeSpawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    }).once("error", () => undefined);
    return;
  }
  child.kill();
};

/** Runs a CLI's sign-in until it is signed in, fails or times out. */
const WORDS = {
  "sign-in": {
    done: "Signed in",
    early: "The sign-in closed before it finished. Try again.",
    stopped: "The sign-in stopped",
    slow: "The sign-in took too long. Try again.",
    start: "Couldn't start the sign-in",
    cancelled: "Sign-in cancelled",
  },
  install: {
    done: "Installed",
    early: "The installer finished, but the CLI isn't where it said.",
    stopped: "The installer stopped",
    slow: "The install took too long. Try again.",
    start: "Couldn't start the installer",
    cancelled: "Install cancelled",
  },
} as const;

export const startCliLogin = (spec: CliLoginSpec): CliLogin => {
  const platform = spec.platform ?? process.platform;
  const words = WORDS[spec.task ?? "sign-in"];
  const state: CliLoginView = { status: "pending", needsCode: false };
  let output = "";
  let pending = "";
  let settle: () => void = () => undefined;
  const finished = new Promise<void>((resolve) => {
    settle = resolve;
  });

  const child = (spec.spawn ?? nodeSpawn)(spec.program, spec.args, {
    cwd: spec.cwd,
    env: spec.env,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    windowsVerbatimArguments: spec.verbatim ?? false,
  });

  const finish = (status: "done" | "error", message?: string): void => {
    if (state.status !== "pending") {
      return;
    }
    state.status = status;
    state.needsCode = false;
    if (message) {
      state.message = message;
    }
    clearInterval(poller);
    clearTimeout(timer);
    stop(child, platform);
    settle();
  };

  const check = async (): Promise<boolean> => {
    const signedIn = await spec.signedIn().catch(() => false);
    if (signedIn) {
      finish("done", words.done);
    }
    return signedIn;
  };

  const read = (chunk: Buffer): void => {
    const text = chunk.toString("utf8");
    if (output.length < MAX_OUTPUT) {
      output += text;
    }
    state.url ??= signInUrl(output);
    if (asksForCode(text)) {
      state.needsCode = true;
    }
  };

  const readLines = (chunk: Buffer): void => {
    read(chunk);
    if (!spec.onLine) {
      return;
    }
    pending += chunk.toString("utf8");
    const lines = pending.split(LINE_BREAK);
    pending = lines.pop() ?? "";
    for (const line of lines) {
      const outcome = spec.onLine(stripAnsi(line).trim());
      if (outcome === "done") {
        finish("done", words.done);
      } else if (outcome) {
        finish("error", outcome.error);
      }
    }
  };

  child.stdout?.on("data", readLines);
  child.stderr?.on("data", read);
  child.stdin?.on("error", () => undefined);
  for (const line of spec.input ?? []) {
    child.stdin?.write(`${line}\n`);
  }
  child.once("error", (error) => {
    finish("error", `${words.start}: ${error.message}`);
  });
  child.once("close", (code) => {
    if (state.status !== "pending") {
      return;
    }
    check()
      .then((signedIn) => {
        if (!signedIn) {
          finish(
            "error",
            code === 0
              ? words.early
              : (lastMessage(output) ?? `${words.stopped} (exit ${code}).`)
          );
        }
      })
      .catch(() => undefined);
  });

  const pollMs = spec.pollMs ?? POLL_MS;
  const poller =
    pollMs === false
      ? undefined
      : setInterval(() => {
          check().catch(() => undefined);
        }, pollMs);
  const timer = setTimeout(() => {
    finish("error", words.slow);
  }, spec.timeoutMs ?? TIMEOUT_MS);

  return {
    view: () => {
      const progress =
        state.status === "pending" ? lastMessage(output) : undefined;
      return { ...state, ...(progress ? { progress } : {}) };
    },
    finished,
    submitCode: (code) => {
      if (state.status === "pending") {
        state.needsCode = false;
        child.stdin?.write(`${code.trim()}\n`);
      }
    },
    cancel: () => finish("error", words.cancelled),
  };
};

export interface CliInstallSpec {
  /** The installer's command for the script at `path`. */
  command: (path: string) => { args: string[]; program: string };
  cwd: string;
  env: Record<string, string>;
  /** Whether the CLI is installed now (checked when the installer ends). */
  installed: () => boolean;
  platform?: NodeJS.Platform;
  /** The installer script's local path (downloaded, or a test's stand-in). */
  script: () => Promise<string>;
  /** Tests: spawns the installer. */
  spawn?: CliLoginSpec["spawn"];
  timeoutMs?: number;
}

/**
 * Runs a CLI's official installer script: fetch it, run it, done when it
 * exits and the CLI is there. Same view as a sign-in (its progress is the
 * installer's last line).
 */
export const startCliInstall = (spec: CliInstallSpec): CliLogin => {
  let run: CliLogin | undefined;
  let failed: CliLoginView | undefined;
  const preparing: CliLoginView = {
    status: "pending",
    needsCode: false,
    progress: "Downloading Google's installer…",
  };
  const finished = Promise.resolve()
    .then(() => spec.script())
    .then(async (path) => {
      if (failed) {
        return;
      }
      const { program, args } = spec.command(path);
      run = startCliLogin({
        program,
        args,
        cwd: spec.cwd,
        env: spec.env,
        pollMs: false,
        task: "install",
        signedIn: () => Promise.resolve(spec.installed()),
        ...(spec.platform ? { platform: spec.platform } : {}),
        ...(spec.spawn ? { spawn: spec.spawn } : {}),
        ...(spec.timeoutMs ? { timeoutMs: spec.timeoutMs } : {}),
      });
      await run.finished;
    })
    .catch((error: unknown) => {
      failed ??= {
        status: "error",
        needsCode: false,
        message: `Couldn't download the installer: ${error instanceof Error ? error.message : String(error)}`,
      };
    });
  return {
    view: () => failed ?? run?.view() ?? { ...preparing },
    finished,
    submitCode: () => undefined,
    cancel: () => {
      if (run) {
        run.cancel();
        return;
      }
      failed ??= {
        status: "error",
        needsCode: false,
        message: "Install cancelled",
      };
    },
  };
};

// ---- Gemini CLI over ACP -------------------------------------------------------

const ACP_INITIALIZE = 1;
const ACP_AUTHENTICATE = 2;

/** The ACP requests that start Gemini CLI's Google sign-in. */
export const GEMINI_ACP_LOGIN = [
  JSON.stringify({
    jsonrpc: "2.0",
    id: ACP_INITIALIZE,
    method: "initialize",
    params: { protocolVersion: 1, clientCapabilities: {} },
  }),
  JSON.stringify({
    jsonrpc: "2.0",
    id: ACP_AUTHENTICATE,
    method: "authenticate",
    params: { methodId: "oauth-personal" },
  }),
];

/** Gemini CLI's answer to the `authenticate` request, when this is it. */
export const geminiAcpOutcome = (line: string): LineOutcome => {
  const start = line.indexOf("{");
  if (start < 0) {
    return;
  }
  let message: unknown;
  try {
    message = JSON.parse(line.slice(start));
  } catch {
    return;
  }
  if (
    !(
      typeof message === "object" &&
      message !== null &&
      "id" in message &&
      message.id === ACP_AUTHENTICATE
    )
  ) {
    return;
  }
  if ("error" in message) {
    const error = message.error as { message?: unknown } | null;
    return {
      error:
        typeof error?.message === "string" && error.message
          ? error.message
          : "Gemini CLI couldn't sign in.",
    };
  }
  return "result" in message ? "done" : undefined;
};
