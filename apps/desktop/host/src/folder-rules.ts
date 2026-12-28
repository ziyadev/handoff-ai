/**
 * Which files a folder routine reacts to (routine-watch.ts): the file-type
 * filter, a custom name pattern, and the files no routine should ever see
 * (downloads still in progress, editor locks and temp files, hidden and
 * system files). Pure: unit-tested in folder-rules.test.ts.
 */

export type FileTypes = "any" | "pdf" | "images" | "documents" | "custom";
export type FolderChange = "added" | "changed" | "deleted";

const IMAGE_EXTENSIONS = new Set([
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

const DOCUMENT_EXTENSIONS = new Set([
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

/** Downloads in progress and temp files, by extension (lower case). */
const PARTIAL_EXTENSIONS = new Set([
  "crdownload", // Chrome, Edge
  "part", // Firefox, wget, many tools
  "partial", // old Firefox, IE
  "download", // Safari
  "opdownload", // Opera
  "tmp",
  "temp",
  "swp",
  "swx",
  "aria2",
  "!ut", // uTorrent
  "!qb", // qBittorrent
  "filepart", // WinSCP
]);

/** System files that are never anyone's document. */
const SYSTEM_NAMES = new Set(["thumbs.db", "desktop.ini", "icon\r"]);

const PATH_SEPARATORS = /[\\/]/u;
/** `~$Report.docx` (Office lock), `.~lock.notes.odt#` (LibreOffice). */
const LOCK_PREFIXES = ["~$", ".~lock."];
/** `file.pdf.sb-1234abcd` (macOS safe-save temp). */
const SAFE_SAVE = /\.sb-[\da-z]+(?:-[\da-z]+)?$/iu;
/** `report.docx~` (backup), `#notes.txt#` (Emacs autosave). */
const EDITOR_TEMP = /(?:~|^#.*#)$/u;

export const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

export const baseName = (path: string): string =>
  path.split(PATH_SEPARATORS).filter(Boolean).at(-1) ?? path;

/**
 * A file no routine reacts to: hidden (`.name`), a lock or temp file, a
 * download still being written, a system file. `relative` is the path
 * inside the watched folder; anything inside a hidden or in-progress
 * folder (`x.download/`) is skipped too.
 */
export const isIgnoredFile = (relative: string): boolean => {
  const parts = relative.split(PATH_SEPARATORS).filter(Boolean);
  const name = parts.at(-1) ?? "";
  for (const folder of parts.slice(0, -1)) {
    if (folder.startsWith(".") || extensionOf(folder) === "download") {
      return true;
    }
  }
  if (name.startsWith(".")) {
    return true;
  }
  if (LOCK_PREFIXES.some((prefix) => name.startsWith(prefix))) {
    return true;
  }
  if (SYSTEM_NAMES.has(name.toLowerCase())) {
    return true;
  }
  if (SAFE_SAVE.test(name) || EDITOR_TEMP.test(name)) {
    return true;
  }
  return PARTIAL_EXTENSIONS.has(extensionOf(name));
};

const GLOB_SPECIAL = /[.+^$()|\\]/gu;

/** `[abc]` / `[!abc]` at `index`: the regex class and where it ends. */
const charClass = (
  glob: string,
  index: number
): { end: number; out: string } => {
  const end = glob.indexOf("]", index + 1);
  if (end === -1) {
    return { end: index, out: "\\[" };
  }
  const set = glob.slice(index + 1, end);
  const body = set.startsWith("!") ? `^${set.slice(1)}` : set;
  return { end, out: `[${body.replaceAll("\\", "\\\\")}]` };
};

/** One plain glob character as regex (inside `{…}`, `,` is "or"). */
const plainChar = (char: string, inBraces: boolean): string => {
  if (char === "*") {
    return ".*";
  }
  if (char === "?") {
    return ".";
  }
  if (char === "," && inBraces) {
    return "|";
  }
  return char.replace(GLOB_SPECIAL, "\\$&");
};

/**
 * A file-name pattern as a case-insensitive regex: `*` any run, `?` one
 * character, `{a,b}` either, `[abc]` / `[!abc]` a set. Matches the whole
 * name. Invalid patterns match nothing.
 */
export const globToRegExp = (glob: string): RegExp | null => {
  let out = "";
  let braces = 0;
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob.charAt(index);
    if (char === "[") {
      const set = charClass(glob, index);
      out += set.out;
      index = set.end;
    } else if (char === "{") {
      braces += 1;
      out += "(?:";
    } else if (char === "}" && braces > 0) {
      braces -= 1;
      out += ")";
    } else {
      out += plainChar(char, braces > 0);
    }
  }
  if (braces !== 0) {
    return null;
  }
  try {
    return new RegExp(`^${out}$`, "iu");
  } catch {
    return null;
  }
};

export interface FileFilter {
  fileTypes: FileTypes;
  glob?: string;
}

/** Builds the matcher once per watcher (the glob compiles once). */
export const fileMatcher = (
  filter: FileFilter
): ((name: string) => boolean) => {
  if (filter.fileTypes === "custom") {
    const pattern = filter.glob ? globToRegExp(filter.glob) : null;
    return (name) => pattern?.test(name) ?? false;
  }
  return (name) => {
    const ext = extensionOf(name);
    switch (filter.fileTypes) {
      case "pdf":
        return ext === "pdf";
      case "images":
        return IMAGE_EXTENSIONS.has(ext);
      case "documents":
        return DOCUMENT_EXTENSIONS.has(ext);
      default:
        return true;
    }
  };
};

/** "PDF", "Image", "Document", the extension in capitals, else "File". */
export const fileTypeName = (name: string): string => {
  const ext = extensionOf(name);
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

export interface FileStamp {
  dev: number;
  ino: number;
  mtimeMs: number;
  size: number;
}

/**
 * The same file contents at the same moment: a rename or move on one disk
 * keeps it (inode, size and modified time), so a file the agent moved
 * inside a watched folder is recognised as one already handled. Null when
 * the platform has no inode numbers.
 */
export const identityOf = (stamp: FileStamp): string | null =>
  stamp.ino > 0
    ? `${stamp.dev}:${stamp.ino}:${stamp.size}:${Math.round(stamp.mtimeMs)}`
    : null;

/** One event's key: the same change of the same file version is sent once. */
export const eventKeyOf = (
  change: FolderChange,
  relative: string,
  stamp: Pick<FileStamp, "mtimeMs" | "size"> | undefined
): string =>
  stamp
    ? `${change}:${relative}:${stamp.size}:${Math.round(stamp.mtimeMs)}`
    : `${change}:${relative}:${Date.now()}`;
