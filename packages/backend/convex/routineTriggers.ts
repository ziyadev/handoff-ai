import type {
  FolderChange,
  FolderFileType,
  FolderTrigger,
  RoutineEvent,
  RoutineTrigger,
  ScriptTrigger,
} from "./routineModel";
import {
  FOLDER_GLOB_MAX,
  FOLDER_PATH_MAX,
  MAX_PER_MINUTE_DEFAULT,
  MAX_PER_MINUTE_MAX,
  SETTLE_SECONDS_DEFAULT,
  SETTLE_SECONDS_MAX,
  WATCH_COOLDOWN_DEFAULT,
  WATCH_COOLDOWN_MAX,
  WATCH_EVERY_DEFAULT,
  WATCH_EVERY_MAX,
  WATCH_EVERY_MIN,
  WATCHER_CODE_MAX,
} from "./routineModel";

// Event triggers in plain words, their validation, and the brief an event
// run starts with (docs/plans/routines.md, "Event routines"). Pure module:
// the web app imports it for the "When…" picker and the routine pages.

const PATH_SEPARATORS = /[\\/]/u;
const TRAILING_SEPARATORS = /[\\/]+$/u;
const WINDOWS_ABSOLUTE = /^[A-Za-z]:[\\/]/u;
const UNC_PATH = /^\\\\[^\\]+\\/u;
/** Characters a custom pattern may use (no path separators, no `..`). */
const GLOB_CHARS = /^[\w\s.*?{},[\]!()+@#&'~-]+$/u;

/** `/Users/me/Downloads/` → `Downloads`; `C:\Users\me` → `me`. */
export const baseName = (path: string): string =>
  path.split(PATH_SEPARATORS).filter(Boolean).at(-1) ?? path;

/** An absolute path on macOS / Linux (`/…`) or Windows (`C:\…`, `\\server\…`). */
export const isAbsolutePath = (path: string): boolean =>
  path.startsWith("/") || WINDOWS_ABSOLUTE.test(path) || UNC_PATH.test(path);

const cleanPath = (path: string): string => {
  const trimmed = path.trim();
  const stripped = trimmed.replace(TRAILING_SEPARATORS, "");
  // `/` and `C:\` stay as they are.
  return stripped.length === 0 || stripped.endsWith(":") ? trimmed : stripped;
};

/** Plain names of the file types, for the picker and descriptions. */
export const FILE_TYPE_LABELS: Record<FolderFileType, string> = {
  any: "Any file",
  pdf: "PDFs",
  images: "Images",
  documents: "Documents",
  custom: "Files matching a pattern",
};

/** Singular, for "When a PDF is added". */
const FILE_TYPE_ONE: Record<FolderFileType, string> = {
  any: "a file",
  pdf: "a PDF",
  images: "an image",
  documents: "a document",
  custom: "a file",
};

const CHANGE_VERBS: Record<FolderChange, string> = {
  added: "added to",
  changed: "changed in",
  deleted: "removed from",
};

type CleanResult<T> = { error: string } | { ok: T };

const checkFolderPath = (path: string, what: string): string | null => {
  if (path.length === 0) {
    return `Choose the ${what}.`;
  }
  if (path.length > FOLDER_PATH_MAX) {
    return `The ${what}'s path is too long.`;
  }
  if (!isAbsolutePath(path)) {
    return `Use the ${what}'s full path (pick it with Browse…).`;
  }
  return null;
};

const cleanGlob = (glob: string | undefined): CleanResult<string> => {
  const trimmed = glob?.trim() ?? "";
  if (trimmed.length === 0) {
    return { error: "Type a pattern, e.g. *.csv or invoice-*.pdf." };
  }
  if (trimmed.length > FOLDER_GLOB_MAX) {
    return { error: `Keep the pattern under ${FOLDER_GLOB_MAX} characters.` };
  }
  if (!GLOB_CHARS.test(trimmed) || trimmed.includes("..")) {
    return {
      error:
        "A pattern matches file names only, e.g. *.csv or invoice-*.{pdf,png}.",
    };
  }
  return { ok: trimmed };
};

const clampInt = (value: number, min: number, max: number, fallback: number) =>
  Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : fallback;

const cleanFolder = (trigger: FolderTrigger): CleanResult<FolderTrigger> => {
  const path = cleanPath(trigger.path);
  const pathError = checkFolderPath(path, "folder to watch");
  if (pathError) {
    return { error: pathError };
  }
  const destination = trigger.destination
    ? cleanPath(trigger.destination)
    : undefined;
  if (destination) {
    const destinationError = checkFolderPath(destination, "destination folder");
    if (destinationError) {
      return { error: destinationError };
    }
  }
  const changes = [...new Set(trigger.changes)];
  if (changes.length === 0) {
    return { error: "Pick at least one change to react to." };
  }
  let glob: string | undefined;
  if (trigger.fileTypes === "custom") {
    const cleaned = cleanGlob(trigger.glob);
    if ("error" in cleaned) {
      return cleaned;
    }
    glob = cleaned.ok;
  }
  return {
    ok: {
      kind: "folder",
      path,
      fileTypes: trigger.fileTypes,
      ...(glob ? { glob } : {}),
      changes,
      subfolders: trigger.subfolders,
      settleSeconds: clampInt(
        trigger.settleSeconds,
        0,
        SETTLE_SECONDS_MAX,
        SETTLE_SECONDS_DEFAULT
      ),
      catchUp: trigger.catchUp,
      ...(destination ? { destination } : {}),
      maxPerMinute: clampInt(
        trigger.maxPerMinute,
        1,
        MAX_PER_MINUTE_MAX,
        MAX_PER_MINUTE_DEFAULT
      ),
    },
  };
};

const cleanScript = (trigger: ScriptTrigger): CleanResult<ScriptTrigger> => {
  const code = trigger.code.trim();
  if (code.length === 0) {
    return { error: "The check is empty: describe the condition again." };
  }
  if (code.length > WATCHER_CODE_MAX) {
    return { error: "The check is too long: describe a simpler condition." };
  }
  return {
    ok: {
      kind: "script",
      code,
      everySeconds: clampInt(
        trigger.everySeconds,
        WATCH_EVERY_MIN,
        WATCH_EVERY_MAX,
        WATCH_EVERY_DEFAULT
      ),
      network: trigger.network,
      cooldownSeconds: clampInt(
        trigger.cooldownSeconds,
        0,
        WATCH_COOLDOWN_MAX,
        WATCH_COOLDOWN_DEFAULT
      ),
    },
  };
};

/**
 * The stored form of a trigger, or why it can't be saved. Folder triggers
 * and written checks need the desktop app (the computer is only reachable
 * there).
 */
export const cleanTrigger = (
  trigger: RoutineTrigger,
  opts: { desktop: boolean }
): CleanResult<RoutineTrigger> => {
  switch (trigger.kind) {
    case "folder":
      if (!opts.desktop) {
        return {
          error:
            "Folder routines need the Handoff desktop app: it watches the folder on your computer.",
        };
      }
      return cleanFolder(trigger);
    case "script":
      if (!opts.desktop) {
        return {
          error:
            "Watching for that needs the Handoff desktop app: it checks on your computer.",
        };
      }
      return cleanScript(trigger);
    case "form_entry":
      return {
        ok: {
          kind: "form_entry",
          ...(trigger.artifactId?.trim()
            ? { artifactId: trigger.artifactId.trim() }
            : {}),
          ...(trigger.artifactTitle?.trim()
            ? { artifactTitle: trigger.artifactTitle.trim().slice(0, 120) }
            : {}),
        },
      };
    default:
      return { ok: trigger };
  }
};

const changesText = (changes: readonly FolderChange[]): string => {
  const verbs = changes.map((change) => CHANGE_VERBS[change]);
  if (verbs.length <= 1) {
    return verbs[0] ?? "added to";
  }
  return `${verbs.slice(0, -1).join(", ")} or ${verbs.at(-1)}`;
};

const folderFiles = (trigger: FolderTrigger): string =>
  trigger.fileTypes === "custom" && trigger.glob
    ? `a file matching ${trigger.glob}`
    : FILE_TYPE_ONE[trigger.fileTypes];

/**
 * One plain line for what starts a run: "When a PDF is added to
 * Downloads", "When a task finishes". `schedule` reads the caller's
 * schedule line instead.
 */
export const describeTrigger = (
  trigger: RoutineTrigger,
  scheduleLine: string
): string => {
  switch (trigger.kind) {
    case "schedule":
      return scheduleLine;
    case "folder":
      return `When ${folderFiles(trigger)} is ${changesText(trigger.changes)} ${baseName(trigger.path)}`;
    case "form_entry":
      return trigger.artifactTitle
        ? `When ${trigger.artifactTitle} gets a new entry`
        : "When a form or table gets a new entry";
    case "task_finished": {
      if (trigger.outcome === "done") {
        return "When a task is done";
      }
      return trigger.outcome === "failed"
        ? "When a task fails"
        : "When a task finishes";
    }
    case "inbox_message":
      return "When something lands in your Inbox";
    case "script":
      return "When the condition you described comes true";
    default:
      return "Only when you press Run now";
  }
};

/** "PDF", "Image", "Document", else the extension in capitals, else "File". */
export const fileTypeName = (name: string): string => {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  if (ext === "pdf") {
    return "PDF";
  }
  if (IMAGE_EXTENSIONS.has(ext)) {
    return "Image";
  }
  if (DOCUMENT_EXTENSIONS.has(ext)) {
    return "Document";
  }
  return ext ? ext.toUpperCase() : "File";
};

export const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "heic",
  "heif",
  "bmp",
  "tif",
  "tiff",
  "svg",
  "avif",
  "raw",
  "cr2",
  "nef",
  "arw",
  "dng",
]);

