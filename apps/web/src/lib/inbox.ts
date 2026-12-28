import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type {
  InboxActor,
  InboxFilter,
  InboxKind,
  InboxView,
} from "@handoff/backend/convex/inboxModel";
import { kindOfFilter } from "@handoff/backend/convex/inboxModel";
import { useQuery } from "@tanstack/react-query";
import { usePaginatedQuery } from "convex/react";
import { colorFor } from "#/lib/person-color.ts";
import type { Participant } from "#/lib/thread-types.ts";
import { YOU_ID } from "#/lib/thread-types.ts";
import { harnessName, threadParam } from "#/lib/threads.ts";

// The viewer's inbox from Convex (api.inbox.*; rows are written by the thread
// runtime, see packages/backend/convex/inboxNotify.ts). Reads are live
// subscriptions; approve/deny and replies reuse api.threads.resolveApproval
// and api.threads.sendMessage.

export type {
  InboxActor,
  InboxFilter,
  InboxKind,
  InboxView,
} from "@handoff/backend/convex/inboxModel";
export type InboxItemId = Id<"inboxItems">;

export const INBOX_PAGE_SIZE = 25;
export const INBOX_RECENT = 8;
/** Badges show "99+" past this (the backend counts up to 100). */
export const BADGE_MAX = 99;

export const inboxCountsQuery = convexQuery(api.inbox.counts, {});
export const recentInboxQuery = convexQuery(api.inbox.list, {
  filter: "open",
  paginationOpts: { numItems: INBOX_RECENT, cursor: null },
});

/**
 * The to-do views (`open` and its kind filters) come back whole, as one final
 * page (inbox.list), so they need no pagination.
 */
export const isWholeView = (filter: InboxFilter): boolean =>
  filter === "open" || kindOfFilter[filter] !== undefined;

/**
 * A to-do view through TanStack Query: its live subscription outlives the
 * page (gcTime), so coming back to the Inbox shows it at once. `open` is the
 * very query Home and the bell keep open (recentInboxQuery), so it is
 * usually warm before the first visit. Cold, it waits on a busy backend like
 * any query (a second or more while dozens of agents run).
 */
const wholeViewQuery = (filter: InboxFilter) => {
  if (!isWholeView(filter)) {
    return convexQuery(api.inbox.list, "skip");
  }
  return filter === "open"
    ? recentInboxQuery
    : convexQuery(api.inbox.list, {
        filter,
        paginationOpts: { numItems: INBOX_RECENT, cursor: null },
      });
};

const NO_MORE = () => undefined;

export interface InboxFeed {
  loadMore: (numItems: number) => void;
  results: InboxView[];
  status: "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted";
}

/** One filter of the inbox, newest first; `loadMore` pages on. */
export const useInboxFeed = (filter: InboxFilter): InboxFeed => {
  const whole = isWholeView(filter);
  const { data } = useQuery(wholeViewQuery(filter));
  const paged = usePaginatedQuery(api.inbox.list, whole ? "skip" : { filter }, {
    initialNumItems: INBOX_PAGE_SIZE,
  });
  if (!whole) {
    return paged;
  }
  return data
    ? { results: data.page, status: "Exhausted", loadMore: NO_MORE }
    : { results: [], status: "LoadingFirstPage", loadMore: NO_MORE };
};

export const badgeText = (count: number): string =>
  count > BADGE_MAX ? `${BADGE_MAX}+` : String(count);

/** A `connection` row's action, by why the run is blocked. */
const connectionActionText = (item: InboxView): string => {
  const detail = item.detail?.kind === "connection" ? item.detail : undefined;
  const harness = detail ? harnessName(detail.harnessId) : "a coding agent";
  if (detail?.errorCode === "usage_limit") {
    return `hit the ${harness} usage limit`;
  }
  if (detail?.errorCode === "needs_reconnect") {
    return `needs ${harness} reconnected to run`;
  }
  return `needs ${harness} connected to run`;
};

/** "asks for approval", "mentioned you", ... after the actor's name. */
export const actionText = (item: InboxView): string => {
  switch (item.kind) {
    case "approval":
      return "asks for approval";
    case "mention":
      return "mentioned you";
    case "request":
      return "needs your input";
    case "review": {
      const number =
        item.detail?.kind === "review" ? ` #${item.detail.number}` : "";
      return item.preview.startsWith("Ready for review")
        ? `marked PR${number} ready for review`
        : `opened PR${number}`;
    }
    case "assignment":
      return "assigned you this task";
    case "connection":
      return connectionActionText(item);
    case "routine":
      return "stopped a routine";
    default:
      return item.sessionId ? "failed" : "moved the task to Failed";
  }
};

/** A row about a thread (every kind but `routine`). */
export type ThreadInboxView = InboxView & {
  kind: Exclude<InboxKind, "routine">;
  thread: NonNullable<InboxView["thread"]>;
};

export const isThreadItem = (item: InboxView): item is ThreadInboxView =>
  item.thread !== undefined && item.kind !== "routine";

/** What the row is about: the thread key + title, or "Routine" + its name. */
export const subjectOf = (item: InboxView): { key: string; title: string } =>
  item.thread
    ? { key: item.thread.key, title: item.thread.title }
    : { key: "Routine", title: item.routine?.name ?? "" };

/** The thread page, scrolled to the entry the item points at. */
export const threadLinkOf = (item: ThreadInboxView) => ({
  to: "/threads/$threadId" as const,
  params: { threadId: threadParam(item.thread.key) },
  hash: item.activityId ? `activity-${item.activityId}` : undefined,
});

/** The routine page of a `routine` row. */
export const routineLinkOf = (routineId: string) => ({
  to: "/routines/$routineId" as const,
  params: { routineId },
});

export const isPendingApproval = (item: InboxView): boolean =>
  item.detail?.kind === "approval" && item.detail.state === "pending";

/** The row's actor as a thread participant, for `ParticipantAvatar`. */
export const actorParticipant = (actor: InboxActor): Participant => {
  if (actor.kind === "human") {
    const isYou = actor.isYou === true;
    return {
      kind: "human",
      id: isYou ? YOU_ID : actor.key,
      name: actor.name,
      handle: "",
      image: actor.image,
      isYou,
      color: colorFor(actor.userId ?? actor.key),
    };
  }
  const base = {
    id: actor.key,
    handle: actor.key,
    name: actor.name,
    cost: 0,
    lastActive: "—",
    model: "",
    role: "",
    status: "working" as const,
  };
  if (actor.kind === "worker") {
    return {
      ...base,
      kind: "worker",
      orchestratorId: actor.key,
      harness: actor.harnessId ? harnessName(actor.harnessId) : undefined,
    };
  }
  // Orchestrators keep their tile; system rows use the lead's Handoff mark.
  return {
    ...base,
    kind: "orchestrator",
    orchestratorId: actor.key,
    isLead: actor.kind === "system" ? true : (actor.isLead ?? false),
    icon: actor.icon,
  };
};
