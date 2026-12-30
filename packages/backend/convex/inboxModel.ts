import type { Infer } from "convex/values";
import { v } from "convex/values";
import { askQuestionValidator } from "./askFormModel";
import {
  routinePauseReasonValidator,
  routineStatusValidator,
} from "./routineModel";
import { orchestratorIconValidator } from "./teamModel";
import {
  approvalChangeValidator,
  approvalPurposeValidator,
} from "./threadModel";

// The inbox: one row per (recipient, thing that needs them). Rows are written
// by inboxNotify.ts from hooks in the thread runtime and read by inbox.ts.
// Validators, caps and the pure recipient rule live here so schema.ts and the
// tests can import them without pulling in Better Auth.

export const INBOX_KINDS = [
  "approval",
  "mention",
  "review",
  "failure",
  // A member was assigned a thread (threadAssign.ts -> notifyAssigned).
  "assignment",
  // A run is blocked until someone connects a harness (notifyConnectionNeeded).
  "connection",
  // A routine stopped on its own (routineNotify.ts): no thread, `routineId` set.
  "routine",
  // An agent asked a person for input (request_human -> notifyHumanRequest).
  "request",
] as const;
export type InboxKind = (typeof INBOX_KINDS)[number];
export const inboxKindValidator = v.union(
  v.literal("approval"),
  v.literal("mention"),
  v.literal("review"),
  v.literal("failure"),
  v.literal("assignment"),
  v.literal("connection"),
  v.literal("routine"),
  v.literal("request")
);

/** Headline (question, message, PR title, failure reason). */
export const INBOX_TITLE_MAX = 200;
/** Second line (approval detail, PR number/branch, raw error tail). */
export const INBOX_PREVIEW_MAX = 280;
/** An agent's request for input (request_human): the question's length cap. */
export const REQUEST_QUESTION_MAX = 240;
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
export const COLLAPSED_KINDS: readonly InboxKind[] = [
  "failure",
  "review",
  "connection",
  "request",
];
/**
 * Kinds that stay in the To-do view until resolved, even once read: a
 * pending approval, a thread assigned to you (until it closes or is
 * reassigned), a run waiting for your connection, an agent waiting for your
 * input (until someone replies or the thread is done).
 */
export const STANDING_KINDS: readonly InboxKind[] = [
  "approval",
  "assignment",
  "connection",
  "routine",
  "request",
];
/**
 * "Needs your input": the inbox kinds that mean an agent is waiting on the
 * recipient (an open ask from request_human or a worker's question, or a
 * pending approval). The one signal for OS notifications: everything else
 * (mentions, reviews, failures) is informational. See `needsYourInput` and
 * the `inbox.needsInput` query.
 */
export const NEEDS_INPUT_KINDS: readonly InboxKind[] = ["request", "approval"];

/** Whether an inbox row is an unresolved "Needs your input" item. */
export const needsYourInput = (row: {
  archivedAt?: number;
  kind: InboxKind;
  resolvedAt?: number;
}): boolean =>
  NEEDS_INPUT_KINDS.includes(row.kind) &&
  row.resolvedAt === undefined &&
  row.archivedAt === undefined;

/** Kinds a member viewing the thread still gets (pre-read) instead of skipping. */
export const KEPT_WHILE_VIEWING: readonly InboxKind[] = STANDING_KINDS;

/**
 * An agent actor as it was when the row was written (name, tile, lead or
 * not), so reading the inbox never touches the agent's row, which changes
 * at every step it takes.
 */
export const storedActorValidator = v.object({
  kind: v.union(v.literal("orchestrator"), v.literal("worker")),
  key: v.string(),
  name: v.string(),
  harnessId: v.optional(v.string()),
  icon: v.optional(orchestratorIconValidator),
  isLead: v.optional(v.boolean()),
});
export type StoredActor = Infer<typeof storedActorValidator>;

export const inboxItemFields = {
  organizationId: v.string(),
  /** Recipient (Better Auth user id). */
  userId: v.string(),
  kind: inboxKindValidator,
  /** Unset only for `routine` rows (they point at `routineId`). */
  threadId: v.optional(v.id("threads")),
  /** `routine` rows: the routine that stopped. */
  routineId: v.optional(v.id("routines")),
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
  /**
   * The thread's number and title when the row was written (the title is
   * kept in step on rename): reading the inbox never reads the thread, which
   * changes at every agent step. Absent on older rows (read live).
   */
  threadNumber: v.optional(v.number()),
  threadTitle: v.optional(v.string()),
  /** `actorKey`'s agent as it was (absent for people, the system, older rows). */
  actorView: v.optional(storedActorValidator),
};

