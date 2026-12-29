/**
 * What an opt-in crash report may contain (crash-reports.ts), built field by
 * field from an allowlist: every field is copied only from a closed set of
 * values or a narrow shape, and anything else in the input is never read.
 * There is no "remove what looks secret" pass, because nothing free-form
 * goes out in the first place:
 *
 * - no error messages (they quote paths, prompts, emails, tokens, URLs),
 * - stack frames only inside Handoff's own code: the file as a path inside
 *   the app (`host.js`, `assets/main-abc.js`, `src/lib.rs`), the function
 *   name if it is a plain identifier, the line and column,
 * - for a failed agent run, its class (`auth`, `usage_limit`, `uncoded`) and
 *   the harness id, nothing it said,
 * - the app version, OS, CPU architecture and a random per-install id.
 */
import { isAbsolute, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const CRASH_SOURCES = ["web", "host", "rust", "agent-run"] as const;
export type CrashSource = (typeof CRASH_SOURCES)[number];

export const CRASH_KINDS = [
  "error",
  "unhandled-rejection",
  "uncaught-exception",
  "panic",
  "run-failed",
] as const;
export type CrashKind = (typeof CRASH_KINDS)[number];

const RUN_ERROR_CLASSES = ["auth", "usage_limit", "uncoded"] as const;
const HARNESSES = [
  "claude-code",
  "codex",
  "github-copilot",
  "cursor",
  "antigravity",
  "gemini-cli",
] as const;
const OSES = [
  "aix",
  "android",
  "darwin",
  "freebsd",
  "linux",
  "openbsd",
  "sunos",
  "win32",
] as const;
const ARCHES = ["arm", "arm64", "ia32", "x64"] as const;

/** At most this many frames per report (innermost first). */
export const MAX_FRAMES = 30;
/** A stack longer than this is cut before parsing. */
const MAX_STACK_CHARS = 20_000;
const MAX_LINE = 10_000_000;
const DEFAULT_ERROR_TYPE = "Error";

/** `TypeError`, `AbortError`, `DOMException`: an identifier, nothing else. */
const ERROR_TYPE = /^[A-Za-z_$][\w$]{0,63}$/u;
/** `render`, `Object.<anonymous>`, `async handleClick`, `new Session`. */
const FUNCTION_NAME = /^(?:(?:async|new) )?[A-Za-z_$<][\w$.<>]{0,79}$/u;
/** A path inside the app: plain segments, a code file at the end. */
const APP_FILE = /^(?:[\w@-][\w.@-]*\/){0,8}[\w.@-]+\.(?:m?js|ts|tsx|rs)$/u;
const SEMVER = /^\d{1,4}\.\d{1,4}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,32})?$/u;
const INSTALL_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
/** `    at fn (file:1:2)`, `    at file:1:2` (V8, Bun). */
const V8_FRAME =
  /^\s*at (?:(?<fn>.+?) \()?(?<loc>[^()]+?):(?<line>\d+):(?<col>\d+)\)?\s*$/u;
/** `fn@file:1:2`, `@file:1:2` (WebKit, the macOS and Linux windows). */
const JSC_FRAME = /^(?<fn>[^@\s]*)@(?<loc>.+?):(?<line>\d+):(?<col>\d+)$/u;
/** Rust: our crate is relative (`src/lib.rs`), a dependency lives in the cargo registry. */
const RUST_REGISTRY_FILE =
  /[\\/]registry[\\/]src[\\/][^\\/]+[\\/](?<file>[\w.-]+[\\/]src[\\/].+\.rs)$/u;
const LINE_BREAK = /\r?\n/u;
const BACKSLASH = /\\/gu;
/** The web app's built files (Vite): `/assets/<name>-<hash>.js`. */
const WEB_ASSET = /^\/(?<file>assets\/[\w.-]+\.m?js)$/u;

export interface CrashFrame {
  column?: number;
  /** A path inside the app, never an absolute path. */
  file: string;
  function?: string;
  line: number;
}

/** Everything a report can hold; nothing outside these fields is ever sent. */
export interface CrashReport {
  appVersion: string;
  arch: string;
  /** Failed agent runs only. */
  errorClass?: (typeof RUN_ERROR_CLASSES)[number];
  errorType: string;
  frames: CrashFrame[];
  /** Failed agent runs only. */
  harness?: (typeof HARNESSES)[number];
  installId: string;
  kind: CrashKind;
  os: string;
  source: CrashSource;
}