export const DOCUMENT_EXTENSIONS: ReadonlySet<string> = new Set([
  "pdf",
  "doc",
  "docx",
  "odt",
  "rtf",
  "txt",
  "md",
  "pages",
  "xls",
  "xlsx",
  "ods",
  "csv",
  "numbers",
  "ppt",
  "pptx",
  "odp",
  "key",
  "epub",
]);

const KB = 1024;
const MB = KB * KB;

/** 1.2 MB, 340 KB, 12 bytes. */
export const formatBytes = (bytes: number): string => {
  if (bytes >= MB) {
    return `${(bytes / MB).toFixed(1)} MB`;
  }
  if (bytes >= KB) {
    return `${Math.round(bytes / KB)} KB`;
  }
  return `${bytes} bytes`;
};

const VALUES_SHOWN = 20;
const VALUE_MAX = 300;

const eventLines = (event: RoutineEvent): string[] => {
  const lines: string[] = [];
  if (event.file) {
    const { file } = event;
    lines.push(
      `- File: ${file.path}`,
      `- Name: ${file.name}`,
      `- Type: ${file.type}`,
      ...(file.size === undefined ? [] : [`- Size: ${formatBytes(file.size)}`]),
      `- Change: ${file.change}`,
      `- Watched folder: ${file.folder}`
    );
  }
  if (event.artifactId) {
    lines.push(
      `- Form or table: ${event.artifactTitle ?? event.artifactId} (${event.artifactId})`
    );
  }
  if (event.rowId) {
    lines.push(`- Entry: ${event.rowId}`);
  }
  for (const [column, value] of Object.entries(event.values ?? {}).slice(
    0,
    VALUES_SHOWN
  )) {
    lines.push(`  - ${column}: ${value.slice(0, VALUE_MAX)}`);
  }
  if (event.threadKey) {
    lines.push(
      `- Task: ${event.threadKey}${event.threadTitle ? ` ${event.threadTitle}` : ""}`
    );
  }
  if (event.outcome) {
    lines.push(`- Outcome: ${event.outcome}`);
  }
  // A check's summary is its details: "What happened" already says them.
  if (event.details && event.details !== event.summary) {
    lines.push(`- Details: ${event.details.slice(0, VALUE_MAX)}`);
  }
  if (event.title && !event.file) {
    lines.push(`- Message: ${event.title}`);
  }
  return lines;
};

