/**
 * Files agents present in their replies (presented-files.ts), on the user's
 * computer (desktop app only, served by `startRuntime`):
 *
 * - `GET /files?path=<abs>[&sig=]`: the file's bytes with its type, with
 *   `Range` support (a video seeks) and HEAD.
 * - `GET /files/list?path=<abs>[&sig=]`: a folder's entries, each with the
 *   `sig` that fetches it.
 * - `POST /files/resolve` `{ text, roots?, threadId? }`: the files a reply
 *   links that exist and may be shown (the orchestrator's messages; agent turns stat
 *   theirs in the run itself, see `presentFiles`).
 *
 * Only paths inside an allowed root are served: the agents' sandboxes
 * (workspaces and scratch folders), `<dataDir>/presented` (what was
 * presented from a sandbox, copied out for its thread before the sandbox
 * goes, see `keepPresentedFile`) and the folders registered in Handoff
 * (`roots`, kept in `<dataDir>/file-roots.json`, which the desktop shell's
 * open / reveal commands read too). Paths are resolved with realpath, so a
 * symlink out of a root is refused, and credential folders never are
 * served.
 *
 * Auth: the `SERVICE_SECRET` bearer like every runtime route, or, for
 * `<img>` / `<video>` tags that can't send headers, `sig` =
 * base64url(HMAC-SHA256(SERVICE_SECRET, "handoff-file:" + path)) over the
 * exact `path` parameter (presentedFiles.urls), or `token` =
 * base64url(HMAC-SHA256(SERVICE_SECRET, "handoff-files")) for any allowed
 * path (presentedFiles.token); Convex gives both only to signed-in members.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Stats } from "node:fs";
import {
  cpSync,
  createReadStream,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { errorResponse, readJson } from "../http.ts";
import type { PresentedFile } from "../presented-files.ts";
import {
  extractFileRefs,
  fileKindOf,
  fileNameOf,
  MAX_PRESENTED_FILES,
  mimeOf,
  normalizePresentedPath,
} from "../presented-files.ts";

/** Where the allowed roots are kept (read by the desktop shell too). */
export const FILE_ROOTS_FILE = "file-roots.json";
/**
 * `<dataDir>/presented/<threadId>/`: copies of files presented from a
 * sandbox, which is wiped when its session ends (`keepPresentedFile`).
 */
export const PRESENTED_DIR = "presented";
/** Bigger files (or folders, in all) stay where they are, `ephemeral`. */
export const MAX_KEPT_BYTES = 200 * 1024 * 1024;
const THREAD_ID = /^[A-Za-z0-9_-]{1,64}$/u;
const KEPT_HASH_LENGTH = 12;
/** Prefix of the signed string (`sig`). */
export const FILE_SIG_PREFIX = "handoff-file:";
/** Entries `GET /files/list` returns at most. */
const MAX_LIST_ENTRIES = 500;
/** Registered folders remembered at most. */
const MAX_ROOTS = 500;
const MAX_RESOLVE_TEXT = 64 * 1024;
/** Folders that hold logins and keys: never served, inside a root or not. */
const SECRET_SEGMENTS: ReadonlySet<string> = new Set([
  ".ssh",
  ".gnupg",
  ".aws",
  ".claude",
  ".codex",
  ".copilot",
  ".config",
  ".docker",
  ".kube",
  ".netrc",
  ".git-credentials",
  ".npmrc",
  ".env",
]);
const TRAILING_SLASHES = /(?<=.)\/+$/u;
const BEARER_PREFIX = "Bearer ";
const RANGE = /^bytes=(?<start>\d*)-(?<end>\d*)$/u;
const LOOPBACK_ORIGIN = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/u;
const PARTIAL = 206;
const NOT_SATISFIABLE = 416;
const NO_CONTENT = 204;

const FILES_PATH = "/files";
const LIST_PATH = "/files/list";
const RESOLVE_PATH = "/files/resolve";

/** The string `token` signs: good for any allowed path (one per install). */
export const FILES_TOKEN_SUBJECT = "handoff-files";

/**
 * `token` for any `GET /files` / `/files/list`: what the web app puts on
 * URLs it builds itself (presentedFiles.token).
 */
export const filesToken = (secret: string): string =>
  createHmac("sha256", secret).update(FILES_TOKEN_SUBJECT).digest("base64url");

