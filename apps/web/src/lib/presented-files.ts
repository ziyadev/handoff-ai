import type {
  PresentedFile,
  PresentedFileKind,
} from "@handoff/backend/convex/presentedFileModel";

/**
 * Files an agent presents in a message: what it made (a report, an image, a
 * video, a folder) shown as something to click and see, not a pasted path.
 *
 * The host decides what a message presents: the local runtime stats the
 * paths a reply links (keeping a copy of what was made in a sandbox) and the
 * stored row carries them as `attachments` (`PresentedFile`,
 * @handoff/backend presentedFileModel.ts). Here: reading them off a row,
 * matching a path in the text to one of them (inline chips), labels and the
 * viewer's keys. lib/local-files.ts loads the bytes.
 */

/** Text and code over this open in the default app instead of the viewer. */
export const TEXT_PREVIEW_LIMIT = 2 * 1024 * 1024;

/** A row's presented files; `undefined` when it has none. */
export const presentedFilesOf = (row: {
  attachments?: PresentedFile[];
}): PresentedFile[] | undefined =>
  row.attachments && row.attachments.length > 0 ? row.attachments : undefined;

// ---- Paths in message text -----------------------------------------------------------

const WINDOWS_DRIVE = /^[A-Za-z]:[\\/]/u;
const FILE_URL_DRIVE = /^\/[A-Za-z]:\//u;
const FILE_SCHEME = /^file:/iu;
const BACKSLASHES = /\\/gu;
const REPEATED_SLASHES = /\/{2,}/gu;
const TRAILING_SLASHES = /(?<=.)\/+$/u;

/**
 * The absolute local path a link target or code span names: `file://` URLs
 * (percent-decoded, `file:///C:/…` as `C:/…`), POSIX `/…` and Windows
 * `C:\…` or `C:/…`. `undefined` for anything else (relative paths, URLs).
 */
export const localPathOf = (raw: string): string | undefined => {
  const value = raw.trim();
  if (FILE_SCHEME.test(value)) {
    try {
      const url = new URL(value);
      if (url.host && url.host !== "localhost") {
        return;
      }
      const path = decodeURIComponent(url.pathname);
      if (!path || path === "/") {
        return;
      }
      return FILE_URL_DRIVE.test(path) ? path.slice(1) : path;
    } catch {
      return;
    }
  }
  if (WINDOWS_DRIVE.test(value)) {
    return value;
  }
  if (value.startsWith("/") && !value.startsWith("//")) {
    return value;
  }
};

/** A path as the host stores it: forward slashes, none repeated or trailing. */
const comparablePath = (path: string): string => {
  const slashes = path
    .replace(BACKSLASHES, "/")
    .replace(REPEATED_SLASHES, "/")
    .replace(TRAILING_SLASHES, "");
  return WINDOWS_DRIVE.test(slashes)
    ? `${slashes.charAt(0).toUpperCase()}${slashes.slice(1)}`
    : slashes;
};

/**
 * The presented file a path in the text names: by its path, or by the path
 * the reply gave a file that was copied out of an agent's sandbox (`source`).
 */
export const presentedFileAt = (
  files: readonly PresentedFile[],
  path: string
): PresentedFile | undefined => {
  const wanted = comparablePath(path);
  return files.find((file) => file.path === wanted || file.source === wanted);
};

/** Spelled out: a template literal can't hold a bare one. */
const BACKTICK = "`";

/**
 * Bare local paths in prose (one alternative of the inline Markdown pattern):
 * POSIX `/a/b.ext` or Windows `C:\a\b`, not inside a word or URL, ending
 * before trailing punctuation.
 */
export const BARE_PATH_SOURCE = String.raw`(?<![\w/.:~\-\\])(?:\/|[A-Za-z]:[\\/])[^\s<>()\[\]${BACKTICK}'"*|]*[^\s<>()\[\]${BACKTICK}'"*|.,;:!?]`;

/** `file://` URLs in prose, ending before trailing punctuation. */
export const FILE_URL_SOURCE = String.raw`file:\/\/[^\s<>()${BACKTICK}'"]*[^\s<>()${BACKTICK}'".,;:!?]`;

// ---- Labels ----------------------------------------------------------------------------

const KIND_LABELS: Readonly<Record<PresentedFileKind, string>> = {
  image: "Image",
  video: "Video",
  audio: "Audio",
  pdf: "PDF",
  markdown: "Markdown",
  html: "HTML",
  code: "Code",
  text: "Text",
  folder: "Folder",
  other: "File",
};