/**
 * Filters. `open` is the default to-do view: unread rows that still need
 * something, plus unresolved STANDING_KINDS rows (even once read). Kind filters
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
  "requests",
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
  v.literal("requests"),
  v.literal("archived")
);

export const kindOfFilter: Partial<Record<InboxFilter, InboxKind>> = {
  approvals: "approval",
  mentions: "mention",
  reviews: "review",
  failures: "failure",
  requests: "request",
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

/**
 * Who hears about a blocked run (team-launch 1.4): the requester while still
 * a member; else the thread's assignee; else the lead orchestrator's
 * on-call; else the workspace owners. Only the first non-empty step is used.
 */
export const pickConnectionRecipients = (input: {
  assigneeUserId?: string;
  members: ReadonlySet<string>;
  onCallUserId?: string | null;
  ownerIds: readonly string[];
  requesterUserIds: readonly string[];
}): string[] => {
  const chain: readonly (readonly string[])[] = [
    input.requesterUserIds,
    input.assigneeUserId ? [input.assigneeUserId] : [],
    input.onCallUserId ? [input.onCallUserId] : [],
    input.ownerIds,
  ];
  for (const step of chain) {
    const picked = pickRecipients({
      actorUserId: null,
      candidates: step,
      members: input.members,
    });
    if (picked.length > 0) {
      return picked;
    }
  }
  return [];
};

/**
 * Who an agent's request for input (request_human) reaches: the member it
 * named; else the thread's assignee; else the on-call of the orchestrator
 * asking; else the thread's people; else every thread writer. Only the first
 * non-empty step is used.
 */
export const pickRequestRecipients = (input: {
  assigneeUserId?: string;
  involvedUserIds: readonly string[];
  members: ReadonlySet<string>;
  namedUserId?: string;
  onCallUserId?: string | null;
  writerIds: readonly string[];
}): string[] => {
  const chain: readonly (readonly string[])[] = input.namedUserId
    ? [[input.namedUserId]]
    : [
        input.assigneeUserId ? [input.assigneeUserId] : [],
        input.onCallUserId ? [input.onCallUserId] : [],
        input.involvedUserIds,
        input.writerIds,
      ];
  for (const step of chain) {
    const picked = pickRecipients({
      actorUserId: null,
      candidates: step,
      members: input.members,
    });
    if (picked.length > 0) {
      return picked;
    }
  }
  return [];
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

/** One open "Needs your input" item (inbox.needsInput). */
export const needsInputItemValidator = v.object({
  _id: v.id("inboxItems"),
  kind: v.union(v.literal("request"), v.literal("approval")),
  /** The question asked. */
  title: v.string(),
  createdAt: v.number(),
  /** Unread: a notification for it hasn't been seen yet. */
  unread: v.boolean(),
  threadId: v.id("threads"),
  threadKey: v.string(),
  threadTitle: v.string(),
  /** The ask's timeline entry (deep link). */
  activityId: v.optional(v.id("threadActivities")),
  /** Who asks (an agent, usually). */
  actor: actorValidator,
  /** A request's quick replies (answered from Home and the Inbox in one click). */
  choices: v.optional(v.array(v.string())),
  /** A request that is a form (askFormModel.ts): its questions. */
  questions: v.optional(v.array(askQuestionValidator)),
  /** A form's own words (the ask's message). */
  intro: v.optional(v.string()),
  /** A workspace-change approval: the capability the approver needs. */
  capability: v.optional(v.string()),
  /** An approval: its plain question and yes button (approvalPlain.ts). */
  headline: v.optional(v.string()),
  approveLabel: v.optional(v.string()),
});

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
    /** `bypass`: withdrawn because approvals were turned off (Never ask mode). */
    supersededReason: v.optional(
      v.union(v.literal("bypass"), v.literal("interrupted"))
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
    /**
     * What it asks, structured (approvalPlain.describeApproval builds the
     * plain card from it). `purpose.input` keeps only `instructions`.
     */
    purpose: v.optional(approvalPurposeValidator),
    rawChange: v.optional(approvalChangeValidator),
    /** The agent's word on whether it can be undone. */
    canUndo: v.optional(v.boolean()),
    /** The Ask me first line it falls under. */
    askFirst: v.optional(v.string()),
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
  }),
  v.object({
    kind: v.literal("assignment"),
    /** Still assigned to the recipient (false once reassigned or unassigned). */
    current: v.boolean(),
    assigneeUserId: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal("connection"),
    harnessId: v.string(),
    /** The session's error (who has no connection, and what to do). */
    reason: v.string(),
    sessionAgentKey: v.optional(v.string()),
    /**
     * Why the run is blocked (sessions.errorCode): `needs_connection`,
     * `needs_reconnect` or `usage_limit`; absent once it runs again.
     */
    errorCode: v.optional(v.string()),
    /** `usage_limit`: when the plan's limit resets (ms), when known. */
    resetsAt: v.optional(v.number()),
  }),
  v.object({
    kind: v.literal("routine"),
    /** The routine's status now; null once it was removed. */
    status: v.union(routineStatusValidator, v.null()),
    /** Why it is paused / in error now (unset once it runs again). */
    pauseReason: v.optional(routinePauseReasonValidator),
  }),
  v.object({
    kind: v.literal("request"),
    /** What the agent needs from the recipient. */
    question: v.string(),
    /** Still waiting (false once someone replied or the thread closed). */
    open: v.boolean(),
    /** Quick replies the agent offered (one click answers). */
    choices: v.optional(v.array(v.string())),
    /** A form's questions (answered in a dialog from the Inbox). */
    questions: v.optional(v.array(askQuestionValidator)),
    /** A form's own words (the ask's message). */
    intro: v.optional(v.string()),
    /** The ask's timeline entry (answering a form names it). */
    activityId: v.optional(v.id("threadActivities")),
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
  /** Unset for `routine` rows (see `routine`). */
  thread: v.optional(
    v.object({
      _id: v.id("threads"),
      key: v.string(),
      title: v.string(),
      /** Unset on rows read without the live thread. */
      status: v.optional(v.string()),
    })
  ),
  /** `routine` rows: the routine (links to /routines/<id>). */
  routine: v.optional(v.object({ _id: v.id("routines"), name: v.string() })),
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
    assignment: v.number(),
    connection: v.number(),
    routine: v.number(),
    request: v.number(),
  }),
});