export const signFilePath = (secret: string, path: string): string =>
  createHmac("sha256", secret)
    .update(`${FILE_SIG_PREFIX}${path}`)
    .digest("base64url");

const sameText = (given: string, expected: string): boolean => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.byteLength === b.byteLength && timingSafeEqual(a, b);
};

/** The `SERVICE_SECRET` bearer (like `isAuthorized`, without the Workers API). */
const hasBearer = (request: Request, secret: string): boolean => {
  const header = request.headers.get("authorization") ?? "";
  return (
    secret !== "" &&
    header.startsWith(BEARER_PREFIX) &&
    sameText(header.slice(BEARER_PREFIX.length), secret)
  );
};

const caseInsensitive = process.platform === "win32";

/** Forward slashes, no trailing slash: how roots and paths are compared. */
const comparable = (path: string): string => {
  const slashes = path.replaceAll("\\", "/").replace(TRAILING_SLASHES, "");
  return caseInsensitive ? slashes.toLowerCase() : slashes;
};

const realOf = (path: string): string | undefined => {
  try {
    return realpathSync.native(path);
  } catch {
    // Not there (or unreadable): not allowed.
  }
};

/** `path` is `root` or inside it (both already real paths). */
export const isInsideRoot = (path: string, root: string): boolean => {
  const target = comparable(path);
  const base = comparable(root);
  return (
    target === base || target.startsWith(base.endsWith("/") ? base : `${base}/`)
  );
};

const hasSecretSegment = (path: string): boolean =>
  comparable(path)
    .split("/")
    .some((segment) => SECRET_SEGMENTS.has(segment.toLowerCase()));

export interface FileAllowlist {
  /** A folder an agent worked in directly (a registered direct folder). */
  addRoot: (path: string) => void;
  /** Where presented sandbox files are copied to (`PRESENTED_DIR`). */
  presentedDir: string;
  /** The registered folders (they outlive every session). */
  registered: () => string[];
  /** The real path when `path` exists inside a root, else undefined. */
  resolve: (path: string, extraRoots?: readonly string[]) => string | undefined;
  /** Every allowed root (sandboxes and registered folders). */
  roots: () => string[];
  /** Every session's sandbox (wiped when the session ends). */
  sandboxesDir: string;
  /** The registered folders, as Convex knows them (replaces the list). */
  setRegistered: (paths: readonly string[]) => void;
}

const readRoots = (file: string): string[] => {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as {
      registered?: unknown;
    };
    return Array.isArray(parsed.registered)
      ? parsed.registered.filter(
          (value): value is string => typeof value === "string"
        )
      : [];
  } catch {
    return [];
  }
};

/**
 * The allowed roots: `<dataDir>/sandboxes`, `<dataDir>/presented` plus the
 * registered folders, persisted in `<dataDir>/file-roots.json` as
 * `{ roots: [...every root], registered: [...folders] }`.
 */
export const createFileAllowlist = (options: {
  dataDir: string;
  sandboxesDir: string;
}): FileAllowlist => {
  const file = join(options.dataDir, FILE_ROOTS_FILE);
  const presentedDir = join(options.dataDir, PRESENTED_DIR);
  let registered = readRoots(file);
  const all = (): string[] => [
    options.sandboxesDir,
    presentedDir,
    ...registered,
  ];
  const save = () => {
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(
        file,
        `${JSON.stringify({ roots: all(), registered }, null, 2)}\n`,
        { mode: 0o600 }
      );
    } catch {
      // The roots stay in memory; the shell's open / reveal sees the old list.
    }
  };
  const clean = (paths: readonly string[]): string[] => [
    ...new Set(
      paths
        .map((path) => normalizePresentedPath(path))
        .filter((path): path is string => path !== undefined)
    ),
  ];
  save();
  return {
    presentedDir,
    sandboxesDir: options.sandboxesDir,
    registered: () => [...registered],
    roots: all,
    addRoot: (path) => {
      const [root] = clean([path]);
      if (root && !registered.includes(root)) {
        registered = [...registered, root].slice(-MAX_ROOTS);
        save();
      }
    },
    setRegistered: (paths) => {
      const next = clean(paths).slice(0, MAX_ROOTS);
      if (next.join("\n") !== registered.join("\n")) {
        registered = next;
        save();
      }
    },
    resolve: (path, extraRoots = []) => {
      const real = realOf(path);
      if (!real || hasSecretSegment(real)) {
        return;
      }
      const roots = [...all(), ...extraRoots]
        .map(realOf)
        .filter((root): root is string => root !== undefined);
      return roots.some((root) => isInsideRoot(real, root)) ? real : undefined;
    },
  };
};

