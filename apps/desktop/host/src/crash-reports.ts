/**
 * Opt-in crash reports: off until the person turns them on (Settings > About
 * & updates), and then only what crash-scrub.ts lets through.
 *
 * - The setting lives in `<dataDir>/crash-reports.json` (`enabled`, and the
 *   random per-install id while it is on). The Rust shell reads the same
 *   file in its panic hook (src-tauri/src/crash.rs).
 * - Where reports go is fixed when the app is built: `HANDOFF_CRASH_REPORTS_DSN`
 *   (a Sentry DSN), inlined by build-resources.ts when set. Forks and dev
 *   builds have none, and send nothing even when switched on.
 * - Sources: web UI errors (the web app's /api/desktop/crash-reports, through
 *   the global below), host exceptions (health.ts), Rust panics (files the
 *   shell leaves in `<dataDir>/crash-reports/pending/`) and failed agent runs
 *   (the runtime's `onRunFailure`, class only).
 * - Off: nothing is built or sent, and panic files are deleted unread.
 */
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  createEventEnvelope,
  getEnvelopeEndpointWithUrlEncodedAuth,
  makeDsn,
  serializeEnvelope,
} from "@sentry/core";
import type { CrashContext, CrashReport } from "./crash-scrub.ts";
import { exampleReport, scrubCrash, toSentryEvent } from "./crash-scrub.ts";

export const SETTINGS_FILE = "crash-reports.json";
export const PENDING_DIR = join("crash-reports", "pending");
/** The web server (same process) finds the reporter here. */
export const CRASH_REPORTS_GLOBAL = Symbol.for("handoff.crashReports");

/** At most this many reports an hour; a bug in a loop sends a handful. */
const MAX_PER_HOUR = 30;
/** The same error (source, type, top frame) is sent once an hour. */
const HOUR_MS = 60 * 60 * 1000;
/** Panic files are picked up this often. */
const PENDING_POLL_MS = 10_000;
/** A panic file larger than this is not a panic report. */
const MAX_PENDING_BYTES = 16 * 1024;
const SEND_TIMEOUT_MS = 10_000;
const SDK = { name: "handoff.crash-reports", version: "1" };

export interface CrashSettingsView {
  /** Reports go somewhere in this build (a DSN was built in). */
  configured: boolean;
  /** The person has answered (on or off) at least once. */
  decided: boolean;
  enabled: boolean;
  /** What one report looks like, made-up values. */
  example: CrashReport;
}

interface StoredSettings {
  decidedAt?: number;
  enabled: boolean;
  installId?: string;
}

export interface CrashReporter {
  /** Reports one error, if switched on; never throws. */
  capture: (input: unknown) => void;
  /** Resolves once every report started so far is sent (or failed). */
  idle: () => Promise<void>;
  setEnabled: (enabled: boolean) => CrashSettingsView;
  settings: () => CrashSettingsView;
  /** Sends (or, when off, deletes) the shell's panic files. */
  sweepPending: () => Promise<void>;
  /** Starts the panic-file poll; returns its stop. */
  watchPending: () => () => void;
}

export interface CrashReporterOptions {
  /** Folders of the app's own files: host frames outside them are dropped. */
  appRoots: readonly string[];
  appVersion: string;
  dataDir: string;
  /** Sentry DSN; empty sends nothing. */
  dsn: string;
  fetch?: typeof fetch;
  log?: (message: string) => void;
  now?: () => number;
  webOrigin: string;
}

const readSettings = (file: string): StoredSettings => {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null) {
      return { enabled: false };
    }
    const record = parsed as Record<string, unknown>;
    return {
      enabled: record.enabled === true,
      ...(typeof record.installId === "string"
        ? { installId: record.installId }
        : {}),
      ...(typeof record.decidedAt === "number"
        ? { decidedAt: record.decidedAt }
        : {}),
    };
  } catch {
    return { enabled: false };
  }
};

