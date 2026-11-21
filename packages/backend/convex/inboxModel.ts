import type { Infer } from "convex/values";
import { v } from "convex/values";
import { orchestratorIconValidator } from "./teamModel";

// The inbox: one row per (recipient, thing that needs them). Rows are written
// by inboxNotify.ts from hooks in the thread runtime and read by inbox.ts.
// Validators, caps and the pure recipient rule live here so schema.ts and the
// tests can import them without pulling in Better Auth.

export const INBOX_KINDS = [
  "approval",
  "mention",
  "review",
  "failure",
] as const;
export type InboxKind = (typeof INBOX_KINDS)[number];
export const inboxKindValidator = v.union(
  v.literal("approval"),
  v.literal("mention"),
  v.literal("review"),
  v.literal("failure")
);

/** Headline (question, message, PR title, failure reason). */
export const INBOX_TITLE_MAX = 200;
/** Second line (approval detail, PR number/branch, raw error tail). */
export const INBOX_PREVIEW_MAX = 280;
/** Page size cap for `inbox.list`. */
export const INBOX_PAGE_MAX = 50;
/** Counts stop here; the badge shows "99+". */
export const INBOX_COUNT_CAP = 100;
/** Humans considered when falling back to every thread writer. */
export const MAX_FALLBACK_RECIPIENTS = 50;
/** Rows touched by one bulk write (mark all read, resolve an approval). */
export const INBOX_BULK_MAX = 200;
/**
 * A member counts as viewing a thread for this long after the open thread
 * page's last heartbeat (sent every ~25s while the tab is visible).
 */
export const VIEW_FRESH_MS = 60_000;
/** A heartbeat only rewrites `lastViewedAt` once it is this old (less OCC churn). */
export const VIEW_THROTTLE_MS = 15_000;
/** Kinds kept as one open row per (recipient, thread), updated in place. */
export const COLLAPSED_KINDS: readonly InboxKind[] = ["failure", "review"];

export const inboxItemFields = {
  organizationId: v.string(),
  /** Recipient (Better Auth user id). */
  userId: v.string(),
  kind: inboxKindValidator,
  threadId: v.id("threads"),
  /** The timeline entry it points at (deep link + dedupe). */
  activityId: v.optional(v.id("threadActivities")),
  sessionId: v.optional(v.id("sessions")),
  /** Who caused it: agent key or `user:<id>`; absent = the system. */
  actorKey: v.optional(v.string()),
  title: v.string(),
  preview: v.string(),
  createdAt: v.number(),
  readAt: v.optional(v.number()),
  /** Archiving also marks the row read, so the unread index never sees it. */
  archivedAt: v.optional(v.number()),
  /** Approval answered (by anyone) or failure recovered. */
  resolvedAt: v.optional(v.number()),
};

/**
 * Filters. `open` is the default to-do view: unread rows that still need
 * something, plus approvals still pending (even once read). Kind filters
 * narrow `open`. `read` and `archived` ("Done") are the hidden history;
 * `all` is everything not archived. `unread` backs the badge counts.
 */
export const INBOX_FILTERS = [
  "open",
  "all",
  "unread",
  "read",
  "approvals",
  "mentions",
  "reviews",
  "failures",
  "archived",
] as const;
export type InboxFilter = (typeof INBOX_FILTERS)[number];
export const inboxFilterValidator = v.union(
  v.literal("open"),
  v.literal("all"),
  v.literal("unread"),
  v.literal("read"),
  v.literal("approvals"),
  v.literal("mentions"),
  v.literal("reviews"),
  v.literal("failures"),
  v.literal("archived")
);

export const kindOfFilter: Partial<Record<InboxFilter, InboxKind>> = {
  approvals: "approval",
  mentions: "mention",
  reviews: "review",
  failures: "failure",
};

const WHITESPACE_RUN = /\s+/gu;