const statOf = (path: string): Stats | undefined => {
  try {
    return statSync(path);
  } catch {
    // Gone since it was resolved.
  }
};

/** An existing, allowed path's attachment (as the reply named it) and real path. */
const presentedAt = (
  allowlist: FileAllowlist,
  path: string,
  extraRoots: readonly string[] = []
): { file: PresentedFile; real: string } | undefined => {
  const real = allowlist.resolve(path, extraRoots);
  const stats = real ? statOf(real) : undefined;
  if (!(real && stats && (stats.isFile() || stats.isDirectory()))) {
    return;
  }
  const folder = stats.isDirectory();
  const name = fileNameOf(path);
  return {
    real,
    file: {
      path,
      name,
      kind: fileKindOf(name, folder),
      size: folder ? 0 : stats.size,
      mime: mimeOf(name, folder),
    },
  };
};

/** The attachment for an existing, allowed path (as the reply named it). */
export const presentedFileAt = (
  allowlist: FileAllowlist,
  path: string,
  extraRoots: readonly string[] = []
): PresentedFile | undefined => presentedAt(allowlist, path, extraRoots)?.file;

/** Whether a real path lives in a sandbox, which its session wipes. */
const isEphemeral = (allowlist: FileAllowlist, real: string): boolean => {
  const sandboxes = realOf(allowlist.sandboxesDir);
  if (!(sandboxes && isInsideRoot(real, sandboxes))) {
    return false;
  }
  return !allowlist
    .registered()
    .map(realOf)
    .some((root) => root !== undefined && isInsideRoot(real, root));
};

/** Bytes under `real` (files only, links not followed), or past `limit`. */
const bytesUnder = (real: string, limit: number): number => {
  const stats = lstatSync(real);
  if (!stats.isDirectory()) {
    return stats.isFile() ? stats.size : 0;
  }
  let total = 0;
  for (const name of readdirSync(real)) {
    total += bytesUnder(join(real, name), limit - total);
    if (total > limit) {
      return total;
    }
  }
  return total;
};

/**
 * A file presented from a sandbox, copied to
 * `<dataDir>/presented/<threadId>/<hash>/<name>` so it still opens once the
 * session (and its sandbox) is gone; the copy's path replaces the original
 * (kept as `source`, what the reply's text says).
 * Outside a sandbox, without a thread, or past MAX_KEPT_BYTES it stays put
 * (a sandbox one marked `ephemeral`).
 */
export const keepPresentedFile = (
  allowlist: FileAllowlist,
  presented: { file: PresentedFile; real: string },
  threadId: string | undefined
): PresentedFile => {
  const { file, real } = presented;
  if (!isEphemeral(allowlist, real)) {
    return file;
  }
  if (!(threadId && THREAD_ID.test(threadId))) {
    return { ...file, ephemeral: true };
  }
  try {
    if (bytesUnder(real, MAX_KEPT_BYTES) > MAX_KEPT_BYTES) {
      return { ...file, ephemeral: true };
    }
    const hash = createHash("sha256")
      .update(real)
      .digest("hex")
      .slice(0, KEPT_HASH_LENGTH);
    const dir = join(allowlist.presentedDir, threadId, hash);
    const target = join(dir, file.name);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    cpSync(real, target, { recursive: true, dereference: false });
    return {
      ...file,
      path: target.replaceAll("\\", "/"),
      source: file.path,
    };
  } catch {
    // Not copied (disk full, unreadable): shown from the sandbox meanwhile.
    return { ...file, ephemeral: true };
  }
};

/**
 * The files a reply presents: its linked and mentioned absolute paths that
 * exist inside an allowed root, those in a sandbox copied out for the
 * thread (`keepPresentedFile`). `mapPath` turns a container path an agent
 * wrote (`/home/agent/work/x`) into the host one; a path that exists as
 * written (a real `/tmp/...` on this computer) is taken as it is.
 */
