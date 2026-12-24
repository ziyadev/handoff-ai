import {
  appendFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { STATUS_PREFIX } from "./config.ts";

/** host.log is rotated to host.log.1 when it grows past this at startup. */
const MAX_LOG_BYTES = 5 * 1024 * 1024;
const LINE_BREAK = /\r?\n/u;
// biome-ignore lint/suspicious/noControlCharactersInRegex: strips ANSI colour codes
const ANSI_ESCAPE = /\u001b\[[0-9;]*m/gu;

let logFile: string | undefined;
/** Once the shell is gone, writing to its pipes fails (EPIPE): stop trying. */
let stderrOpen = true;
process.stderr.on("error", () => {
  stderrOpen = false;
});
process.stdout.on("error", () => {
  // Protocol lines have no reader any more; the host is shutting down.
});

const timestamp = (): string => new Date().toISOString();

const write = (line: string): void => {
  // stderr, not stdout: stdout carries the HANDOFF_* protocol lines.
  if (stderrOpen) {
    process.stderr.write(`${line}\n`);
  }
  if (!logFile) {
    return;
  }
  try {
    appendFileSync(logFile, `${line}\n`);
  } catch {
    // A full or read-only disk must not take the app down with it.
  }
};

/** Opens `<dataDir>/logs/host.log` (rotating a large one). Returns its path. */
export const openLog = (dataDir: string): string => {
  const dir = join(dataDir, "logs");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "host.log");
  if (existsSync(file) && statSync(file).size > MAX_LOG_BYTES) {
    renameSync(file, `${file}.1`);
  }
  logFile = file;
  return file;
};

export const log = (scope: string, message: string): void => {
  write(`${timestamp()} [${scope}] ${message}`);
};

/** Logs every line of a child process stream under `scope`. */
export const logLines = (scope: string, chunk: Buffer | string): void => {
  for (const line of chunk.toString().split(LINE_BREAK)) {
    const clean = line.replace(ANSI_ESCAPE, "");
    if (clean.trim()) {
      log(scope, clean);
    }
  }
};

/** A progress line for the loading screen (stdout) and the log. */
export const status = (message: string): void => {
  process.stdout.write(`${STATUS_PREFIX} ${message}\n`);
  log("host", message);
};

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? (error.stack ?? error.message) : String(error);
