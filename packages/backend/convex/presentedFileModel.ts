import type { Infer } from "convex/values";
import { v } from "convex/values";

// Files an agent or orchestrator presents in a reply (desktop app): when its
// final text links a file it made (`[clip](file:///abs/clip.mp4)` or a bare
// absolute path), the local runtime stats it (packages/runtime
// presented-files.ts, local/files.ts) and the stored message carries it as
// `attachments`, which the thread shows as something to click and see.
// `GET <runtime>/files?path=` serves the bytes (presentedFiles.token or
// .urls authorize it); a file made in an agent's sandbox is copied out for
// the thread first, so it outlives the session. Kept free of server imports:
// the web app uses the same types.

/** Files one message presents at most. */
export const MAX_PRESENTED_FILES = 20;
const MAX_PATH = 1024;
const MAX_NAME = 255;
const MAX_MIME = 128;
const MAX_SIZE = Number.MAX_SAFE_INTEGER;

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

export const presentedFileKindValidator = v.union(
  v.literal("image"),
  v.literal("video"),
  v.literal("audio"),
  v.literal("pdf"),
  v.literal("markdown"),
  v.literal("html"),
  v.literal("code"),
  v.literal("text"),
  v.literal("folder"),
  v.literal("other")
);
export type PresentedFileKind = Infer<typeof presentedFileKindValidator>;

export const presentedFileValidator = v.object({
  /** Absolute path on the computer (forward slashes on Windows too). */
  path: v.string(),
  /** The file's name (last path segment). */
  name: v.string(),
  kind: presentedFileKindValidator,
  /** Bytes (0 for a folder). */
  size: v.number(),
  /** The type `GET /files` serves it with (`inode/directory` for a folder). */
  mime: v.string(),
  /**
   * Left in an agent's sandbox, which goes when its session ends (too big
   * to keep a copy of): it may stop opening later.
   */
  ephemeral: v.optional(v.literal(true)),
  /**
   * The path the reply named, when `path` is the copy kept of a file made in
   * an agent's sandbox (the text still says this one).
   */
  source: v.optional(v.string()),
});
export type PresentedFile = Infer<typeof presentedFileValidator>;

/** The `attachments` field of a stored message. */
export const presentedFilesField = v.optional(v.array(presentedFileValidator));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const kindOf = (value: unknown): PresentedFileKind | undefined =>
  PRESENTED_FILE_KINDS.find((kind) => kind === value);

const WINDOWS_PATH = /^[A-Za-z]:\//u;
const isAbsolutePath = (path: string): boolean =>
  path.startsWith("/") || WINDOWS_PATH.test(path);

/** One file from the runtime, or null when it isn't a valid one. */
const parsePresentedFile = (raw: unknown): PresentedFile | null => {
  if (!isRecord(raw)) {
    return null;
  }
  const { path, name, size, mime } = raw;
  const kind = kindOf(raw.kind);
  const valid =
    typeof path === "string" &&
    path.length <= MAX_PATH &&
    isAbsolutePath(path) &&
    typeof name === "string" &&
    name.length > 0 &&
    name.length <= MAX_NAME &&
    typeof size === "number" &&
    Number.isFinite(size) &&
    size >= 0 &&
    size <= MAX_SIZE &&
    typeof mime === "string" &&
    mime.length <= MAX_MIME &&
    kind !== undefined;
  if (!valid) {
    return null;
  }
  const { source } = raw;
  const hasSource =
    typeof source === "string" &&
    source.length <= MAX_PATH &&
    isAbsolutePath(source);
  return {
    path,
    name,
    kind,
    size,
    mime,
    ...(raw.ephemeral === true ? { ephemeral: true as const } : {}),
    ...(hasSource ? { source } : {}),
  };
};

/**
 * The files a runtime answer carries (a run result's or `/files/resolve`'s
 * `attachments`), valid ones only, at most MAX_PRESENTED_FILES; undefined
 * when there are none.
 */
export const parsePresentedFiles = (
  raw: unknown
): PresentedFile[] | undefined => {
  if (!Array.isArray(raw)) {
    return;
  }
  const files = raw
    .slice(0, MAX_PRESENTED_FILES)
    .map(parsePresentedFile)
    .filter((file): file is PresentedFile => file !== null);
  return files.length > 0 ? files : undefined;
};

/** A text that may present files: worth asking the runtime about. */
const PATH_HINT = /(?:^|[\s(<[`"'])(?:file:\/\/|\/[^\s/]+\/|[A-Za-z]:[\\/])/u;
export const mayPresentFiles = (text: string): boolean => PATH_HINT.test(text);

/** Prefix of the string `sig` signs (packages/runtime local/files.ts). */
export const FILE_SIG_PREFIX = "handoff-file:";
