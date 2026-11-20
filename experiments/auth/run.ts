/**
 * Auth experiments: run the unmodified CLIs in throwaway containers (the
 * Handoff harness image), one copy of the login per container, and print only
 * derived facts (pass/fail, redacted error text, short file hashes, token
 * timestamps). Never prints a token or a credential file.
 *
 *   bun experiments/auth/run.ts codex  <dir>...   # each dir = a CODEX_HOME
 *   bun experiments/auth/run.ts claude <dir>...   # each dir = a HOME with .claude/
 *   bun experiments/auth/run.ts claude-status <dir>...
 *   bun experiments/auth/run.ts inspect <dir>...  # token facts, no CLI
 *
 * Several dirs run in parallel (one container each). PROMPT overrides the
 * prompt; IMAGE overrides the image; DELAY_MS staggers starts.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  readFileSync,
  renameSync,
  statSync,
} from "node:fs";
import { basename, join } from "node:path";
import { redact } from "../../packages/runtime/src/redact.ts";

const IMAGE = process.env.IMAGE ?? "alchemy-dev/claudehome:fd1f7c5c";
const PROMPT = process.env.PROMPT ?? "Reply with exactly: HANDOFF_OK";
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS ?? 180_000);
const DELAY_MS = Number(process.env.DELAY_MS ?? 0);
const UID = `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`;
const TOKENISH =
  /\b(?:sk-ant-[A-Za-z0-9_-]+|rt_[A-Za-z0-9._-]{8,}|eyJ[A-Za-z0-9._-]{16,})/gu;
const WHITESPACE = /\s+/gu;
const MAX_TEXT = 400;

const clean = (text: string): string => {
  const flat = redact(text)
    .replace(TOKENISH, "[redacted]")
    .replace(WHITESPACE, " ")
    .trim();
  return flat.length > MAX_TEXT ? `${flat.slice(0, MAX_TEXT)}…` : flat;
};

const sha8 = (path: string): string | null =>
  existsSync(path)
    ? createHash("sha256").update(readFileSync(path)).digest("hex").slice(0, 8)
    : null;

const shaText = (text: string | undefined): string | null =>
  text ? createHash("sha256").update(text).digest("hex").slice(0, 8) : null;

const iso = (seconds: unknown): string | null =>
  typeof seconds === "number" ? new Date(seconds * 1000).toISOString() : null;

const jwtClaims = (token: string | undefined): Record<string, unknown> => {
  const part = token?.split(".")[1];
  if (!part) {
    return {};
  }
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    return {};
  }
};

interface CodexAuth {
  last_refresh?: string;
  tokens?: { access_token?: string; id_token?: string; refresh_token?: string };
}

/** Derived facts about a Codex auth.json (timestamps + short hashes only). */
const codexFacts = (dir: string) => {
  const file = join(dir, "auth.json");
  if (!existsSync(file)) {
    return { file: null };
  }
  const auth = JSON.parse(readFileSync(file, "utf8")) as CodexAuth;
  const access = jwtClaims(auth.tokens?.access_token);
  const id = jwtClaims(auth.tokens?.id_token);
  return {
    file: sha8(file),
    lastRefresh: auth.last_refresh ?? null,
    accessIat: iso(access.iat),
    accessExp: iso(access.exp),
    accessLifetimeH:
      typeof access.exp === "number" && typeof access.iat === "number"
        ? Math.round(((access.exp - access.iat) / 3600) * 10) / 10
        : null,
    idExp: iso(id.exp),
    access: shaText(auth.tokens?.access_token),
    refresh: shaText(auth.tokens?.refresh_token),
  };
};

/** Claude: the credentials file is opaque; only its hash and mtime. */
const claudeFacts = (dir: string) => {
  const file = join(dir, ".claude/.credentials.json");
  return {
    file: sha8(file),
    mtime: existsSync(file) ? statSync(file).mtime.toISOString() : null,
  };
};

const delay = (ms: number): Promise<void> =>
  new Promise((r) => setTimeout(r, ms));