export const kindLabel = (kind: PresentedFileKind): string => KIND_LABELS[kind];

const KB = 1024;
const MB = KB * KB;
const GB = MB * KB;

/** "2.4 MB", "18 KB", "312 B"; "" when the size isn't known. */
export const formatFileSize = (bytes: number): string => {
  if (bytes < 0 || !Number.isFinite(bytes)) {
    return "";
  }
  if (bytes >= GB) {
    return `${(bytes / GB).toFixed(1)} GB`;
  }
  if (bytes >= MB) {
    return `${(bytes / MB).toFixed(1)} MB`;
  }
  if (bytes >= KB) {
    return `${Math.round(bytes / KB)} KB`;
  }
  return `${bytes} B`;
};

/** Kinds whose preview reads the whole file as text. */
export const isTextKind = (kind: PresentedFileKind): boolean =>
  kind === "markdown" || kind === "code" || kind === "text";

/** Text too big to show: open it in the default app instead. */
export const isTooLargeForPreview = (file: PresentedFile): boolean =>
  isTextKind(file.kind) && file.size > TEXT_PREVIEW_LIMIT;

// ---- Viewer keys -----------------------------------------------------------------------

/**
 * Where an arrow key moves the viewer among `count` files from `index`:
 * Left back, Right on (Up and Down stay with scrolling). `undefined` when
 * the key doesn't move it: another key, a single file, or already at that end.
 */
export const viewerStep = (
  key: string,
  index: number,
  count: number
): number | undefined => {
  let next: number | undefined;
  if (key === "ArrowLeft") {
    next = index - 1;
  } else if (key === "ArrowRight") {
    next = index + 1;
  }
  if (next === undefined || next < 0 || next >= count) {
    return;
  }
  return next;
};

const TYPING_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT", "VIDEO", "AUDIO"]);

/**
 * Keys that a focused field or media control uses itself (seeking a video,
 * moving a caret) don't move the viewer.
 */
export const keepsArrowKeys = (target: {
  isContentEditable?: boolean;
  tagName?: string;
}): boolean =>
  target.isContentEditable === true || TYPING_TAGS.has(target.tagName ?? "");

// ---- Names in message text -------------------------------------------------------------

const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/gu;
/** Shorter names would match ordinary words ("a.b"). */
const MIN_NAME_LENGTH = 3;

/**
 * Files merged once by path: `first` wins, then `rest` in order. Keeps the
 * first list's own order.
 */
export const mergeFiles = (
  first: readonly PresentedFile[],
  rest: readonly PresentedFile[]
): PresentedFile[] => {
  const seen = new Set(first.map((file) => file.path));
  const merged = [...first];
  for (const file of rest) {
    if (!seen.has(file.path)) {
      seen.add(file.path);
      merged.push(file);
    }
  }
  return merged;
};

/**
 * The file a name in prose means ("The list is in orders.md"): the first of
 * `files` with that name (case-insensitive), so a message's own file wins
 * over one the rest of the task made.
 */
export const presentedFileNamed = (
  files: readonly PresentedFile[],
  name: string
): PresentedFile | undefined => {
  const wanted = name.toLowerCase();
  return files.find((file) => file.name.toLowerCase() === wanted);
};

/**
 * A pattern for the names of `files` as words in prose (longest first, so
 * "notes final.md" beats "final.md"), not glued to a path, word or URL.
 * `undefined` when there is no name worth matching.
 */
export const fileNamePattern = (
  files: readonly PresentedFile[]
): RegExp | undefined => {
  const names = [
    ...new Set(
      files
        .filter((file) => file.kind !== "folder")
        .map((file) => file.name)
        .filter((name) => name.length >= MIN_NAME_LENGTH && name.includes("."))
    ),
  ].sort((a, b) => b.length - a.length);
  if (names.length === 0) {
    return;
  }
  const alternatives = names
    .map((name) => name.replace(REGEX_SPECIAL, String.raw`\$&`))
    .join("|");
  return new RegExp(
    String.raw`(?<![\w/\\.:~-])(?:${alternatives})(?![\w/\\-]|\.\w)`,
    "giu"
  );
};

/** Every file the rows present, newest row first, each once. */
export const filesOfRows = (
  rows: readonly { attachments?: PresentedFile[] }[]
): PresentedFile[] => {
  let files: PresentedFile[] = [];
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const own = rows[index]?.attachments;
    if (own && own.length > 0) {
      files = mergeFiles(files, own);
    }
  }
  return files;
};
