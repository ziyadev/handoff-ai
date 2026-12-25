/**
 * Files an agent presents in a message: what it made (a report, an image, a
 * video, a folder) shown as something to click and see, not a pasted path.
 *
 * `PresentedFile` is the contract with the host: messages carry
 * `attachments: PresentedFile[]`, and the local runtime serves the bytes
 * (lib/local-files.ts). Messages without the field still work: absolute
 * paths and `file://` links in their text become inline file chips
 * (`localPathOf`, `isLikelyLocalPath`, `fileFromPath`).
 */

export const PRESENTED_FILE_KINDS = [
  "image",
  "video",
  "audio",
  "pdf",
  "markdown",
  "html",
  "code",
  "text",
  "folder",
  "other",
] as const;

export type PresentedFileKind = (typeof PRESENTED_FILE_KINDS)[number];

export interface PresentedFile {
  /** Display kind (the host's verdict; `detectKind` for parsed paths). */
  kind: PresentedFileKind;
  /** The content type, or "" when unknown. */
  mime: string;
  /** Last path segment. */
  name: string;
  /** Absolute path on this computer. */
  path: string;
  /** Bytes; `UNKNOWN_SIZE` for a path read out of message text. */
  size: number;
}

/** Size of a file only known by its path (parsed from text). */
export const UNKNOWN_SIZE = -1;

/** Text and code over this open in the default app instead of the viewer. */
export const TEXT_PREVIEW_LIMIT = 2 * 1024 * 1024;

const EXTENSION_KINDS: Readonly<Record<string, PresentedFileKind>> = {
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  avif: "image",
  svg: "image",
  bmp: "image",
  ico: "image",
  mp4: "video",
  m4v: "video",
  mov: "video",
  webm: "video",
  ogv: "video",
  mp3: "audio",
  wav: "audio",
  ogg: "audio",
  oga: "audio",
  m4a: "audio",
  aac: "audio",
  flac: "audio",
  opus: "audio",
  pdf: "pdf",
  md: "markdown",
  markdown: "markdown",
  mdx: "markdown",
  html: "html",
  htm: "html",
  txt: "text",
  log: "text",
  csv: "text",
  tsv: "text",
  env: "text",
  conf: "text",
  cfg: "text",
  diff: "text",
  patch: "text",
};

const CODE_EXTENSIONS = new Set([
  "ts",
  "tsx",
  "mts",
  "cts",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "json",
  "jsonc",
  "json5",
  "py",
  "rb",
  "go",
  "rs",
  "java",
  "kt",
  "swift",
  "c",
  "h",
  "cc",
  "cpp",
  "hpp",
  "cs",
  "php",
  "sh",
  "bash",
  "zsh",
  "fish",
  "ps1",
  "sql",
  "yaml",
  "yml",
  "toml",
  "ini",
  "xml",
  "css",
  "scss",
  "less",
  "vue",
  "svelte",
  "astro",
  "lua",
  "r",
  "dart",
  "scala",
  "ex",
  "exs",
  "erl",
  "hs",
  "ml",
  "clj",
  "gradle",
  "tf",
  "proto",
  "graphql",
  "gql",
  "zig",
  "nix",
]);

/** Files known by their whole name, with no extension. */
const NAME_KINDS: Readonly<Record<string, PresentedFileKind>> = {
  dockerfile: "code",
  makefile: "code",
  procfile: "code",
  gemfile: "code",
  rakefile: "code",
  justfile: "code",
  license: "text",
  readme: "text",
  changelog: "text",
};

const MIME_PREFIX_KINDS: readonly [string, PresentedFileKind][] = [
  ["image/", "image"],
  ["video/", "video"],
  ["audio/", "audio"],
  ["application/pdf", "pdf"],
  ["text/markdown", "markdown"],
  ["text/html", "html"],
  ["application/json", "code"],
  ["text/", "text"],
];

const SEPARATORS = /[\\/]+/u;
const TRAILING_SEPARATOR = /[\\/]$/u;

/** The last segment of a POSIX or Windows path ("" for a root). */
export const baseName = (path: string): string => {
  const parts = path.split(SEPARATORS).filter(Boolean);
  return parts.at(-1) ?? "";
};

/** Lower-case extension without the dot, or "" (dotfiles have none). */
export const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

/** The kind for a file name, then its content type; `undefined` if neither says. */
const kindFromNameOrMime = (
  name: string,
  mime: string
): PresentedFileKind | undefined => {
  const extension = extensionOf(name);
  if (extension) {
    const known = EXTENSION_KINDS[extension];
    if (known) {
      return known;
    }
    if (CODE_EXTENSIONS.has(extension)) {
      return "code";
    }
  }
  const byName = NAME_KINDS[name.toLowerCase()];
  if (byName) {
    return byName;
  }
  const type = mime.toLowerCase();
  return type
    ? MIME_PREFIX_KINDS.find(([prefix]) => type.startsWith(prefix))?.[1]
    : undefined;
};