const docker = (
  dir: string,
  mount: string,
  env: Record<string, string>,
  cmd: string[],
  session?: {
    lines: string[];
    done: (stdout: string) => boolean;
    /** Sent once `after(stdout)` holds, right after `action()` ran. */
    next?: {
      after: (stdout: string) => boolean;
      action: () => void;
      lines: string[];
    };
  }
): Promise<{
  code: number | null;
  stdout: string;
  stderr: string;
  ms: number;
}> =>
  new Promise((resolve) => {
    const started = Date.now();
    const args = [
      "run",
      "--rm",
      "--user",
      UID,
      "-v",
      `${dir}:${mount}`,
      "-w",
      mount,
      ...Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
      ...(session ? ["-i"] : []),
      "--entrypoint",
      cmd[0] ?? "true",
      IMAGE,
      ...cmd.slice(1),
    ];
    const child = spawn("docker", args, {
      stdio: [session ? "pipe" : "ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    if (session) {
      child.stdin?.write(`${session.lines.join("\n")}\n`);
    }
    let nextSent = false;
    child.stdout.on("data", (d) => {
      stdout += d;
      const next = session?.next;
      if (next && !nextSent && next.after(stdout)) {
        nextSent = true;
        next.action();
        child.stdin?.write(`${next.lines.join("\n")}\n`);
      }
      if (session?.done(stdout)) {
        child.stdin?.end();
      }
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), TIMEOUT_MS);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, ms: Date.now() - started });
    });
  });

const CODEX_ENV = {
  ...(process.env.FAKETIME
    ? {
        FAKETIME: process.env.FAKETIME,
        LD_PRELOAD: "/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1",
      }
    : {}),
  CODEX_HOME: "/home/codex",
  HOME: "/home/codex",
  DISABLE_AUTOUPDATER: "1",
};
const CODEX_CMD = [
  "codex",
  "-c",
  'cli_auth_credentials_store="file"',
  "-c",
  'model_reasoning_effort="low"',
  "exec",
  "--skip-git-repo-check",
  "--ephemeral",
  "--sandbox",
  "read-only",
  "--json",
  "--color",
  "never",
  PROMPT,
];

const parseCodex = (stdout: string): { reply?: string; error?: string } => {
  let reply: string | undefined;
  let error: string | undefined;
  for (const line of stdout.split("\n")) {
    try {
      const event = JSON.parse(line);
      if (
        event.type === "item.completed" &&
        event.item?.type === "agent_message"
      ) {
        reply = event.item.text;
      } else if (event.type === "turn.failed") {
        error = event.error?.message;
      } else if (event.type === "error") {
        error = event.message;
      }
    } catch {
      // Not JSON.
    }
  }
  return { reply, error };
};

const runCodex = async (dir: string, index: number) => {
  await delay(index * DELAY_MS);
  const before = codexFacts(dir);
  const run = await docker(dir, "/home/codex", CODEX_ENV, CODEX_CMD);
  const after = codexFacts(dir);
  const { reply, error } = parseCodex(run.stdout);
  return {
    copy: basename(dir),
    ok: Boolean(reply?.includes("HANDOFF_OK")) && run.code === 0,
    exit: run.code,
    ms: run.ms,
    reply: reply ? clean(reply) : undefined,
    error: error ? clean(error) : undefined,
    stderrTail: run.code === 0 ? undefined : clean(run.stderr.slice(-600)),
    fileBefore: before.file,
    fileAfter: after.file,
    refreshed: before.refresh !== after.refresh,
    after,
  };
};

/**
 * Asks the official CLI to refresh its own tokens: `codex app-server`
 * `account/read { refreshToken: true }` ("requests a proactive token refresh
 * before returning"). We never call the vendor ourselves.
 */
const refreshCodex = async (dir: string, index: number) => {
  await delay(index * DELAY_MS);
  const before = codexFacts(dir);
  const lines = [
    {
      id: 1,
      method: "initialize",
      params: {
        clientInfo: { name: "exp", title: "exp", version: "0" },
        capabilities: null,
      },
    },
    { method: "initialized" },
  ].map((m) => JSON.stringify(m));
  const refresh = JSON.stringify({
    id: 2,
    method: "account/read",
    params: { refreshToken: true },
  });
  // SWAP_FROM: after the app-server started (and loaded auth.json), replace
  // the file atomically with another copy, then ask for the refresh.
  const swapFrom = process.env.SWAP_FROM;
  const swap = () => {
    if (swapFrom) {
      const tmp = join(dir, "auth.json.swap");
      copyFileSync(swapFrom, tmp);
      renameSync(tmp, join(dir, "auth.json"));
    }
  };
  const run = await docker(
    dir,
    "/home/codex",
    CODEX_ENV,
    ["codex", "-c", 'cli_auth_credentials_store="file"', "app-server"],
    {
      lines,
      done: (out) => out.includes('"id":2'),
      next: {
        after: (out) => out.includes('"id":1'),
        action: swap,
        lines: [refresh],
      },
    }
  );
  const after = codexFacts(dir);
  let answer: Record<string, unknown> | undefined;
  for (const line of run.stdout.split("\n")) {
    try {
      const message = JSON.parse(line);
      if (message.id === 2) {
        answer = message;
      }
    } catch {
      // Not JSON.
    }
  }
  const result = answer?.result as
    | { account?: { type?: string; planType?: string } }
    | undefined;
  const error = answer?.error as { message?: string } | undefined;
  return {
    copy: basename(dir),
    exit: run.code,
    ms: run.ms,
    account: result?.account
      ? `${result.account.type}/${result.account.planType}`
      : null,
    error: error?.message ? clean(error.message) : undefined,
    stderrTail: run.stderr ? clean(run.stderr.slice(-600)) : undefined,
    fileBefore: before.file,
    fileAfter: after.file,
    refreshed: before.refresh !== after.refresh,
    after,
  };
};

