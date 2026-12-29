/**
 * "Do this on my computer" (packages/backend computerActions.ts): runs one
 * command an agent attached to a button, after a person clicked it and
 * Convex decided no further yes is needed.
 *
 * `POST /computer/run` (service secret) `{ command, shell, timeoutSeconds,
 * confirmedDestructive }`. The guardrails are checked again here, where the
 * command runs: a blocked command never runs, a destructive one only with
 * `confirmedDestructive`. It runs in `<dataDir>/computer` (the action's own
 * folder) in the shell it was written for, is stopped with everything it
 * started at the timeout, and answers its exit code and output.
 */
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { CommandShell } from "../../../backend/convex/computerCommandModel.ts";
import {
  commandRisk,
  isCommandShell,
  MAX_TIMEOUT_SECONDS,
  OUTPUT_MAX,
  SHELL_NAMES,
} from "../../../backend/convex/computerCommandModel.ts";
import { errorResponse, isAuthorized, readJson } from "../http.ts";
import {
  COMPUTER_METRICS_PATH,
  handleComputerMetricsRoute,
} from "./computer-metrics.ts";
import { resolveCommand } from "./platform/host-env.ts";
import { killTree } from "./platform/process-tree.ts";

export const COMPUTER_RUN_PATH = "/computer/run";

export interface ComputerRunResult {
  exitCode: number | null;
  ok: true;
  output: string;
  timedOut: boolean;
}

export interface ComputerRefusal {
  code: string;
  message: string;
  ok: false;
}

const pathEnv = (): string => process.env.PATH ?? process.env.Path ?? "";

/**
 * The program and arguments that run `command` in `shell` on `platform`, or
 * undefined when this computer has no such shell.
 */
export const shellLaunch = (
  shell: CommandShell,
  command: string,
  platform: NodeJS.Platform = process.platform,
  has: (program: string) => boolean = (program) =>
    resolveCommand(program, pathEnv(), { platform }) !== program
): { args: string[]; program: string } | undefined => {
  if (shell === "powershell") {
    const program = ["pwsh", "powershell"].find(has);
    return program
      ? {
          program,
          args: [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            command,
          ],
        }
      : undefined;
  }
  return has(shell) ? { program: shell, args: ["-c", command] } : undefined;
};

const clip = (text: string): string =>
  text.length > OUTPUT_MAX ? `…${text.slice(-OUTPUT_MAX)}` : text;

/** Runs a checked command; never throws. */
export const runComputerCommand = (input: {
  command: string;
  confirmedDestructive: boolean;
  cwd: string;
  platform?: NodeJS.Platform;
  shell: CommandShell;
  timeoutSeconds: number;
}): Promise<ComputerRunResult | ComputerRefusal> => {
  const risk = commandRisk(input.command);
  if (risk.level === "blocked") {
    return Promise.resolve({
      ok: false,
      code: "blocked",
      message: `Handoff won't run this. ${risk.reason}`,
    });
  }
  if (risk.level === "destructive" && !input.confirmedDestructive) {
    return Promise.resolve({
      ok: false,
      code: "needs_confirm",
      message: `This needs your yes first. ${risk.reason}`,
    });
  }
  const launch = shellLaunch(input.shell, input.command, input.platform);
  if (!launch) {
    return Promise.resolve({
      ok: false,
      code: "no_shell",
      message: `This was written for ${SHELL_NAMES[input.shell]}, which this computer doesn't have. Ask the agent to do it another way.`,
    });
  }
  mkdirSync(input.cwd, { recursive: true });
  const timeoutMs =
    Math.min(Math.max(input.timeoutSeconds, 1), MAX_TIMEOUT_SECONDS) * 1000;
  return new Promise((resolve) => {
    let output = "";
    let timedOut = false;
    const child = spawn(launch.program, launch.args, {
      cwd: input.cwd,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const collect = (chunk: Buffer) => {
      output = clip(`${output}${chunk.toString()}`);
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) {
        killTree(child.pid, "SIGKILL").catch(() => undefined);
      }
    }, timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        code: "failed",
        message: `Couldn't start it: ${error.message}`,
      });
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({
        ok: true,
        exitCode: timedOut ? null : code,
        output: output.trim(),
        timedOut,
      });
    });
  });
};

/** `/computer/run` and `/computer/metrics`, or undefined for any other path. */
export const handleComputerRoute = async (
  request: Request,
  options: { dataDir: string; serviceSecret: string }
): Promise<Response | undefined> => {
  const { pathname } = new URL(request.url);
  if (pathname === COMPUTER_METRICS_PATH) {
    return await handleComputerMetricsRoute(request, options.serviceSecret);
  }
  if (pathname !== COMPUTER_RUN_PATH) {
    return undefined;
  }
  if (request.method !== "POST") {
    return errorResponse(405, "bad_request", "Use POST.");
  }
  if (!isAuthorized(request, options.serviceSecret)) {
    return errorResponse(401, "unauthorized", "Missing or invalid token.");
  }
  const body = await readJson(request);
  const record =
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>)
      : {};
  const { command, shell, timeoutSeconds } = record;
  if (typeof command !== "string" || !isCommandShell(shell)) {
    return errorResponse(400, "bad_request", "Give a command and its shell.");
  }
  const result = await runComputerCommand({
    command,
    shell,
    timeoutSeconds: typeof timeoutSeconds === "number" ? timeoutSeconds : 60,
    confirmedDestructive: record.confirmedDestructive === true,
    cwd: join(options.dataDir, "computer"),
  });
  return Response.json(result);
};
