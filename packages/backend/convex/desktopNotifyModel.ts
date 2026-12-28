import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { InboxKind } from "./inboxModel";
import { isChatThread, threadKey } from "./threadModel";

// Native OS notifications (Windows toast, macOS Notification Center, Linux
// libnotify) that get a person's attention while Handoff is in the
// background. The backend decides (desktopNotify.ts queues a row); the
// desktop host claims queued rows and hands them to the Tauri shell, which
// shows them only while the main window is not focused
// (apps/desktop/src-tauri/src/notify.rs). In a plain browser the web app
// claims its own rows and uses the Web Notification API
// (apps/web/src/lib/desktop-notifications.ts).
// Pure parts (validators, caps, throttle rule, paths) live here so schema.ts
// and the tests can import them without Better Auth.

/** One notification per (recipient, thread) per this window; more coalesce. */
export const NOTIFY_WINDOW_MS = 60_000;
/** Title and body caps (OS toasts truncate long text anyway). */
export const NOTIFY_TITLE_MAX = 80;
export const NOTIFY_BODY_MAX = 240;
/** Rows claimed per call (the host polls every few seconds). */
export const NOTIFY_CLAIM_MAX = 10;
/** A row nobody claimed by now is stale (the app was closed): never shown. */
export const NOTIFY_STALE_MS = 10 * 60_000;
/** Rows kept per recipient; older ones are pruned when a new one is queued. */
export const NOTIFY_KEEP_MS = 24 * 60 * 60_000;
export const NOTIFY_PRUNE_BATCH = 20;
/** Most people one agent notification reaches (the thread's humans). */
export const NOTIFY_MAX_RECIPIENTS = 10;

export const NOTIFY_SOURCES = ["agent", "needs_you"] as const;
export type NotifySource = (typeof NOTIFY_SOURCES)[number];

export const desktopNotificationFields = {
  organizationId: v.string(),
  /** Recipient (Better Auth user id). */
  userId: v.string(),
  /** The thread or Home chat it came from (absent: nothing to open). */
  threadId: v.optional(v.id("threads")),
  /** In-app path a click opens: `/threads/hnd-12` or `/chat/<id>`. */
  path: v.string(),
  title: v.string(),
  body: v.string(),
  /** `agent`: notify_user. `needs_you`: an approval / request / connection. */
  source: v.union(v.literal("agent"), v.literal("needs_you")),
  createdAt: v.number(),
  /** Later events folded into this one inside NOTIFY_WINDOW_MS. */
  coalesced: v.optional(v.number()),
  /** Claimed by the desktop host or a browser tab (shown at most once). */
  deliveredAt: v.optional(v.number()),
};

/**
 * Inbox kinds that mean a person is really needed now: an approval, an
 * agent's question (request_human / ask), a run blocked on their harness
 * connection. Mentions, reviews, failures, assignments and routines are
 * FYI here: they stay in the inbox without a desktop notification.
 */
export const NEEDS_YOU_KINDS: readonly InboxKind[] = [
  "approval",
  "request",
  "connection",
];

const NEEDS_YOU_TITLES: Partial<Record<InboxKind, string>> = {
  approval: "needs your approval",
  request: "needs your input",
  connection: "needs a connection",
};

/**
 * "Approval needed · Spring launch" (the task's title, never its key), or
 * "HND-12 needs your input". The inbox row's title is the body.
 */
export const needsYouTitle = (
  kind: InboxKind,
  thread: { key: string; title: string }
): string =>
  kind === "approval" && thread.title.trim()
    ? notifyLine(`Approval needed · ${thread.title}`, NOTIFY_TITLE_MAX)
    : `${thread.key} ${NEEDS_YOU_TITLES[kind] ?? "needs you"}`;

/** The in-app page a click opens: the chat, else the thread. */
export const notificationPath = (
  thread: Pick<Doc<"threads">, "_id" | "kind" | "number">
): string =>
  isChatThread(thread)
    ? `/chat/${thread._id}`
    : `/threads/${threadKey(thread.number).toLowerCase()}`;

const WHITESPACE = /\s+/gu;

/** One line, trimmed and clipped with an ellipsis. */
export const notifyLine = (text: string, max: number): string => {
  const line = text.replace(WHITESPACE, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

/** The last notification for this (recipient, thread), as the throttle sees it. */
export interface LastNotification {
  createdAt: number;
  deliveredAt?: number;
}

/**
 * What a new event does: `send` a new notification, `merge` into the last
 * one (not shown yet: its text is replaced by the newer event's) or `drop`
 * (shown less than NOTIFY_WINDOW_MS ago: counted, never shown again).
 */
export const throttleDecision = (
  last: LastNotification | null,
  now: number
): "send" | "merge" | "drop" => {
  if (!last || now - last.createdAt >= NOTIFY_WINDOW_MS) {
    return "send";
  }
  return last.deliveredAt === undefined ? "merge" : "drop";
};

/** In-app paths only: never another origin (`//host`) or a scheme. */
export const isInAppPath = (path: string): boolean =>
  path.startsWith("/") && !path.startsWith("//") && !path.includes("\\");
