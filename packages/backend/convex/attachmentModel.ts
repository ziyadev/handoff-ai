import type { Infer } from "convex/values";
import { v } from "convex/values";

// Message attachments (attachments.ts): the rules both the composer and the
// backend apply. Kept free of server imports so the web app can share them.

/** Largest file a composer may attach. */
export const ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;
/** Files per message. */
export const MAX_MESSAGE_ATTACHMENTS = 10;
/** Longest stored file name. */
export const ATTACHMENT_NAME_MAX = 200;

export const attachmentKindValidator = v.union(
  v.literal("image"),
  v.literal("pdf"),
  v.literal("text")
);
export type AttachmentKind = Infer<typeof attachmentKindValidator>;

/** Raster images a browser shows inline (no SVG: it can carry script). */
const IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp"]);

const TEXT_TYPES = new Set([
  "application/json",
  "application/xml",
  "application/x-yaml",
  "application/yaml",
  "application/toml",
  "application/javascript",
  "application/typescript",
  "application/x-sh",
  "application/sql",
]);

/** Text and source files, by extension (browsers often send no type for them). */
const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "mdx",
  "markdown",
  "csv",
  "tsv",
  "log",
  "json",
  "jsonl",
  "yaml",
  "yml",
  "toml",
  "ini",
  "env",
  "xml",
  "html",
  "css",
  "scss",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "mts",
  "cts",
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
  "sql",
  "graphql",
  "proto",
  "diff",
  "patch",
  "vue",
  "svelte",
  "lua",
  "ex",
  "exs",
  "dockerfile",
]);

/**
 * Types a browser would run when the download URL is opened. Never stored:
 * the composer uploads text files as text/plain (uploadContentType).
 */
const ACTIVE_TYPES = new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
]);

const IMAGE_MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

const extensionOf = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? name.toLowerCase() : name.slice(dot + 1).toLowerCase();
};

const baseType = (contentType: string | undefined) =>
  (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";

/**
 * What an attached file is, or null when it isn't accepted: raster images,
 * PDFs, and text / source files (by MIME type or extension).
 */
export const attachmentKind = (
  name: string,
  contentType: string | undefined
): AttachmentKind | null => {
  const raw = baseType(contentType);
  // An HTML or SVG file can still go as text, by extension (sent as text/plain).
  const type = ACTIVE_TYPES.has(raw) ? "" : raw;
  const extension = extensionOf(name);
  if (IMAGE_TYPES.has(type)) {
    return "image";
  }
  if (type === "application/pdf" || extension === "pdf") {
    return "pdf";
  }
  if (type.startsWith("image/")) {
    return null;
  }
  if (type.startsWith("text/") || TEXT_TYPES.has(type)) {
    return "text";
  }
  if (TEXT_EXTENSIONS.has(extension)) {
    return "text";
  }
  if (
    (type === "" || type === "application/octet-stream") &&
    IMAGE_EXTENSIONS.has(extension)
  ) {
    return "image";
  }
  return null;
};

/**
 * What to do with a file that can't be attached: agents work on files in a
 * folder on this computer, and Handoff finds a folder named in the message
 * (a started chat's folder can't be picked from the composer any more).
 */
export const FOLDER_HINT =
  "Put it in a folder and say which folder in your message (for example “my Videos folder”): agents can work on files there.";

const VIDEO_EXTENSIONS = new Set(["mp4", "mov", "avi", "mkv", "webm", "m4v"]);
const AUDIO_EXTENSIONS = new Set(["mp3", "wav", "m4a", "aac", "ogg", "flac"]);
const OFFICE_EXTENSIONS = new Set([
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "odt",
  "ods",
  "odp",
  "pages",
  "numbers",
  "key",
]);

/** Why a file of this type can't be attached, and what to do instead. */
const refusedTypeText = (
  name: string,
  contentType: string | undefined
): string => {
  const type = baseType(contentType);
  const extension = extensionOf(name);
  if (type.startsWith("video/") || VIDEO_EXTENSIONS.has(extension)) {
    return `${name}: videos can't be attached. ${FOLDER_HINT}`;
  }
  if (type.startsWith("audio/") || AUDIO_EXTENSIONS.has(extension)) {
    return `${name}: audio files can't be attached. ${FOLDER_HINT}`;
  }
  if (OFFICE_EXTENSIONS.has(extension)) {
    return `${name}: Word, Excel and PowerPoint files can't be attached yet. Save it as a PDF (a spreadsheet as CSV) first, or put it in a folder and say which folder in your message.`;
  }
  return `${name}: only images, PDFs and text files can be attached. ${FOLDER_HINT}`;
};

/** Said when more files are added than fit in one message. */
export const tooManyFilesText = (attached: number, offered: number): string =>
  `One message holds ${MAX_MESSAGE_ATTACHMENTS} files, so ${attached} of your ${offered} were attached. For all of them, put them in one folder and say which folder in your message.`;

/** Why a file can't be attached, or null when it can. */
export const attachmentProblem = (
  name: string,
  contentType: string | undefined,
  size: number
): string | null => {
  if (size <= 0) {
    return `${name} is empty.`;
  }
  if (size > ATTACHMENT_MAX_BYTES) {
    return `${name} is larger than 20 MB. ${FOLDER_HINT}`;
  }
  if (ACTIVE_TYPES.has(baseType(contentType))) {
    return `${name}: upload it as plain text.`;
  }
  if (!attachmentKind(name, contentType)) {
    return refusedTypeText(name, contentType);
  }
  return null;
};

/**
 * The Content-Type to upload a file with, or null when it isn't accepted.
 * Text and code files go as text/plain, so the download never renders.
 */
export const uploadContentType = (
  name: string,
  type: string
): string | null => {
  const kind = attachmentKind(name, type);
  if (kind === "text") {
    return "text/plain; charset=utf-8";
  }
  if (kind === "pdf") {
    return "application/pdf";
  }
  if (kind === "image") {
    const known = baseType(type);
    return IMAGE_TYPES.has(known)
      ? known
      : (IMAGE_MIME_BY_EXTENSION[extensionOf(name)] ?? null);
  }
  return null;
};

/** One attachment as clients see it (attachments.forThread). */
export const attachmentViewValidator = v.object({
  _id: v.id("threadAttachments"),
  activityId: v.id("threadActivities"),
  name: v.string(),
  contentType: v.string(),
  size: v.number(),
  kind: attachmentKindValidator,
  /** Signed download URL; null when the file is gone. */
  url: v.union(v.string(), v.null()),
});
export type AttachmentView = Infer<typeof attachmentViewValidator>;

export const threadAttachmentFields = {
  organizationId: v.string(),
  /** The member who uploaded it; only they can attach it to a message. */
  uploadedBy: v.string(),
  storageId: v.id("_storage"),
  name: v.string(),
  contentType: v.string(),
  size: v.number(),
  kind: attachmentKindValidator,
  at: v.number(),
  /** Set once sent with a message. */
  threadId: v.optional(v.id("threads")),
  activityId: v.optional(v.id("threadActivities")),
};

/**
 * An upload URL issued to a member for one file (attachments.generateUploadUrl).
 * `register` only accepts a blob whose hash and size match a live ticket of
 * the caller and that was stored inside the ticket's window.
 */
export const attachmentUploadFields = {
  organizationId: v.string(),
  userId: v.string(),
  /** Base64 SHA-256 of the file, as `_storage.sha256` reports it. */
  sha256: v.string(),
  size: v.number(),
  issuedAt: v.number(),
  expiresAt: v.number(),
};