export interface CrashContext {
  /** Folders of the app's own files (the bundle's resources); host frames must be inside one. */
  appRoots: readonly string[];
  appVersion: string;
  arch: string;
  installId: string;
  os: string;
  /** The web app's origin; web frames must be on it. */
  webOrigin: string;
}

const oneOf = <Value extends string>(
  values: readonly Value[],
  value: unknown
): Value | undefined =>
  typeof value === "string" && (values as readonly string[]).includes(value)
    ? (value as Value)
    : undefined;

const matching = (pattern: RegExp, value: unknown): string | undefined =>
  typeof value === "string" && pattern.test(value) ? value : undefined;

const toLine = (value: unknown): number | undefined => {
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" &&
    Number.isInteger(number) &&
    number > 0 &&
    number < MAX_LINE
    ? number
    : undefined;
};

/** `file` relative to one of `roots`, if it is inside one; forward slashes. */
const insideRoots = (
  file: string,
  roots: readonly string[]
): string | undefined => {
  for (const root of roots) {
    const rel = relative(root, file);
    if (rel && !rel.startsWith("..") && !isAbsolute(rel)) {
      return matching(APP_FILE, rel.split(sep).join("/"));
    }
  }
};

/** A web frame's file: a built asset on the app's own origin, no query. */
const webFile = (location: string, webOrigin: string): string | undefined => {
  try {
    const url = new URL(location);
    if (url.origin !== webOrigin) {
      return;
    }
    return matching(APP_FILE, WEB_ASSET.exec(url.pathname)?.groups?.file);
  } catch {
    // Not a URL: not one of the app's files.
  }
};

/** A host frame's file: inside the app's own folders. */
const hostFile = (
  location: string,
  roots: readonly string[]
): string | undefined => {
  let path = location;
  if (location.startsWith("file:")) {
    try {
      path = fileURLToPath(location);
    } catch {
      return;
    }
  }
  return isAbsolute(path) ? insideRoots(path, roots) : undefined;
};

const frameFunction = (raw: string | undefined): string | undefined =>
  matching(FUNCTION_NAME, raw?.trim());

/**
 * The app's own frames of a JS stack (V8 or WebKit format), innermost
 * first. Frames in other code (the browser, node internals, an agent's
 * files) are dropped whole.
 */
export const appFrames = (
  stack: unknown,
  source: "web" | "host",
  context: Pick<CrashContext, "appRoots" | "webOrigin">
): CrashFrame[] => {
  if (typeof stack !== "string") {
    return [];
  }
  const frames: CrashFrame[] = [];
  for (const text of stack.slice(0, MAX_STACK_CHARS).split(LINE_BREAK)) {
    const match = V8_FRAME.exec(text) ?? JSC_FRAME.exec(text);
    const groups = match?.groups;
    const line = toLine(groups?.line);
    if (!(groups?.loc && line)) {
      continue;
    }
    const file =
      source === "web"
        ? webFile(groups.loc, context.webOrigin)
        : hostFile(groups.loc, context.appRoots);
    if (!file) {
      continue;
    }
    const fn = frameFunction(groups.fn);
    const column = toLine(groups.col);
    frames.push({
      file,
      line,
      ...(column ? { column } : {}),
      ...(fn ? { function: fn } : {}),
    });
    if (frames.length >= MAX_FRAMES) {
      break;
    }
  }
  return frames;
};

/** A Rust panic's location, if it is in our crate or a registry crate. */
export const rustFrame = (location: unknown): CrashFrame | undefined => {
  if (typeof location !== "object" || location === null) {
    return;
  }
  const record = location as Record<string, unknown>;
  const line = toLine(record.line);
  if (typeof record.file !== "string" || !line) {
    return;
  }
  const raw = record.file;
  const fromRegistry = RUST_REGISTRY_FILE.exec(raw)?.groups?.file;
  const file = matching(
    APP_FILE,
    (fromRegistry ?? (isAbsolute(raw) ? "" : raw)).replace(BACKSLASH, "/")
  );
  if (!file) {
    return;
  }
  const column = toLine(record.column);
  return { file, line, ...(column ? { column } : {}) };
};

const framesOf = (
  source: CrashSource,
  input: Record<string, unknown>,
  context: CrashContext
): CrashFrame[] => {
  if (source === "rust") {
    const frame = rustFrame(input.location);
    return frame ? [frame] : [];
  }
  if (source === "agent-run") {
    return [];
  }
  return appFrames(input.stack, source, context);
};

