/**
 * Local repositories (desktop app): a git folder on the user's computer is
 * cloned, fetched and pushed through its `file://` URL instead of GitHub.
 * Pure helpers (path checks, file URLs, the local-mode switch), so tests
 * and the Cloudflare build import them; the git work is in
 * `local/local-repos.ts`.
 */

/** Env var the local runtime sets (local/index.ts): file:// clone URLs allowed. */
export const LOCAL_REPOS_ENV = "HANDOFF_LOCAL_REPOS";

const MAX_PATH_LENGTH = 1024;
const MAX_FILE_URL_LENGTH = 4096;
// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/u;
const WINDOWS_DRIVE = /^[A-Za-z]:[\\/]/u;
const WINDOWS_DRIVE_URL_PATH = /^\/[A-Za-z]:\//u;
const BACKSLASHES = /\\/gu;
const REPEATED_SLASHES = /\/{2,}/gu;
const TRAILING_SLASHES = /(?<=.)\/+$/u;
const UNSAFE_NAME_CHARS = /[^A-Za-z0-9_.-]+/gu;
const EDGE_DOTS_DASHES = /^[.-]+|[.-]+$/gu;
const MAX_NAME_LENGTH = 100;

/** Whether file:// clone URLs are accepted (the local runtime only). */
export const localReposEnabled = (): boolean => {
  const env = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env;
  return env?.[LOCAL_REPOS_ENV] === "1";
};

export type LocalPath =
  | { ok: true; path: string; windows: boolean }
  | { ok: false; message: string };

/**
 * An absolute folder path as the user typed or picked it: POSIX (`/home/me/app`)
 * or a Windows drive path (`C:\Users\me\app`, `C:/Users/me/app`). Returned
 * with forward slashes and no trailing slash. Relative paths, `~`, UNC
 * network shares (`\\server\share`) and `..` segments are refused.
 */
export const normalizeLocalPath = (raw: unknown): LocalPath => {
  if (typeof raw !== "string") {
    return { ok: false, message: "Enter the folder's full path." };
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: false, message: "Enter the folder's full path." };
  }
  if (trimmed.length > MAX_PATH_LENGTH || CONTROL_CHARS.test(trimmed)) {
    return { ok: false, message: "That path isn't valid." };
  }
  if (trimmed.startsWith("\\\\") || trimmed.startsWith("//")) {
    return {
      ok: false,
      message:
        "Network folders aren't supported: pick a folder on this computer.",
    };
  }
  const windows = WINDOWS_DRIVE.test(trimmed);
  if (!(windows || trimmed.startsWith("/"))) {
    return {
      ok: false,
      message:
        "Use the folder's full path (for example C:\\Users\\you\\project or /home/you/project).",
    };
  }
  const path = trimmed
    .replace(BACKSLASHES, "/")
    .replace(REPEATED_SLASHES, "/")
    .replace(TRAILING_SLASHES, "");
  if (path.split("/").some((segment) => segment === "..")) {
    return { ok: false, message: "Use the folder's full path without `..`." };
  }
  // "C:" alone (a drive root without its slash) reads as the current dir.
  const finalPath = windows && path.length === 2 ? `${path}/` : path;
  return {
    ok: true,
    path: windows
      ? `${finalPath.charAt(0).toUpperCase()}${finalPath.slice(1)}`
      : finalPath,
    windows,
  };
};

/**
 * The `file://` URL git clones a local folder from: `file:///home/me/app`,
 * `file:///C:/Users/me/app`. Each segment is percent-encoded (git decodes
 * it), so spaces, `#` and `%` in folder names survive.
 */
export const fileUrlOf = (rawPath: string): string => {
  const normalized = normalizeLocalPath(rawPath);
  if (!normalized.ok) {
    throw new Error(normalized.message);
  }
  const segments = normalized.path.split("/");
  const encoded = segments.map((segment, index) =>
    normalized.windows && index === 0 ? segment : encodeURIComponent(segment)
  );
  const joined = encoded.join("/");
  return normalized.windows ? `file:///${joined}` : `file://${joined}`;
};

/** The folder path back from a file URL (`fileUrlOf`'s inverse); null if it isn't one. */
export const pathOfFileUrl = (value: string): string | null => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "file:" || url.host !== "") {
    return null;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  return WINDOWS_DRIVE_URL_PATH.test(pathname) ? pathname.slice(1) : pathname;
};

/**
 * A clone URL for a local folder: `file:///<absolute path>` with no host,
 * query or fragment, whose path is a valid local path.
 */
export const isFileCloneUrl = (value: unknown): value is string => {
  if (
    typeof value !== "string" ||
    value.length > MAX_FILE_URL_LENGTH ||
    !value.startsWith("file:///") ||
    CONTROL_CHARS.test(value) ||
    value.includes("?") ||
    value.includes("#")
  ) {
    return false;
  }
  const path = pathOfFileUrl(value);
  if (path === null || CONTROL_CHARS.test(path)) {
    return false;
  }
  const normalized = normalizeLocalPath(path);
  return normalized.ok && fileUrlOf(normalized.path) === value;
};

/** A clone URL the runtime accepts for a local repository (local mode only). */
export const isLocalCloneUrl = (value: unknown): value is string =>
  localReposEnabled() && isFileCloneUrl(value);

/** The last segment of a folder path (`C:/Users/me/app` -> `app`). */
export const folderNameOf = (path: string): string => {
  const normalized = normalizeLocalPath(path);
  const clean = normalized.ok ? normalized.path : path;
  const last = clean.split("/").filter(Boolean).at(-1) ?? "";
  return last.endsWith(":") ? last.slice(0, -1) : last;
};

/**
 * A repository name the rest of Handoff accepts (`[A-Za-z0-9_.-]`, used in
 * `local/<name>`), from a folder name: `My App (v2)` -> `My-App-v2`.
 */
export const repoSlugOf = (folderName: string): string => {
  const slug = folderName
    .replace(UNSAFE_NAME_CHARS, "-")
    .replace(EDGE_DOTS_DASHES, "")
    .slice(0, MAX_NAME_LENGTH);
  return slug === "" ? "repository" : slug;
};

/**
 * A container that can use a folder on the computer as the agent's work
 * tree (the local runtime's `HostContainer`): how a direct folder (no git)
 * is worked on in place.
 */
export interface WorkFolderMount {
  mountWorkFolder: (hostFolder: string | undefined) => void;
}

export const canMountWorkFolder = (
  container: unknown
): container is WorkFolderMount =>
  typeof container === "object" &&
  container !== null &&
  typeof (container as Partial<WorkFolderMount>).mountWorkFolder === "function";