// Notification preferences (Settings > Preferences > Notifications). A muted
// kind is still recorded (history, and a pending approval stays actionable in
// the To-do view), but arrives already read: no unread badge, not in "open"
// unless it is a pending approval, and never in the daily digest. Unset or
// missing preferences mean "on", so users without a prefs row are unchanged.

/** The preference toggle that governs each inbox kind. */
export const NOTIFY_PREF_OF_KIND = {
  mention: "notifyMentions",
  review: "notifyAssignments",
  approval: "notifyAgentQuestions",
  failure: "notifyRunFailures",
  assignment: "notifyAssignments",
  connection: "notifyRunFailures",
  routine: "notifyRunFailures",
  request: "notifyAgentQuestions",
} as const satisfies Record<InboxKind, string>;

export type NotifyPrefKey = (typeof NOTIFY_PREF_OF_KIND)[InboxKind];
export type NotifyPrefs = Partial<Record<NotifyPrefKey, boolean>>;

/** True when the recipient wants unread rows of this kind (default on). */
export const wantsKind = (
  prefs: NotifyPrefs | null | undefined,
  kind: InboxKind
): boolean => prefs?.[NOTIFY_PREF_OF_KIND[kind]] !== false;

// Daily digest (inboxDigest.ts): one email per opted-in user listing their
// unread, unarchived inbox rows created since their last digest.

/** Weekdays at 08:00 UTC (no per-user timezone is stored). */
export const DIGEST_CRON = "0 8 * * 1-5";
/** Rows listed in one digest email; the rest are summarized as "N more". */
export const DIGEST_ITEMS_MAX = 20;
/** Opted-in users handled per scheduled batch. */
export const DIGEST_USERS_PER_BATCH = 50;
/** First digest (or after a long pause) looks back at most this far: covers a weekend. */
export const DIGEST_MAX_LOOKBACK_MS = 4 * 24 * 60 * 60 * 1000;

/** Start of the digest window: the last digest, but never older than the lookback. */
export const digestSince = (
  lastSentAt: number | undefined,
  now: number
): number => Math.max(lastSentAt ?? 0, now - DIGEST_MAX_LOOKBACK_MS);

/**
 * Rows a digest lists: unread, unarchived, unresolved, created after `since`,
 * newest first. `total` counts every match; `items` keeps the first
 * DIGEST_ITEMS_MAX.
 */
export const selectDigestItems = <
  T extends {
    archivedAt?: number;
    createdAt: number;
    readAt?: number;
    resolvedAt?: number;
  },
>(
  rows: readonly T[],
  since: number
): { items: T[]; total: number } => {
  const fresh = rows
    .filter(
      (row) =>
        row.readAt === undefined &&
        row.archivedAt === undefined &&
        row.resolvedAt === undefined &&
        row.createdAt > since
    )
    .sort((a, b) => b.createdAt - a.createdAt);
  return { items: fresh.slice(0, DIGEST_ITEMS_MAX), total: fresh.length };
};