/**
 * The kind of a path from its name: a trailing separator or a name with no
 * extension (that isn't a known file like `Makefile`) reads as a folder.
 */
export const detectKind = (path: string, mime = ""): PresentedFileKind => {
  if (TRAILING_SEPARATOR.test(path)) {
    return "folder";
  }
  const name = baseName(path);
  const kind = kindFromNameOrMime(name, mime);
  if (kind) {
    return kind;
  }
  return extensionOf(name) || mime ? "other" : "folder";
};

const isKind = (value: unknown): value is PresentedFileKind =>
  typeof value === "string" &&
  (PRESENTED_FILE_KINDS as readonly string[]).includes(value);

/** A file known only by its path (read out of message text). */
export const fileFromPath = (path: string): PresentedFile => ({
  kind: detectKind(path),
  mime: "",
  name: baseName(path) || path,
  path,
  size: UNKNOWN_SIZE,
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** One attachment as sent by the host, or `undefined` if it isn't one. */
const toPresentedFile = (value: unknown): PresentedFile | undefined => {
  if (!isRecord(value) || typeof value.path !== "string" || !value.path) {
    return;
  }
  const { path } = value;
  const mime = typeof value.mime === "string" ? value.mime : "";
  return {
    kind: isKind(value.kind) ? value.kind : detectKind(path, mime),
    mime,
    name:
      typeof value.name === "string" && value.name
        ? value.name
        : baseName(path) || path,
    path,
    size:
      typeof value.size === "number" && Number.isFinite(value.size)
        ? value.size
        : UNKNOWN_SIZE,
  };
};

/**
 * A message's `attachments`, checked: rows from before the host sent them
 * (or with a malformed entry) still render. `undefined` when there are none.
 */
export const presentedFilesOf = (row: object): PresentedFile[] | undefined => {
  const value: unknown = (row as { attachments?: unknown }).attachments;
  if (!Array.isArray(value)) {
    return;
  }
  const files: PresentedFile[] = [];
  for (const item of value) {
    const file = toPresentedFile(item);
    if (file) {
      files.push(file);
    }
  }
  return files.length > 0 ? files : undefined;
};

// ---- Paths in message text -----------------------------------------------------------

const WINDOWS_DRIVE = /^[A-Za-z]:[\\/]/u;
const FILE_URL_DRIVE = /^\/[A-Za-z]:\//u;
const FILE_SCHEME = /^file:/iu;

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

/** Top-level folders that make an extension-less POSIX path a real place. */
const KNOWN_ROOTS = new Set([
  "Users",
  "home",
  "tmp",
  "var",
  "private",
  "Volumes",
  "mnt",
  "opt",
  "root",
  "srv",
  "media",
  "workspace",
  "workspaces",
]);

/**
 * Whether a path from free text reads as a file on this computer rather than
 * a route or a word with a slash (`/api/users`, `and/or`): a Windows drive
 * path, or a POSIX path of two or more segments that names a file (an
 * extension or a known name) or starts at a home/temp/volume root.
 */
export const isLikelyLocalPath = (path: string): boolean => {
  if (WINDOWS_DRIVE.test(path)) {
    return baseName(path.slice(2)).length > 0;
  }
  if (!path.startsWith("/") || path.startsWith("//")) {
    return false;
  }
  const segments = path.split("/").filter(Boolean);
  if (segments.length < 2) {
    return false;
  }
  const last = segments.at(-1) ?? "";
  const namesFile =
    extensionOf(last) !== "" || NAME_KINDS[last.toLowerCase()] !== undefined;
  return namesFile || KNOWN_ROOTS.has(segments[0] ?? "");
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

const LOCAL_REF = new RegExp(
  String.raw`\[[^\]\n]+\]\((?:<(?<angle>[^>\n]+)>|(?<target>[^)\s]+))\)|${BACKTICK}(?<code>[^${BACKTICK}\n]+)${BACKTICK}|(?<fileUrl>${FILE_URL_SOURCE})|https?:\/\/[^\s<>()${BACKTICK}]+|(?<bare>${BARE_PATH_SOURCE})`,
  "gu"
);

const FENCED_BLOCK = /^\s*```[\s\S]*?^\s*```/gmu;

/**
 * Local files a message's text points at, in order and without repeats:
 * link targets, `file://` URLs, code spans and bare paths (fenced code is
 * skipped). The inline chips use the same rules (components/markdown.tsx).
 */
export const findLocalPaths = (text: string): string[] => {
  const found = new Set<string>();
  const prose = text.replace(FENCED_BLOCK, "");
  for (const match of prose.matchAll(LOCAL_REF)) {
    const groups = match.groups ?? {};
    const raw =
      groups.target ?? groups.angle ?? groups.code ?? groups.fileUrl ?? "";
    const path = groups.bare ?? localPathOf(raw);
    const fromText = groups.bare !== undefined || groups.code !== undefined;
    if (path && (!fromText || isLikelyLocalPath(path))) {
      found.add(path);
    }
  }
  return [...found];
};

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