const folderRules = (trigger: FolderTrigger): string[] => {
  const allowed = [trigger.path, trigger.destination].filter(
    (path): path is string => Boolean(path)
  );
  return [
    "",
    `You may only touch files in: ${allowed.join(" and ")}.`,
    "Move or rename files with move_file (it can make new folders inside those). Never delete a file: ask the person first.",
  ];
};

/**
 * The brief of an event run: the routine's instruction, then what
 * happened. Clipped to `max` (the instruction gives way, never the event).
 */
export const eventBrief = (
  prompt: string,
  event: RoutineEvent,
  trigger: RoutineTrigger,
  max: number
): string => {
  const context = [
    "",
    "---",
    `What happened: ${event.summary}`,
    ...eventLines(event),
    ...(trigger.kind === "folder" ? folderRules(trigger) : []),
  ].join("\n");
  const room = Math.max(0, max - context.length);
  return `${prompt.slice(0, room)}${context}`.slice(0, max);
};

/** The run thread's title: "Rename and file PDFs · invoice.pdf". */
export const eventRunLabel = (event: RoutineEvent): string => {
  if (event.file) {
    return event.file.name;
  }
  if (event.threadKey) {
    return event.threadKey;
  }
  if (event.artifactTitle) {
    return `${event.artifactTitle} entry`;
  }
  // A written check: what it saw ("Connected to Cafe-Mocha"), never "event".
  return event.title ?? event.summary;
};
