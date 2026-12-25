import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { PresentedFileKind } from "@handoff/backend/convex/presentedFileModel";
import { useQuery } from "@tanstack/react-query";
import { IS_DESKTOP } from "#/lib/desktop.ts";

/**
 * The one seam between presented files (lib/presented-files.ts) and this
 * computer: where the bytes of a local file are served, and the desktop
 * shell's "open in the default app" and "show in the file manager".
 *
 * - The local runtime (desktop, docs/desktop-local-design.md) serves
 *   `GET /files?path=<abs>&token=` (with Range, for video and audio) and
 *   `GET /files/list?path=<abs>&token=` for a folder's entries. The token
 *   comes from Convex (`api.presentedFiles.token`, members only), read once
 *   and shared (`useFilesToken`).
 * - The shell (apps/desktop/src-tauri) runs `open_path` and `reveal_path`.
 *
 * On the web there is no computer to read from: no token, no URLs, and
 * opening or revealing says so instead of failing silently.
 */

/** The local runtime (fixed port, 127.0.0.1 only). */
export const LOCAL_RUNTIME_ORIGIN = "http://127.0.0.1:14337";

/** Whether this build can show files from this computer. */
export const CAN_SHOW_LOCAL_FILES = IS_DESKTOP;

const filesTokenQuery = convexQuery(api.presentedFiles.token, {});

/**
 * The runtime's files token: one cached query for the whole app; undefined
 * off the desktop and until it has loaded.
 */
export const useFilesToken = (): string | undefined => {
  const { data } = useQuery({
    ...filesTokenQuery,
    enabled: CAN_SHOW_LOCAL_FILES,
    staleTime: Number.POSITIVE_INFINITY,
  });
  return data ?? undefined;
};

const runtimeUrl = (route: string, path: string, token: string): string =>
  `${LOCAL_RUNTIME_ORIGIN}${route}?${new URLSearchParams({ path, token }).toString()}`;

/** Where the runtime serves a file's bytes. */
export const fileUrl = (path: string, token: string): string =>
  runtimeUrl("/files", path, token);

/** Where the runtime lists a folder (`FolderListing`). */
export const folderListUrl = (path: string, token: string): string =>
  runtimeUrl("/files/list", path, token);

/** A file's URL once the token is in; undefined before (and on the web). */
export const useFileUrl = (path: string): string | undefined => {
  const token = useFilesToken();
  return token ? fileUrl(path, token) : undefined;
};

/** One entry of a folder (`GET /files/list`, packages/runtime local/files.ts). */
export interface FolderEntry {
  kind: PresentedFileKind;
  mime: string;
  name: string;
  path: string;
  /** Fetches this entry without the token (`GET /files?path=&sig=`). */
  sig: string;
  size: number;
}

/** `GET /files/list`'s answer: folders first, then files, each by name. */
export interface FolderListing {
  entries: FolderEntry[];
  ok: true;
  path: string;
  /** The folder has more entries than the runtime lists. */
  truncated?: boolean;
}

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
  token: string,
  signal?: AbortSignal
): Promise<FolderEntry[]> => {
  const response = await fetch(folderListUrl(path, token), { signal });
  checkFound(response, path);
  const listing = (await response.json()) as FolderListing;
  return listing.entries;
};

/** A text file's contents, refused past `limit` bytes. */
export const readTextFile = async (
  path: string,
  token: string,
  limit: number,
  signal?: AbortSignal
): Promise<string> => {
  const response = await fetch(fileUrl(path, token), { signal });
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
