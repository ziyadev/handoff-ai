/**
 * Files an agent presents in its reply. Agents write normal replies: when
 * they mention a file they made, as a markdown link to an absolute path
 * (`[clip](file:///home/me/out/clip.mp4)`, `[plan](/home/me/plan.md)`) or a
 * bare absolute path, Handoff finds it here and shows it in the thread.
 * Pure: the local runtime stats what this finds (local/files.ts) and
 * reports only files that exist.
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

/** One file shown with a message (`attachments` on the stored message). */
export interface PresentedFile {
  /**
   * Left in a sandbox that goes when its session ends (too big to keep, or
   * the copy failed): it may stop opening later.
   */
  ephemeral?: true;
  kind: PresentedFileKind;
  /** The type `GET /files` serves it with (`inode/directory` for a folder). */
  mime: string;
  /** The file's name (last path segment). */
  name: string;
  /** Absolute path on the computer (forward slashes on Windows too). */
  path: string;
  /** Bytes (0 for a folder). */
  size: number;
  /**
   * The path the reply named, when `path` is the copy kept of a file made in
   * a sandbox (local/files.ts `keepPresentedFile`).
   */
  source?: string;
}

/** Files one message presents at most. */
export const MAX_PRESENTED_FILES = 20;
/** Longest path looked at. */
const MAX_PATH_LENGTH = 1024;

/** `[label](target)`; the target may be `<...>` (spaces) or carry a title. */
const MARKDOWN_LINK = /\[(?<label>[^\]\n]*)\]\((?<target>[^)\n]+)\)/gu;
/** `` `...` ``: a whole path in backticks may contain spaces. */
const CODE_SPAN = /`(?<code>[^`\n]+)`/gu;
/**
 * A bare `file://` URL or absolute path, after a start, space, quote,
 * bracket or colon-space. POSIX paths need a second segment (`/tmp/a`, not
 * `/a` or `/`), so prose like "and/or" or "1/2" never matches.
 */
const BARE_PATH =
  /(?<=^|[\s"'(<[{])(?<path>file:\/\/[^\s"'<>`)]+|[A-Za-z]:[\\/][^\s"'<>`|*?]+|\/[^\s"'<>`/]+\/[^\s"'<>`]+)/gu;
/** A link title after the target: `(path "title")`. */
const LINK_TITLE = /^(?<target>\S+)\s+(?:"[^"]*"|'[^']*')$/u;
const TRAILING_PUNCTUATION = /[.,;:!?'"]+$/u;
const WINDOWS_PATH = /^[A-Za-z]:[\\/]/u;
const FILE_URL_PREFIX = /^file:\/\//iu;
const FILE_URL_HOST = /^(?:localhost)?(?=\/)/iu;
const WINDOWS_URL_PATH = /^\/[A-Za-z]:\//u;
const BACKSLASHES = /\\/gu;
const REPEATED_SLASHES = /\/{2,}/gu;
const TRAILING_SLASHES = /(?<=.)\/+$/u;
// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/u;

const decode = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/** A path from a `file://` URL, or undefined for another host. */
const pathOfFileUrl = (url: string): string | undefined => {
  const rest = url.replace(FILE_URL_PREFIX, "");
  const host = FILE_URL_HOST.exec(rest);
  if (!host) {
    return;
  }
  const path = decode(rest.slice(host[0].length));
  // file:///C:/x -> C:/x
  return WINDOWS_URL_PATH.test(path) ? path.slice(1) : path;
};

/**
 * An absolute local path from a link target or a bare mention, normalized
 * (forward slashes, no repeated or trailing slashes), or undefined when it
 * isn't one: a web URL, a relative path, `..` segments, a network share.
 */
export const normalizePresentedPath = (raw: string): string | undefined => {
  let value = raw.trim();
  if (value.startsWith("<") && value.endsWith(">")) {
    value = value.slice(1, -1).trim();
  }
  const titled = LINK_TITLE.exec(value);
  if (titled?.groups?.target) {
    value = titled.groups.target;
  }
  let path: string | undefined;
  if (FILE_URL_PREFIX.test(value)) {
    path = pathOfFileUrl(value);
  } else if (WINDOWS_PATH.test(value) || value.startsWith("/")) {
    path = value.includes("%20") ? decode(value) : value;
  }
  if (
    !path ||
    path.length > MAX_PATH_LENGTH ||
    CONTROL_CHARS.test(path) ||
    path.startsWith("//") ||
    path.startsWith("\\\\")
  ) {
    return;
  }
  const normalized = path
    .replace(BACKSLASHES, "/")
    .replace(REPEATED_SLASHES, "/")
    .replace(TRAILING_SLASHES, "");
  if (normalized.split("/").includes("..") || normalized === "/") {
    return;
  }
  return WINDOWS_PATH.test(normalized)
    ? `${normalized.charAt(0).toUpperCase()}${normalized.slice(1)}`
    : normalized;
};

/** A bare mention without the sentence's punctuation after it. */
const trimMention = (mention: string): string => {
  let value = mention.replace(TRAILING_PUNCTUATION, "");
  // A `)` that closes a parenthesis opened before the path.
  while (
    value.endsWith(")") &&
    value.split("(").length < value.split(")").length
  ) {
    value = value.slice(0, -1).replace(TRAILING_PUNCTUATION, "");
  }
  return value;
};

/**
 * The absolute paths a reply mentions, in order, without duplicates (at
 * most MAX_PRESENTED_FILES): markdown link targets first, then whole code
 * spans, then bare paths and `file://` URLs in the rest of the text.
 */
export const extractFileRefs = (text: string): string[] => {
  const found: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string | undefined) => {
    const path = raw ? normalizePresentedPath(raw) : undefined;
    if (path && !seen.has(path) && found.length < MAX_PRESENTED_FILES) {
      seen.add(path);
      found.push(path);
    }
  };
  // Links and code spans are taken out so their text isn't read twice.
  const withoutLinks = text.replace(MARKDOWN_LINK, (...args) => {
    const groups = args.at(-1) as { label: string; target: string };
    add(groups.target);
    return " ";
  });
  const rest = withoutLinks.replace(CODE_SPAN, (match, ...args) => {
    const groups = args.at(-1) as { code: string };
    const code = groups.code.trim();
    if (normalizePresentedPath(code)) {
      add(code);
      return " ";
    }
    return match;
  });
  for (const match of rest.matchAll(BARE_PATH)) {
    add(trimMention(match.groups?.path ?? ""));
  }
  return found;
};

const IMAGE = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "bmp",
  "ico",
  "svg",
]);
const VIDEO = new Set(["mp4", "m4v", "webm", "mov", "ogv", "mkv"]);
const AUDIO = new Set([
  "mp3",
  "wav",
  "ogg",
  "oga",
  "m4a",
  "aac",
  "flac",
  "opus",
]);
const MARKDOWN = new Set(["md", "markdown", "mdx"]);
const HTML = new Set(["html", "htm"]);
const TEXT = new Set(["txt", "log", "csv", "tsv", "text"]);
const CODE = new Set([
  "ts",
  "tsx",
  "mts",
  "cts",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "json",
  "jsonl",
  "yaml",
  "yml",
  "toml",
  "ini",
  "xml",
  "css",
  "scss",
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
  "ps1",
  "sql",
  "lua",
  "dart",
  "vue",
  "svelte",
]);

