import { z } from "zod";

// A custom app's files (appModel kind "custom"). A custom app is either one
// HTML page (`html`) or a small site: `files`, a map of relative paths to
// their text (pages, CSS and JS modules, SVG, JSON; images and fonts as
// base64), with `entry` as the first page. The web app serves the files
// into the app's sandbox (lib/custom-app-files.ts): links between pages,
// stylesheets, scripts, module imports and images resolve against this
// map, never the network.
//
// Here: the limits, path rules and resolution, the checks checkApp runs,
// and the file edits update_app applies (add, patch, delete, rename one
// file without resending the rest). Free of server imports: the web app
// uses it too.

// ---- Limits ------------------------------------------------------------------------------

export const CUSTOM_FILES_MAX = 40;
/** Characters in one file (base64 counts as written). */
export const CUSTOM_FILE_MAX = 200_000;
/** Characters in all of an app's files together. */
export const CUSTOM_FILES_TOTAL_MAX = 400_000;
export const CUSTOM_PATH_MAX = 120;
export const CUSTOM_PATH_DEPTH_MAX = 6;
export const FILE_EDITS_MAX = 50;
export const DEFAULT_ENTRY = "index.html";

// ---- Types of file --------------------------------------------------------------------------

interface FileType {
  binary: boolean;
  mime: string;
}

const text = (mime: string): FileType => ({ mime, binary: false });
const binary = (mime: string): FileType => ({ mime, binary: true });

/** The kinds of file an app may hold, by extension. */
export const FILE_TYPES: Record<string, FileType> = {
  html: text("text/html"),
  htm: text("text/html"),
  css: text("text/css"),
  js: text("text/javascript"),
  mjs: text("text/javascript"),
  json: text("application/json"),
  svg: text("image/svg+xml"),
  txt: text("text/plain"),
  md: text("text/markdown"),
  csv: text("text/csv"),
  png: binary("image/png"),
  jpg: binary("image/jpeg"),
  jpeg: binary("image/jpeg"),
  gif: binary("image/gif"),
  webp: binary("image/webp"),
  ico: binary("image/x-icon"),
  woff: binary("font/woff"),
  woff2: binary("font/woff2"),
};

export const extensionOf = (path: string): string => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

export const fileTypeOf = (path: string): FileType | undefined =>
  FILE_TYPES[extensionOf(path)];

export const isPagePath = (path: string): boolean => {
  const extension = extensionOf(path);
  return extension === "html" || extension === "htm";
};

export const isScriptPath = (path: string): boolean => {
  const extension = extensionOf(path);
  return extension === "js" || extension === "mjs";
};

// ---- Paths ----------------------------------------------------------------------------------

const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/u;
const BASE64 = /^[A-Za-z0-9+/\s]*={0,2}\s*$/u;
const SCHEME = /^[a-z][a-z0-9+.-]*:/iu;

/** Why a file path isn't allowed, or null when it is. */
export const pathError = (path: string): string | null => {
  if (path.length === 0) {
    return "a file needs a path";
  }
  if (path.length > CUSTOM_PATH_MAX) {
    return `the path is longer than ${CUSTOM_PATH_MAX} characters`;
  }
  if (path.startsWith("/")) {
    return 'paths are relative to the app: drop the leading "/"';
  }
  const segments = path.split("/");
  if (segments.length > CUSTOM_PATH_DEPTH_MAX) {
    return `at most ${CUSTOM_PATH_DEPTH_MAX} folders deep`;
  }
  if (segments.some((part) => part === ".." || part === ".")) {
    return 'use a plain path from the app\'s root, without "." or ".."';
  }
  if (!segments.every((part) => SEGMENT.test(part))) {
    return "use letters, digits, '.', '_' and '-' in each part of the path";
  }
  if (!fileTypeOf(path)) {
    return `".${extensionOf(path) || "?"}" files aren't allowed (use ${Object.keys(FILE_TYPES).join(", ")})`;
  }
  return null;
};

export interface ResolvedPath {
  hash: string;
  path: string;
  search: string;
}

const splitOff = (raw: string, mark: string): [string, string] => {
  const at = raw.indexOf(mark);
  return at === -1 ? [raw, ""] : [raw.slice(0, at), raw.slice(at)];
};

