import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { PresentedFileKind } from "#/lib/presented-files.ts";
import {
  baseName,
  detectKind,
  PRESENTED_FILE_KINDS,
  UNKNOWN_SIZE,
} from "#/lib/presented-files.ts";

/**
 * The one seam between presented files (lib/presented-files.ts) and this
 * computer: where the bytes of a local file are served, and the desktop
 * shell's "open in the default app" and "show in the file manager".
 *
 * - The local runtime (desktop, docs/desktop-local-design.md) serves
 *   `GET /files?path=<abs>` (with Range, for video and audio) and
 *   `GET /files/list?path=<abs>` for a folder's entries.
 * - The shell (apps/desktop/src-tauri) runs `open_path` and `reveal_path`.
 *
 * On the web there is no computer to read from: the URLs are `undefined`,
 * and opening or revealing says so instead of failing silently.
 */

/** The local runtime (fixed port, 127.0.0.1 only). */
export const LOCAL_RUNTIME_ORIGIN = "http://127.0.0.1:14337";

/** Whether this build can show files from this computer. */
export const CAN_SHOW_LOCAL_FILES = IS_DESKTOP;

const runtimeUrl = (route: string, path: string): string | undefined =>
  CAN_SHOW_LOCAL_FILES
    ? `${LOCAL_RUNTIME_ORIGIN}${route}?${new URLSearchParams({ path }).toString()}`
    : undefined;

/** Where the runtime serves a file's bytes. */
export const fileUrl = (path: string): string | undefined =>
  runtimeUrl("/files", path);

/** Where the runtime lists a folder (`FolderEntry[]`, see `parseFolderListing`). */
export const folderListUrl = (path: string): string | undefined =>
  runtimeUrl("/files/list", path);

export interface FolderEntry {
  kind: PresentedFileKind;
  name: string;
  path: string;
  size: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isDirectory = (item: Record<string, unknown>): boolean =>
  item.dir === true ||
  item.isDirectory === true ||
  item.type === "dir" ||
  item.type === "directory" ||
  item.kind === "folder";

const entryKind = (
  item: Record<string, unknown>,
  path: string
): PresentedFileKind => {
  if (isDirectory(item)) {
    return "folder";
  }
  const { kind } = item;
  if (
    typeof kind === "string" &&
    (PRESENTED_FILE_KINDS as readonly string[]).includes(kind)
  ) {
    return kind as PresentedFileKind;
  }
  const mime = typeof item.mime === "string" ? item.mime : "";
  const detected = detectKind(path, mime);
  // A listed entry that isn't a directory is a file, extension or not.
  return detected === "folder" ? "other" : detected;
};

const joinPath = (folder: string, name: string): string => {
  const windows = folder.includes("\\") && !folder.includes("/");
  const separator = windows ? "\\" : "/";
  return folder.endsWith(separator)
    ? `${folder}${name}`
    : `${folder}${separator}${name}`;
};

const byFoldersThenName = (a: FolderEntry, b: FolderEntry): number => {
  const folderA = a.kind === "folder" ? 0 : 1;
  const folderB = b.kind === "folder" ? 0 : 1;
  return (
    folderA - folderB ||
    a.name.localeCompare(b.name, undefined, { numeric: true })
  );
};

/**
 * A `/files/list` answer as entries, folders first: `{ entries: [...] }` or
 * a bare array, each with `name` (or `path`), and optionally `path`, `kind`
 * (or `dir` / `type: "dir"`), `size` and `mime`.
 */
export const parseFolderListing = (
  folder: string,
  json: unknown
): FolderEntry[] => {
  let list: unknown = json;
  if (isRecord(json) && !Array.isArray(json)) {
    list = json.entries ?? json.files;
  }
  if (!Array.isArray(list)) {
    return [];
  }
  const entries: FolderEntry[] = [];
  for (const item of list) {
    if (!isRecord(item)) {
      continue;
    }
    const given = typeof item.path === "string" ? item.path : undefined;
    const name =
      typeof item.name === "string" && item.name
        ? item.name
        : baseName(given ?? "");
    if (!name) {
      continue;
    }
    const path = given ?? joinPath(folder, name);
    entries.push({
      kind: entryKind(item, path),
      name,
      path,
      size:
        typeof item.size === "number" && Number.isFinite(item.size)
          ? item.size
          : UNKNOWN_SIZE,
    });
  }
  return entries.sort(byFoldersThenName);
};

export type LocalFileProblem = "missing" | "too-large";

/** A file the runtime couldn't find (404), or text over the preview limit. */
export class LocalFileError extends Error {
  readonly problem: LocalFileProblem;