const MIME: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  ogv: "video/ogg",
  mkv: "video/x-matroska",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  opus: "audio/opus",
  pdf: "application/pdf",
  md: "text/markdown",
  markdown: "text/markdown",
  mdx: "text/markdown",
  html: "text/html",
  htm: "text/html",
  txt: "text/plain",
  log: "text/plain",
  text: "text/plain",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  jsonl: "application/jsonl",
  xml: "application/xml",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  cjs: "text/javascript",
  yaml: "application/yaml",
  yml: "application/yaml",
};

export const FOLDER_MIME = "inode/directory";
const FALLBACK_MIME = "application/octet-stream";

/** The extension, lower case, without the dot ("" for none). */
const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

/** The last path segment. */
export const fileNameOf = (path: string): string =>
  path.split("/").filter(Boolean).at(-1) ?? path;

export const fileKindOf = (
  name: string,
  isFolder = false
): PresentedFileKind => {
  if (isFolder) {
    return "folder";
  }
  const extension = extensionOf(name);
  const kinds: [ReadonlySet<string>, PresentedFileKind][] = [
    [IMAGE, "image"],
    [VIDEO, "video"],
    [AUDIO, "audio"],
    [MARKDOWN, "markdown"],
    [HTML, "html"],
    [TEXT, "text"],
    [CODE, "code"],
  ];
  if (extension === "pdf") {
    return "pdf";
  }
  return kinds.find(([set]) => set.has(extension))?.[1] ?? "other";
};

/** The type a file is served with; code without its own type is plain text. */
export const mimeOf = (name: string, isFolder = false): string => {
  if (isFolder) {
    return FOLDER_MIME;
  }
  const extension = extensionOf(name);
  const known = MIME[extension];
  if (known) {
    return known;
  }
  return CODE.has(extension) ? "text/plain" : FALLBACK_MIME;
};

/**
 * A container that can stat the files a reply presents (the local
 * runtime's `HostContainer`); the Cloudflare one can't serve them.
 */
export interface FilePresenter {
  /** `threadId`: where sandbox files are kept (local/files.ts). */
  presentFiles: (text: string, threadId?: string) => PresentedFile[];
}

export const canPresentFiles = (
  container: unknown
): container is FilePresenter =>
  typeof container === "object" &&
  container !== null &&
  typeof (container as Partial<FilePresenter>).presentFiles === "function";