const decoded = (raw: string): string | null => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
};

/**
 * A reference in a file (a link, a stylesheet, an import, an image) as a
 * path in the app, relative to the file it is in; null when it points
 * outside the app (another site, a scheme, above the root).
 */
export const resolveAppPath = (
  from: string,
  ref: string
): ResolvedPath | null => {
  const trimmed = ref.trim();
  if (!trimmed || SCHEME.test(trimmed) || trimmed.startsWith("//")) {
    return null;
  }
  const [beforeHash, hash] = splitOff(trimmed, "#");
  const [rawPath, search] = splitOff(beforeHash, "?");
  if (!rawPath) {
    return { path: from, search, hash };
  }
  const name = decoded(rawPath);
  if (name === null) {
    return null;
  }
  const parts = name.startsWith("/")
    ? []
    : from.split("/").slice(0, -1).filter(Boolean);
  for (const part of name.split("/")) {
    if (part === "..") {
      if (parts.length === 0) {
        return null;
      }
      parts.pop();
    } else if (part !== "." && part !== "") {
      parts.push(part);
    }
  }
  const path =
    name.endsWith("/") || parts.length === 0
      ? [...parts, DEFAULT_ENTRY].join("/")
      : parts.join("/");
  return { path, search, hash };
};

// ---- An app's files ------------------------------------------------------------------------

export interface CustomFiles {
  entry?: string | undefined;
  files?: Record<string, string> | undefined;
  html?: string | undefined;
}

/** Every custom app as files: a one-page app is its `index.html`. */
export const appFilesOf = (
  app: CustomFiles
): { entry: string; files: Record<string, string> } =>
  app.files
    ? { files: app.files, entry: app.entry ?? DEFAULT_ENTRY }
    : { files: { [DEFAULT_ENTRY]: app.html ?? "" }, entry: DEFAULT_ENTRY };

const count = (n: number): string => n.toLocaleString("en-US");

/** What's wrong with a custom app's files (checkApp lists these). */
const oneFileErrors = (path: string, content: string): string[] => {
  const wrong = pathError(path);
  if (wrong) {
    return [`files.${path}: ${wrong}`];
  }
  const errors: string[] = [];
  if (content.length > CUSTOM_FILE_MAX) {
    errors.push(
      `files.${path}: ${count(content.length)} characters; at most ${count(CUSTOM_FILE_MAX)} in one file (split it)`
    );
  }
  if (fileTypeOf(path)?.binary && !BASE64.test(content)) {
    errors.push(`files.${path}: a .${extensionOf(path)} file is base64`);
  }
  return errors;
};

const entryErrors = (
  files: Record<string, string>,
  entry: string
): string[] => {
  const paths = Object.keys(files);
  if (!isPagePath(entry)) {
    return [`entry: "${entry}" isn't an .html page`];
  }
  if (paths.length > 0 && files[entry] === undefined) {
    return [
      `entry: there's no "${entry}" in files (has ${paths.slice(0, 8).join(", ")})`,
    ];
  }
  return [];
};

const singlePageErrors = (app: CustomFiles): string[] => {
  if (app.html === undefined) {
    return ["html: give the page as html, or several files as files"];
  }
  return app.entry === undefined
    ? []
    : ["entry: only an app with files has an entry"];
};

/** What's wrong with a custom app's files (checkApp lists these). */
export const fileErrors = (app: CustomFiles): string[] => {
  if (app.files === undefined) {
    return singlePageErrors(app);
  }
  if (app.html !== undefined) {
    return ["html: give html (one page) or files (several), not both"];
  }
  const errors: string[] = [];
  const paths = Object.keys(app.files);
  if (paths.length === 0) {
    errors.push("files: give at least the entry page");
  }
  if (paths.length > CUSTOM_FILES_MAX) {
    errors.push(`files: at most ${CUSTOM_FILES_MAX} (has ${paths.length})`);
  }
  let total = 0;
  for (const [path, content] of Object.entries(app.files)) {
    total += content.length;
    errors.push(...oneFileErrors(path, content));
  }
  if (total > CUSTOM_FILES_TOTAL_MAX) {
    errors.push(
      `files: ${count(total)} characters in all; at most ${count(CUSTOM_FILES_TOTAL_MAX)}`
    );
  }
  errors.push(...entryErrors(app.files, app.entry ?? DEFAULT_ENTRY));
  return errors;
};

