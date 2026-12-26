import {
  appendFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  statSync,
} from "node:fs";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { STATUS_PREFIX } from "./config.ts";

/** host.log is rotated to host.log.1 when it grows past this. */
const MAX_LOG_BYTES = 5 * 1024 * 1024;
/** Lines are written in batches, this often (never one sync write per line). */
const FLUSH_MS = 250;
/** ...or as soon as this much is waiting. */
const FLUSH_BYTES = 256 * 1024;
/** Waiting lines beyond this are dropped (the disk can't keep up). */
const MAX_PENDING_BYTES = 8 * 1024 * 1024;
/** One log line never takes more than this. */
const MAX_LINE_CHARS = 4000;
const LINE_BREAK = /\r?\n/u;
// biome-ignore lint/suspicious/noControlCharactersInRegex: strips ANSI colour codes
const ANSI_ESCAPE = /\u001b\[[0-9;]*m/gu;

let logFile: string | undefined;
/** Bytes in the log file so far (rotated past MAX_LOG_BYTES). */
let logBytes = 0;
let pending: string[] = [];
let pendingBytes = 0;
let droppedLines = 0;
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let writing: Promise<void> | undefined;
/** Once the shell is gone, writing to its pipes fails (EPIPE): stop trying. */
let stderrOpen = true;
process.stderr.on("error", () => {
  stderrOpen = false;
});
process.stdout.on("error", () => {
  // Protocol lines have no reader any more; the host is shutting down.
});

const timestamp = (): string => new Date().toISOString();

/** The waiting lines as one block, emptying the queue. */
const takePending = (): string => {
  if (droppedLines > 0) {
    pending.push(
      `${timestamp()} [host] ${droppedLines} log lines dropped (too many at once)\n`
    );
    droppedLines = 0;
  }
  const text = pending.join("");
  pending = [];
  pendingBytes = 0;
  return text;
};

const rotateIfLarge = (file: string): void => {
  if (logBytes <= MAX_LOG_BYTES) {
    return;
  }
  try {
    renameSync(file, `${file}.1`);
  } catch {
    // Kept growing: better than losing lines.
  }
  logBytes = 0;
};

/**
 * Writes the waiting lines, one batch at a time, off the event loop: the
 * runtime and the web server share this process, and a busy agent makes a
 * lot of log lines.
 */
const flush = (): void => {
  clearTimeout(flushTimer);
  flushTimer = undefined;
  const file = logFile;
  if (!file || writing || pending.length === 0) {
    return;
  }
  const text = takePending();
  rotateIfLarge(file);
  logBytes += text.length;
  writing = appendFile(file, text)
    .catch(() => {
      // A full or read-only disk must not take the app down with it.
    })
    .finally(() => {
      writing = undefined;
      if (pending.length > 0) {
        scheduleFlush();
      }
    });
};

const scheduleFlush = (): void => {
  if (pendingBytes >= FLUSH_BYTES) {
    flush();
    return;
  }
  flushTimer ??= setTimeout(flush, FLUSH_MS);
};

/** Writes what is waiting now, synchronously (exit, fatal errors). */
export const flushLogSync = (): void => {
  const file = logFile;
  if (!file || pending.length === 0) {
    return;
  }
  try {
    appendFileSync(file, takePending());
  } catch {
    // As above.
  }
};

const write = (rawLine: string): void => {
  const line =
    rawLine.length > MAX_LINE_CHARS
      ? `${rawLine.slice(0, MAX_LINE_CHARS)}… (${rawLine.length - MAX_LINE_CHARS} more characters)`
      : rawLine;
  // stderr, not stdout: stdout carries the HANDOFF_* protocol lines.
  if (stderrOpen) {
    process.stderr.write(`${line}\n`);
  }
  if (!logFile) {
    return;
  }
  if (pendingBytes > MAX_PENDING_BYTES) {
    droppedLines += 1;
    return;
  }
  pending.push(`${line}\n`);
  pendingBytes += line.length + 1;
  scheduleFlush();
};

process.on("exit", flushLogSync);

/** Opens `<dataDir>/logs/host.log` (rotating a large one). Returns its path. */
export const openLog = (dataDir: string): string => {
  const dir = join(dataDir, "logs");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "host.log");
  if (existsSync(file) && statSync(file).size > MAX_LOG_BYTES) {
    renameSync(file, `${file}.1`);
  }
  logFile = file;
  logBytes = existsSync(file) ? statSync(file).size : 0;
  return file;
};

export const log = (scope: string, message: string): void => {
  write(`${timestamp()} [${scope}] ${message}`);
};

/**
 * Logs every line of a child process stream under `scope`, except the ones
 * `skip` matches (routine noise).
 */
export const logLines = (
  scope: string,
  chunk: Buffer | string,
  skip?: RegExp
): void => {
  for (const line of chunk.toString().split(LINE_BREAK)) {
    const clean = line.replace(ANSI_ESCAPE, "");
    if (clean.trim() && !skip?.test(clean)) {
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