const defaultKind: Record<CrashSource, CrashKind> = {
  web: "error",
  host: "error",
  rust: "panic",
  "agent-run": "run-failed",
};

/**
 * The report for one error, from the allowlisted fields of `input` only;
 * undefined when the input isn't a crash at all (or the context is off).
 */
export const scrubCrash = (
  input: unknown,
  context: CrashContext
): CrashReport | undefined => {
  if (typeof input !== "object" || input === null) {
    return;
  }
  const record = input as Record<string, unknown>;
  const source = oneOf(CRASH_SOURCES, record.source);
  const installId = matching(INSTALL_ID, context.installId);
  if (!(source && installId)) {
    return;
  }
  const kind = oneOf(CRASH_KINDS, record.kind) ?? defaultKind[source];
  const errorClass =
    source === "agent-run"
      ? (oneOf(RUN_ERROR_CLASSES, record.errorClass) ?? "uncoded")
      : undefined;
  const harness =
    source === "agent-run" ? oneOf(HARNESSES, record.harness) : undefined;
  const errorType =
    source === "agent-run"
      ? "AgentRunFailed"
      : (matching(ERROR_TYPE, record.errorType) ?? DEFAULT_ERROR_TYPE);
  return {
    source,
    kind,
    errorType,
    frames: framesOf(source, record, context),
    ...(errorClass ? { errorClass } : {}),
    ...(harness ? { harness } : {}),
    appVersion: matching(SEMVER, context.appVersion) ?? "0.0.0",
    os: oneOf(OSES, context.os) ?? "unknown",
    arch: oneOf(ARCHES, context.arch) ?? "unknown",
    installId,
  };
};

/** A same-shape report with made-up values, for "What we send". */
export const exampleReport = (
  context: Pick<CrashContext, "appVersion" | "arch" | "os">
): CrashReport => ({
  source: "web",
  kind: "error",
  errorType: "TypeError",
  frames: [
    {
      file: "assets/main-3f9a1c.js",
      function: "ThreadView",
      line: 1,
      column: 48_213,
    },
    {
      file: "assets/main-3f9a1c.js",
      function: "renderWithHooks",
      line: 1,
      column: 9120,
    },
  ],
  appVersion: matching(SEMVER, context.appVersion) ?? "0.0.0",
  os: oneOf(OSES, context.os) ?? "unknown",
  arch: oneOf(ARCHES, context.arch) ?? "unknown",
  installId: "4b7c0e2a-91d3-4f5e-8a6b-2c1d0e9f8a7b",
});

/** Sentry wants a 32-char hex id per event. */
const HEX_ID_BYTES = 16;
const MS_PER_SECOND = 1000;

const fatalKinds: ReadonlySet<CrashKind> = new Set([
  "panic",
  "uncaught-exception",
]);

/**
 * The report as a Sentry event: only the report's fields, renamed. No
 * message, no breadcrumbs, no request, no server name, no IP (platform
 * `other`: the server is not asked to fill in the sender's address).
 */
export const toSentryEvent = (
  report: CrashReport,
  now: number = Date.now()
): Record<string, unknown> => {
  const bytes = crypto.getRandomValues(new Uint8Array(HEX_ID_BYTES));
  const eventId = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
  const tags: Record<string, string> = {
    source: report.source,
    kind: report.kind,
    os: report.os,
    arch: report.arch,
    ...(report.errorClass ? { error_class: report.errorClass } : {}),
    ...(report.harness ? { harness: report.harness } : {}),
  };
  // Sentry lists frames oldest first.
  const frames = report.frames
    .map((frame) => ({
      filename: frame.file,
      lineno: frame.line,
      ...(frame.column ? { colno: frame.column } : {}),
      ...(frame.function ? { function: frame.function } : {}),
      in_app: true,
    }))
    .reverse();
  return {
    event_id: eventId,
    timestamp: now / MS_PER_SECOND,
    platform: "other",
    level: fatalKinds.has(report.kind) ? "fatal" : "error",
    release: `handoff@${report.appVersion}`,
    environment: "production",
    user: { id: report.installId },
    tags,
    exception: {
      values: [
        {
          type: report.errorType,
          ...(report.errorClass ? { value: report.errorClass } : {}),
          mechanism: {
            type: report.source,
            handled: !fatalKinds.has(report.kind),
          },
          ...(frames.length > 0 ? { stacktrace: { frames } } : {}),
        },
      ],
    },
  };
};