// ---- Edits (update_app's `files`) -----------------------------------------------------------

const filePath = z
  .string()
  .min(1)
  .describe('A path in the app, e.g. "js/app.js".');

// Each text field's max is the app's whole size: applying the edit checks
// the file's own limit (CUSTOM_FILE_MAX) with a clearer message.
export const fileEditSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("write"),
    path: filePath,
    content: z
      .string()
      .max(CUSTOM_FILES_TOTAL_MAX)
      .describe("The whole file (adds it or replaces it)."),
  }),
  z.object({
    op: z.literal("edit"),
    path: filePath,
    find: z
      .string()
      .min(1)
      .max(CUSTOM_FILES_TOTAL_MAX)
      .describe("Exact text in the file, found once."),
    replace: z
      .string()
      .max(CUSTOM_FILES_TOTAL_MAX)
      .describe("What it becomes."),
  }),
  z.object({ op: z.literal("delete"), path: filePath }),
  z.object({ op: z.literal("rename"), path: filePath, to: filePath }),
]);
export type FileEdit = z.infer<typeof fileEditSchema>;

const timesIn = (haystack: string, needle: string): number => {
  let times = 0;
  let at = haystack.indexOf(needle);
  while (at !== -1) {
    times += 1;
    at = haystack.indexOf(needle, at + needle.length);
  }
  return times;
};

const applyEdit = (
  files: Record<string, string>,
  edit: FileEdit,
  at: string
): string | undefined => {
  const exists = files[edit.path] !== undefined;
  if (edit.op === "write") {
    const wrong = pathError(edit.path);
    if (wrong) {
      throw new Error(`${at}: ${wrong}.`);
    }
    files[edit.path] = edit.content;
    return;
  }
  if (!exists) {
    const known = Object.keys(files).slice(0, 12).join(", ");
    throw new Error(`${at}: there's no "${edit.path}" (has ${known}).`);
  }
  if (edit.op === "delete") {
    delete files[edit.path];
    return;
  }
  if (edit.op === "rename") {
    const wrong = pathError(edit.to);
    if (wrong) {
      throw new Error(`${at}: ${wrong}.`);
    }
    if (files[edit.to] !== undefined) {
      throw new Error(`${at}: "${edit.to}" is already there.`);
    }
    files[edit.to] = files[edit.path] ?? "";
    delete files[edit.path];
    return edit.to;
  }
  const current = files[edit.path] ?? "";
  const times = timesIn(current, edit.find);
  if (times !== 1) {
    throw new Error(
      times === 0
        ? `${at}: the text to find isn't in ${edit.path} (read_artifact shows it as it is now).`
        : `${at}: the text to find is in ${edit.path} ${times} times; give more of it so it's found once.`
    );
  }
  files[edit.path] = current.replace(edit.find, () => edit.replace);
};

/**
 * A custom app with file edits applied, in order (not yet checked). A
 * one-page app becomes a multi-file app with its page as `index.html`.
 */
export const applyFileEdits = <App extends CustomFiles>(
  app: App,
  edits: readonly FileEdit[]
): App => {
  if (edits.length > FILE_EDITS_MAX) {
    throw new Error(`At most ${FILE_EDITS_MAX} file edits at once.`);
  }
  const start = appFilesOf(app);
  const files = { ...start.files };
  let { entry } = start;
  for (const [index, edit] of edits.entries()) {
    const renamed = applyEdit(
      files,
      edit,
      `files[${index}] (${edit.op} ${edit.path})`
    );
    if (renamed && edit.path === entry) {
      entry = renamed;
    }
  }
  const { html: _html, ...rest } = app;
  return {
    ...rest,
    files,
    ...(entry === DEFAULT_ENTRY ? { entry: undefined } : { entry }),
  } as App;
};

/** One line per file for an agent: its path and size. */
export const fileListText = (app: CustomFiles): string => {
  const { files, entry } = appFilesOf(app);
  return Object.entries(files)
    .map(
      ([path, content]) =>
        `${path} (${count(content.length)} chars${path === entry ? ", entry" : ""})`
    )
    .join(", ");
};