  constructor(problem: LocalFileProblem, path: string) {
    super(
      problem === "missing"
        ? `Not found: ${path}`
        : `Too large to preview: ${path}`
    );
    this.name = "LocalFileError";
    this.problem = problem;
  }
}

/** What went wrong reading a local file, if it's one the viewer explains. */
export const localFileProblem = (
  error: unknown
): LocalFileProblem | undefined =>
  error instanceof LocalFileError ? error.problem : undefined;

const NOT_FOUND = 404;
const GONE = 410;

const checkFound = (response: Response, path: string) => {
  if (response.status === NOT_FOUND || response.status === GONE) {
    throw new LocalFileError("missing", path);
  }
  if (!response.ok) {
    throw new Error(`Couldn't read ${path} (${response.status}).`);
  }
};

/** A folder's entries, folders first. */
export const listFolder = async (
  path: string,
  signal?: AbortSignal
): Promise<FolderEntry[]> => {
  const url = folderListUrl(path);
  if (!url) {
    throw new Error("Folders open in the desktop app.");
  }
  const response = await fetch(url, { signal });
  checkFound(response, path);
  return parseFolderListing(path, await response.json());
};

/** A text file's contents, refused past `limit` bytes. */
export const readTextFile = async (
  path: string,
  limit: number,
  signal?: AbortSignal
): Promise<string> => {
  const url = fileUrl(path);
  if (!url) {
    throw new Error("Files open in the desktop app.");
  }
  const response = await fetch(url, { signal });
  checkFound(response, path);
  const length = Number(response.headers.get("content-length") ?? "");
  if (length > limit) {
    await response.body?.cancel();
    throw new LocalFileError("too-large", path);
  }
  const text = await response.text();
  if (text.length > limit) {
    throw new LocalFileError("too-large", path);
  }
  return text;
};

// ---- Desktop shell ---------------------------------------------------------------------

interface TauriInternals {
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
}

const shell = (): TauriInternals | undefined =>
  typeof window === "undefined"
    ? undefined
    : (window as unknown as { __TAURI_INTERNALS__?: TauriInternals })
        .__TAURI_INTERNALS__;

export type ShellResult = { ok: true } | { message: string; ok: false };

const runShell = async (
  command: "open_path" | "reveal_path",
  path: string
): Promise<ShellResult> => {
  const app = shell();
  if (!app) {
    return { message: "Open it from the Handoff desktop app.", ok: false };
  }
  try {
    await app.invoke(command, { path });
    return { ok: true };
  } catch (error) {
    return {
      message:
        typeof error === "string" && error
          ? error
          : "Couldn't open it on this computer.",
      ok: false,
    };
  }
};

/** Opens a file or folder in this computer's default app. */
export const openPath = (path: string): Promise<ShellResult> =>
  runShell("open_path", path);

/** Shows a file or folder selected in Finder / Explorer / the file manager. */
export const revealPath = (path: string): Promise<ShellResult> =>
  runShell("reveal_path", path);

/** "Show in Finder" on a Mac, "Show in Explorer" on Windows, else "Show in folder". */
export const revealLabel = (): string => {
  const platform =
    typeof document === "undefined"
      ? undefined
      : document.documentElement.dataset.desktop;
  if (platform === "mac") {
    return "Show in Finder";
  }
  return platform === "windows" ? "Show in Explorer" : "Show in folder";
};