export const presentFiles = (
  allowlist: FileAllowlist,
  text: string,
  options: {
    extraRoots?: readonly string[];
    mapPath?: (path: string) => string;
    threadId?: string;
  } = {}
): PresentedFile[] => {
  const files: PresentedFile[] = [];
  const seen = new Set<string>();
  const fileAt = (ref: string) => {
    const mapped = normalizePresentedPath(options.mapPath?.(ref) ?? ref);
    const candidates = mapped && mapped !== ref ? [ref, mapped] : [ref];
    for (const path of candidates) {
      const found = presentedAt(allowlist, path, options.extraRoots);
      if (found) {
        return found;
      }
    }
  };
  for (const ref of extractFileRefs(text)) {
    const found = fileAt(ref);
    if (found && !seen.has(found.real)) {
      seen.add(found.real);
      files.push(keepPresentedFile(allowlist, found, options.threadId));
    }
    if (files.length >= MAX_PRESENTED_FILES) {
      break;
    }
  }
  return files;
};

/** One `Range: bytes=...` over `size` bytes; null = unsatisfiable. */
export const parseRange = (
  header: string | null,
  size: number
): { end: number; start: number } | null | undefined => {
  if (!header) {
    return;
  }
  const match = RANGE.exec(header.trim());
  if (!match?.groups) {
    // Several ranges or another unit: answered whole.
    return;
  }
  const { start: rawStart = "", end: rawEnd = "" } = match.groups;
  if (rawStart === "" && rawEnd === "") {
    return null;
  }
  if (rawStart === "") {
    const suffix = Number(rawEnd);
    if (suffix === 0 || size === 0) {
      return null;
    }
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(rawStart);
  const end = rawEnd === "" ? size - 1 : Math.min(Number(rawEnd), size - 1);
  if (start >= size || end < start) {
    return null;
  }
  return { start, end };
};

const corsHeaders = (request: Request): Record<string, string> => {
  const origin = request.headers.get("origin");
  return origin && LOOPBACK_ORIGIN.test(origin)
    ? {
        "access-control-allow-origin": origin,
        "access-control-expose-headers":
          "Content-Range, Accept-Ranges, Content-Length, Content-Type",
        vary: "origin",
      }
    : {};
};

/** What every file answer carries: never run as a page, never sniffed. */
const fileHeaders = (request: Request): Record<string, string> => ({
  ...corsHeaders(request),
  "cache-control": "private, no-cache",
  "content-security-policy": "sandbox",
  "cross-origin-resource-policy": "cross-origin",
  "x-content-type-options": "nosniff",
});

const contentTypeOf = (mime: string): string =>
  mime.startsWith("text/") ? `${mime}; charset=utf-8` : mime;

const streamOf = (
  path: string,
  range?: { end: number; start: number }
): ReadableStream =>
  Readable.toWeb(
    createReadStream(path, range ? { start: range.start, end: range.end } : {})
  ) as unknown as ReadableStream;

const serveFile = (
  request: Request,
  real: string,
  stats: Stats,
  name: string
): Response => {
  const headers: Record<string, string> = {
    ...fileHeaders(request),
    "accept-ranges": "bytes",
    "content-type": contentTypeOf(mimeOf(name)),
    "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
  };
  const { size } = stats;
  const range = parseRange(request.headers.get("range"), size);
  if (range === null) {
    return new Response(null, {
      status: NOT_SATISFIABLE,
      headers: { ...headers, "content-range": `bytes */${size}` },
    });
  }
  const head = request.method === "HEAD";
  if (range) {
    return new Response(head ? null : streamOf(real, range), {
      status: PARTIAL,
      headers: {
        ...headers,
        "content-range": `bytes ${range.start}-${range.end}/${size}`,
        "content-length": String(range.end - range.start + 1),
      },
    });
  }
  return new Response(head || size === 0 ? null : streamOf(real), {
    headers: { ...headers, "content-length": String(size) },
  });
};

interface ListEntry extends PresentedFile {
  /** Fetches this entry (`GET /files?path=<path>&sig=<sig>`). */
  sig: string;
}

const listFolder = (
  request: Request,
  path: string,
  real: string,
  secret: string
): Response => {
  let names: string[];
  try {
    names = readdirSync(real);
  } catch {
    return errorResponse(404, "not_found", "That folder can't be read.");
  }
  const entries: ListEntry[] = [];
  for (const name of names.sort((a, b) => a.localeCompare(b))) {
    if (entries.length >= MAX_LIST_ENTRIES) {
      break;
    }
    if (SECRET_SEGMENTS.has(name.toLowerCase())) {
      continue;
    }
    const childPath = `${path}/${name}`;
    const stats = statOf(join(real, name));
    if (!(stats && (stats.isFile() || stats.isDirectory()))) {
      continue;
    }
    const folder = stats.isDirectory();
    entries.push({
      path: childPath,
      name,
      kind: fileKindOf(name, folder),
      size: folder ? 0 : stats.size,
      mime: mimeOf(name, folder),
      sig: signFilePath(secret, childPath),
    });
  }
  // Folders first, then files, each by name.
  entries.sort(
    (a, b) =>
      Number(b.kind === "folder") - Number(a.kind === "folder") ||
      a.name.localeCompare(b.name)
  );
  return Response.json(
    { ok: true, path, entries, truncated: names.length > entries.length },
    { headers: { ...corsHeaders(request), "cache-control": "no-store" } }
  );
};

const stringsOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];