/** Written whole, then renamed: the shell never reads half a file. */
const writeSettings = (file: string, settings: StoredSettings): void => {
  const temp = `${file}.tmp`;
  writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`, {
    mode: 0o600,
  });
  renameSync(temp, file);
};

const signature = (report: CrashReport): string => {
  const [top] = report.frames;
  return [
    report.source,
    report.kind,
    report.errorType,
    report.errorClass ?? "",
    top ? `${top.file}:${top.line}:${top.column ?? 0}` : "",
  ].join("|");
};

export const createCrashReporter = (
  options: CrashReporterOptions
): CrashReporter => {
  const settingsFile = join(options.dataDir, SETTINGS_FILE);
  const pendingDir = join(options.dataDir, PENDING_DIR);
  const now = options.now ?? Date.now;
  const send = options.fetch ?? fetch;
  const log = options.log ?? (() => undefined);
  const dsn = options.dsn ? makeDsn(options.dsn) : undefined;
  if (options.dsn && !dsn) {
    log("crash reports: the built-in DSN is not valid; nothing will be sent");
  }
  const inFlight = new Set<Promise<void>>();
  const sentAt = new Map<string, number>();
  let windowStart = now();
  let sentThisWindow = 0;

  const context = (installId: string): CrashContext => ({
    appVersion: options.appVersion,
    arch: process.arch,
    os: process.platform,
    installId,
    appRoots: options.appRoots,
    webOrigin: options.webOrigin,
  });

  const view = (stored: StoredSettings): CrashSettingsView => ({
    configured: dsn !== undefined,
    decided: stored.decidedAt !== undefined,
    enabled: stored.enabled,
    example: exampleReport(context("")),
  });

  /** Under the hourly cap and not a repeat; counts it. */
  const admit = (report: CrashReport): boolean => {
    const at = now();
    if (at - windowStart >= HOUR_MS) {
      windowStart = at;
      sentThisWindow = 0;
      sentAt.clear();
    }
    const key = signature(report);
    if (sentThisWindow >= MAX_PER_HOUR || sentAt.has(key)) {
      return false;
    }
    sentThisWindow += 1;
    sentAt.set(key, at);
    return true;
  };

  const post = async (report: CrashReport): Promise<void> => {
    if (!dsn) {
      return;
    }
    const envelope = createEventEnvelope(
      toSentryEvent(report, now()) as Parameters<typeof createEventEnvelope>[0],
      dsn,
      { sdk: SDK }
    );
    try {
      const response = await send(getEnvelopeEndpointWithUrlEncodedAuth(dsn), {
        method: "POST",
        headers: { "content-type": "application/x-sentry-envelope" },
        body: serializeEnvelope(envelope),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      if (!response.ok) {
        log(`crash reports: the server answered ${response.status}`);
      }
    } catch {
      // Offline or blocked: a report is never worth a retry loop.
    }
  };

  const capture = (input: unknown): void => {
    try {
      if (!dsn) {
        return;
      }
      const stored = readSettings(settingsFile);
      if (!(stored.enabled && stored.installId)) {
        return;
      }
      const report = scrubCrash(input, context(stored.installId));
      if (!(report && admit(report))) {
        return;
      }
      const sending = post(report).finally(() => inFlight.delete(sending));
      inFlight.add(sending);
    } catch {
      // Reporting a crash must never cause one.
    }
  };

  const pendingFiles = (): string[] => {
    try {
      return readdirSync(pendingDir).filter((name) => name.endsWith(".json"));
    } catch {
      return [];
    }
  };

  const sweepPending = async (): Promise<void> => {
    const names = pendingFiles();
    if (names.length === 0) {
      return;
    }
    const enabled = dsn !== undefined && readSettings(settingsFile).enabled;
    for (const name of names) {
      const file = join(pendingDir, name);
      try {
        if (enabled) {
          const text = readFileSync(file, "utf8");
          if (text.length <= MAX_PENDING_BYTES) {
            // The shell wrote it; the scrubber still decides what goes.
            capture({ ...JSON.parse(text), source: "rust" });
          }
        }
      } catch {
        // Half-written or not JSON: dropped below.
      }
      rmSync(file, { force: true });
    }
    await Promise.allSettled([...inFlight]);
  };

  const setEnabled = (enabled: boolean): CrashSettingsView => {
    const stored = readSettings(settingsFile);
    const next: StoredSettings = enabled
      ? {
          enabled: true,
          installId: stored.installId ?? randomUUID(),
          decidedAt: now(),
        }
      : // Off forgets the id: turning it on again starts a new one.
        { enabled: false, decidedAt: now() };
    mkdirSync(options.dataDir, { recursive: true });
    writeSettings(settingsFile, next);
    log(`crash reports turned ${enabled ? "on" : "off"}`);
    if (!enabled) {
      for (const name of pendingFiles()) {
        rmSync(join(pendingDir, name), { force: true });
      }
    }
    return view(next);
  };

  const watchPending = (): (() => void) => {
    sweepPending().catch(() => undefined);
    const timer = setInterval(() => {
      if (existsSync(pendingDir)) {
        sweepPending().catch(() => undefined);
      }
    }, PENDING_POLL_MS);
    timer.unref?.();
    return () => clearInterval(timer);
  };

  return {
    capture,
    idle: async () => {
      await Promise.allSettled([...inFlight]);
    },
    setEnabled,
    settings: () => view(readSettings(settingsFile)),
    sweepPending,
    watchPending,
  };
};

/**
 * The DSN this build sends to. build-resources.ts inlines
 * `process.env.HANDOFF_CRASH_REPORTS_DSN` when it was set for the build;
 * otherwise it is read at run time (tests, and anyone running their own
 * server), and is normally unset: nothing is sent.
 */
export const builtInDsn = (): string =>
  process.env.HANDOFF_CRASH_REPORTS_DSN?.trim() ?? "";

/** The app's version (the shell passes it); `0.0.0` from source. */
export const appVersion = (): string =>
  process.env.HANDOFF_APP_VERSION?.trim() || "0.0.0";

/** A host exception (health.ts crash guards) as reporter input. */
export const hostCrashInput = (
  kind: "unhandled-rejection" | "uncaught-exception",
  value: unknown
): Record<string, unknown> => ({
  source: "host",
  kind,
  ...(value instanceof Error
    ? { errorType: value.name, stack: value.stack }
    : {}),
});

const E2E_CRASH_PATH = "/desktop/e2e/crash";

/**
 * Tests only (`HANDOFF_E2E_CRASH=1`, apps/desktop/e2e/crash-reports.ts):
 * `POST /desktop/e2e/crash` leaves an unhandled rejection in the host whose
 * message carries a path, an email and a token, none of which may be sent.
 */
export const crashTestRoutes =
  () =>
  (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (
      process.env.HANDOFF_E2E_CRASH !== "1" ||
      url.pathname !== E2E_CRASH_PATH ||
      request.method !== "POST"
    ) {
      return Promise.resolve(undefined);
    }
    setTimeout(() => {
      Promise.reject(
        new Error(
          "e2e host crash reading /home/dana/private/notes.txt for dana@example.com with token sk-e2e-secret-token"
        )
      );
    }, 0);
    return Promise.resolve(Response.json({ ok: true }));
  };