/** One line, trimmed, at most `max` characters (ellipsis when cut). */
export const clampLine = (text: string, max: number): string => {
  const line = text.replace(WHITESPACE_RUN, " ").trim();
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`;
};

/** The last `max` characters of a log (newlines kept), for failure tails. */
export const tailOf = (text: string, max: number): string => {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : `…${trimmed.slice(-(max - 1))}`;
};

/**
 * Who gets an item: `candidates` that are still workspace members, minus the
 * person who caused it, unique, in order. When nobody is left and a
 * `fallback` list is given (approvals), the same rule applies to it.
 */
export const pickRecipients = (input: {
  actorUserId: string | null;
  candidates: readonly string[];
  fallback?: readonly string[];
  members: ReadonlySet<string>;
}): string[] => {
  const pick = (ids: readonly string[]) => {
    const out: string[] = [];
    for (const id of ids) {
      if (
        id !== input.actorUserId &&
        input.members.has(id) &&
        !out.includes(id)
      ) {
        out.push(id);
      }
    }
    return out;
  };
  const primary = pick(input.candidates);
  if (primary.length > 0 || !input.fallback) {
    return primary;
  }
  return pick(input.fallback);
};

export const actorValidator = v.object({
  kind: v.union(
    v.literal("human"),
    v.literal("orchestrator"),
    v.literal("worker"),
    v.literal("system")
  ),
  /** Agent key or `user:<id>`; "system" for system rows. */
  key: v.string(),
  name: v.string(),
  image: v.union(v.string(), v.null()),
  userId: v.optional(v.string()),
  harnessId: v.optional(v.string()),
  /** Orchestrator tile icon. */
  icon: v.optional(orchestratorIconValidator),
  /** A human actor who is the viewer. */
  isYou: v.optional(v.boolean()),
  isLead: v.optional(v.boolean()),
});
export type InboxActor = Infer<typeof actorValidator>;

/** Live detail joined from the timeline entry / session at read time. */
export const inboxDetailValidator = v.union(
  v.object({
    kind: v.literal("approval"),
    question: v.string(),
    detail: v.string(),
    state: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("denied"),
      v.literal("superseded")
    ),
    resolvedByName: v.optional(v.string()),
    resolvedAt: v.optional(v.number()),
    /** `workspace_change`: target label, before -> after rows, approver capability. */
    change: v.optional(
      v.object({
        target: v.string(),
        rows: v.array(
          v.object({ field: v.string(), before: v.string(), after: v.string() })
        ),
        capability: v.string(),
      })
    ),
  }),
  v.object({ kind: v.literal("mention"), body: v.string() }),
  v.object({
    kind: v.literal("review"),
    number: v.number(),
    title: v.string(),
    url: v.string(),
    branch: v.string(),
    state: v.union(
      v.literal("draft"),
      v.literal("open"),
      v.literal("merged"),
      v.literal("closed")
    ),
    additions: v.number(),
    deletions: v.number(),
    files: v.number(),
    checks: v.object({
      state: v.union(
        v.literal("passing"),
        v.literal("running"),
        v.literal("failing")
      ),
      done: v.number(),
      total: v.number(),
    }),
  }),
  v.object({
    kind: v.literal("failure"),
    reason: v.string(),
    /** Raw error tail from the session, when it was a session failure. */
    tail: v.optional(v.string()),
    sessionAgentKey: v.optional(v.string()),
  })
);
export type InboxDetail = Infer<typeof inboxDetailValidator>;

export const inboxViewValidator = v.object({
  _id: v.id("inboxItems"),
  kind: inboxKindValidator,
  title: v.string(),
  preview: v.string(),
  createdAt: v.number(),
  readAt: v.optional(v.number()),
  archivedAt: v.optional(v.number()),
  resolvedAt: v.optional(v.number()),
  activityId: v.optional(v.id("threadActivities")),
  sessionId: v.optional(v.id("sessions")),
  thread: v.object({
    _id: v.id("threads"),
    key: v.string(),
    title: v.string(),
    status: v.string(),
  }),
  actor: actorValidator,
  detail: v.union(inboxDetailValidator, v.null()),
});
export type InboxView = Infer<typeof inboxViewValidator>;

export const inboxCountsValidator = v.object({
  unread: v.number(),
  approvalsPending: v.number(),
  /** Rows in the default view: unread and unresolved, or still pending. */
  open: v.number(),
  /** Open rows per kind (tab counts). */
  byKind: v.object({
    approval: v.number(),
    mention: v.number(),
    review: v.number(),
    failure: v.number(),
  }),
});