/**
 * FAKETIME (e.g. "+1d") runs the CLI with a skewed clock via libfaketime
 * (needs IMAGE=handoff-harness:faketime, see faketime.Dockerfile), so the
 * CLI itself decides its access token is expiring and refreshes it.
 */
const FAKETIME_ENV: Record<string, string> = process.env.FAKETIME
  ? {
      FAKETIME: process.env.FAKETIME,
      LD_PRELOAD: "/usr/lib/x86_64-linux-gnu/faketime/libfaketimeMT.so.1",
      FAKETIME_NO_CACHE: "1",
    }
  : {};

const CLAUDE_ENV = {
  ...FAKETIME_ENV,
  HOME: "/home/claude",
  CLAUDE_CONFIG_DIR: "/home/claude/.claude",
  TERM: "xterm-256color",
  CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN: "1",
  DISABLE_AUTOUPDATER: "1",
};
const UNSET = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "BROWSER",
  "DISPLAY",
].flatMap((name) => ["-u", name]);
// `env -u` + exec under libfaketime inits it twice in one pid (sem clash);
// the container env has none of the UNSET vars anyway, so skip it there.
const CLAUDE_CMD = [
  ...(process.env.FAKETIME ? [] : ["env", ...UNSET]),
  "claude",
  "-p",
  PROMPT,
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

const runClaude = async (dir: string, index: number) => {
  await delay(index * DELAY_MS);
  const before = claudeFacts(dir);
  const run = await docker(dir, "/home/claude", CLAUDE_ENV, CLAUDE_CMD);
  const after = claudeFacts(dir);
  let reply: string | undefined;
  let error: string | undefined;
  try {
    const result = JSON.parse(run.stdout.trim());
    if (result.is_error || run.code !== 0) {
      error = `${result.result ?? ""} (HTTP ${result.api_error_status ?? "?"})`;
    } else {
      reply = result.result;
    }
  } catch {
    error = run.stderr || run.stdout || `exit ${run.code}`;
  }
  return {
    copy: basename(dir),
    ok: Boolean(reply?.includes("HANDOFF_OK")),
    exit: run.code,
    ms: run.ms,
    reply: reply ? clean(reply) : undefined,
    error: error ? clean(error) : undefined,
    credBefore: before.file,
    credAfter: after.file,
    credChanged: before.file !== after.file,
    mtimeAfter: after.mtime,
  };
};

const claudeStatus = async (dir: string) => {
  const run = await docker(dir, "/home/claude", CLAUDE_ENV, [
    "env",
    ...UNSET,
    "claude",
    "auth",
    "status",
    "--json",
  ]);
  let status: Record<string, unknown> = {};
  try {
    status = JSON.parse(run.stdout.trim());
  } catch {
    status = { raw: clean(run.stdout || run.stderr) };
  }
  // Drop identity fields; keep the auth facts.
  const { email: _e, orgId: _o, orgName: _n, ...rest } = status;
  return {
    copy: basename(dir),
    exit: run.code,
    ...rest,
    cred: claudeFacts(dir),
  };
};

const [mode, ...dirs] = process.argv.slice(2);
const runners: Record<
  string,
  (dir: string, index: number) => Promise<unknown>
> = {
  codex: runCodex,
  "codex-refresh": refreshCodex,
  claude: runClaude,
  "claude-status": claudeStatus,
  inspect: (dir) =>
    Promise.resolve({ copy: basename(dir), ...codexFacts(dir) }),
  "claude-inspect": (dir) =>
    Promise.resolve({ copy: basename(dir), ...claudeFacts(dir) }),
};
const runner = runners[mode ?? ""];
if (!runner || dirs.length === 0) {
  throw new Error(
    "usage: run.ts <codex|claude|claude-status|inspect|claude-inspect> <dir>..."
  );
}
const startedAt = new Date().toISOString();
const results = await Promise.all(dirs.map((dir, index) => runner(dir, index)));
for (const result of results) {
  console.log(
    JSON.stringify({
      exp: process.env.EXP,
      at: startedAt,
      mode,
      ...(result as object),
    })
  );
}