const resolveRoute = async (
  request: Request,
  allowlist: FileAllowlist,
  secret: string
): Promise<Response> => {
  if (request.method !== "POST") {
    return errorResponse(405, "bad_request", "Use POST.");
  }
  if (!hasBearer(request, secret)) {
    return errorResponse(401, "unauthorized", "Missing or invalid token.");
  }
  const body = await readJson(request);
  if (typeof body !== "object" || body === null) {
    return errorResponse(400, "bad_request", "Body must be a JSON object.");
  }
  const record = body as Record<string, unknown>;
  if (typeof record.text !== "string") {
    return errorResponse(400, "bad_request", "`text` must be a string.");
  }
  if (Array.isArray(record.roots)) {
    allowlist.setRegistered(stringsOf(record.roots));
  }
  const threadId =
    typeof record.threadId === "string" ? record.threadId : undefined;
  return Response.json({
    ok: true,
    attachments: presentFiles(
      allowlist,
      record.text.slice(0, MAX_RESOLVE_TEXT),
      threadId ? { threadId } : {}
    ),
  });
};

/** A valid `sig` for the path, the files `token`, or the bearer. */
const mayRead = (request: Request, url: URL, secret: string): boolean => {
  if (secret === "") {
    return false;
  }
  const path = url.searchParams.get("path") ?? "";
  const sig = url.searchParams.get("sig") ?? "";
  const token = url.searchParams.get("token") ?? "";
  const signed =
    path !== "" && sig !== "" && sameText(sig, signFilePath(secret, path));
  const tokened = token !== "" && sameText(token, filesToken(secret));
  return signed || tokened || hasBearer(request, secret);
};

/**
 * The `/files` routes, or undefined for any other path (the caller falls
 * through to the runtime's own routes).
 */
export const handleFileRoute = async (
  request: Request,
  options: { allowlist: FileAllowlist; serviceSecret: string }
): Promise<Response | undefined> => {
  const url = new URL(request.url);
  const { pathname } = url;
  const { allowlist, serviceSecret } = options;
  if (pathname === RESOLVE_PATH) {
    return await resolveRoute(request, allowlist, serviceSecret);
  }
  if (pathname !== FILES_PATH && pathname !== LIST_PATH) {
    return;
  }
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: NO_CONTENT,
      headers: {
        ...corsHeaders(request),
        "access-control-allow-methods": "GET, HEAD",
        "access-control-allow-headers": "range",
      },
    });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return errorResponse(405, "bad_request", "Use GET.");
  }
  const raw = url.searchParams.get("path") ?? "";
  if (!mayRead(request, url, serviceSecret)) {
    return errorResponse(401, "unauthorized", "Missing or invalid token.");
  }
  const path = normalizePresentedPath(raw);
  const real = path ? allowlist.resolve(path) : undefined;
  const stats = real ? statOf(real) : undefined;
  if (!(path && real && stats)) {
    return errorResponse(
      404,
      "not_found",
      "That file isn't there, or Handoff may not show it."
    );
  }
  if (pathname === LIST_PATH) {
    return stats.isDirectory()
      ? listFolder(request, path, real, serviceSecret)
      : errorResponse(400, "bad_request", "That's a file: use /files.");
  }
  if (!stats.isFile()) {
    return errorResponse(
      400,
      "bad_request",
      "That's a folder: use /files/list."
    );
  }
  return serveFile(request, real, stats, fileNameOf(path));
};
