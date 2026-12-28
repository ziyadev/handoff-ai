import type { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { priorityRank } from "#/components/threads/priority.tsx";
import { NO_REPO } from "#/lib/thread-kind.ts";
import type { ThreadStatus } from "#/lib/thread-types.ts";
import type { ThreadListStatus, ThreadSource } from "#/lib/threads.ts";
import { toListStatus } from "#/lib/threads.ts";

// The board view of /threads (docs/plans/multica-learnings.md 1.1): one
// `api.threadBoard.column` query per status column.

export type BoardColumnArgs = FunctionArgs<typeof api.threadBoard.column>;
export type BoardColumnResult = FunctionReturnType<
  typeof api.threadBoard.column
>;
export type BoardCard = BoardColumnResult["cards"][number];
export type BoardSort = NonNullable<BoardColumnArgs["sort"]>;
type BoardSourceKind = NonNullable<BoardColumnArgs["sourceKind"]>;

/** Sources threads can't come from (signal-only kinds); filtered client-side. */
const CLIENT_ONLY_SOURCES: readonly Exclude<ThreadSource, BoardSourceKind>[] = [
  "clickhouse",
];

/** The `sourceKind` arg for a source filter, when the server can apply it. */
export const serverSourceKind = (
  source: ThreadSource | undefined
): BoardSourceKind | undefined => {
  if (source === undefined) {
    return;
  }
  return CLIENT_ONLY_SOURCES.some((item) => item === source)
    ? undefined
    : (source as BoardSourceKind);
};

export interface BoardColumnDef {
  /** Collapsed (DESIGN.md 5.7 `w-11`) while it has no cards. */
  collapsedWhenEmpty?: boolean;
  label: string;
  /** Only cards updated in the last N days (Done). */
  recentDays?: number;
  sort: BoardSort;
  status: ThreadStatus;
}

export const BOARD_COLUMNS: readonly BoardColumnDef[] = [
  { status: "backlog", label: "Backlog", sort: "priority" },
  { status: "todo", label: "To do", sort: "priority" },
  { status: "progress", label: "In progress", sort: "priority" },
  { status: "review", label: "Ready for you", sort: "priority" },
  { status: "done", label: "Done", sort: "recent", recentDays: 14 },
  {
    status: "failed",
    label: "Failed",
    sort: "recent",
    collapsedWhenEmpty: true,
  },
];

/**
 * The column to scroll the board to on open: the first that has tasks, when
 * the columns before it are all empty (a newcomer whose tasks are all done
 * would otherwise see four empty columns and Done off to the right).
 * Undefined when the first column has tasks or nothing does.
 */
export const boardFocusStatus = (
  taskStatuses: readonly ThreadStatus[]
): ThreadStatus | undefined => {
  const present = new Set(taskStatuses);
  const first = BOARD_COLUMNS.find((def) => present.has(def.status));
  return first && first !== BOARD_COLUMNS[0] ? first.status : undefined;
};

/** Only on the board when the "Cancelled" filter is on. */
export const CANCELLED_COLUMN: BoardColumnDef = {
  status: "cancelled",
  label: "Cancelled",
  sort: "recent",
};

/** Board names of every status (the "Move to" menu). */
export const boardStatusLabel: Record<ThreadStatus, string> = {
  backlog: "Backlog",
  todo: "To do",
  progress: "In progress",
  review: "Ready for you",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};

export const MOVE_TARGETS: readonly ThreadStatus[] = [
  "backlog",
  "todo",
  "progress",
  "review",
  "done",
  "failed",
  "cancelled",
];

/**
 * Moving a live thread here asks first: Done / Cancelled / Failed stop its
 * running agents; Backlog parks it without stopping them.
 */
export const confirmsWhenLive = (status: ThreadStatus) =>
  status === "done" ||
  status === "cancelled" ||
  status === "failed" ||
  status === "backlog";

export const COLUMN_PAGE = 50;
export const COLUMN_MAX = 200;

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/**
 * `updatedSince` for a "last N days" column, rounded down to the hour so the
 * query argument (and its subscription) stays stable between renders.
 */
export const recentSince = (days: number, now: number) =>
  Math.floor((now - days * DAY_MS) / HOUR_MS) * HOUR_MS;

/** The toolbar's assignee choices that the board queries understand. */
export type AssigneeScope = "me" | "unassigned";

/** Filters the toolbar applies to every column. */
export interface BoardFilters {
  /** "me" = assigned to the viewer, "unassigned" = nobody; undefined = anyone. */
  assignee?: AssigneeScope;
  /** The status tab: keeps cards whose list status it accepts (same predicate as the list). */
  listStatus?: (status: ThreadListStatus) => boolean;
  /** Only threads this orchestrator joined (a specialist's page). */
  orchestratorId?: Id<"orchestrators">;
  /** Repository full name picked in the toolbar (or `NO_REPO`); undefined = all. */
  repo?: string;
  /** Resolved id of `repo`, when it is a connected repository. */
  repositoryId?: Id<"repositories">;
  /** Free-text search on key, title and repository. */
  search: string;
  /** Keys the full-text search found by what was said in them. */
  searchKeys?: ReadonlySet<string>;
  source?: ThreadSource;
}

/** Client-side filters (search, and repo/source when the server can't). */
export const cardMatchesFilters = (card: BoardCard, filters: BoardFilters) => {
  const repo = card.repoFullName ?? NO_REPO;
  if (
    filters.listStatus &&
    !filters.listStatus(toListStatus(card.status, card.attention))
  ) {
    return false;
  }
  if (filters.repo !== undefined && repo !== filters.repo) {
    return false;
  }
  if (filters.source !== undefined && card.source.kind !== filters.source) {
    return false;
  }
  if (
    filters.orchestratorId !== undefined &&
    !card.agents.some(
      (agent) =>
        agent.kind === "orchestrator" &&
        agent.orchestratorId === filters.orchestratorId
    )
  ) {
    return false;
  }
  const search = filters.search.trim().toLowerCase();
  if (!search) {
    return true;
  }
  return (
    `${card.key} ${card.title} ${repo}`.toLowerCase().includes(search) ||
    filters.searchKeys?.has(card.key) === true
  );
};

/** Whether a card belongs in a column query with these server-side args. */
export const cardFitsArgs = (card: BoardCard, args: BoardColumnArgs) =>
  args.status === card.status &&
  (args.repositoryId === undefined ||
    card.repositoryId === args.repositoryId) &&
  (args.sourceKind === undefined || card.source.kind === args.sourceKind) &&
  (args.assignee !== "unassigned" || card.assigneeUserId === undefined) &&
  (args.leadOrchestratorId === undefined ||
    card.lead?.orchestratorId === args.leadOrchestratorId) &&
  (args.updatedSince === undefined || card.updatedAt >= args.updatedSince);

/**
 * Puts `card` where the column query would: newest first with `recent`,
 * else at the top of its priority level (levels urgent to none).
 */
export const insertCard = (
  cards: readonly BoardCard[],
  card: BoardCard,
  sort: BoardSort | undefined
): BoardCard[] => {
  if (sort === "recent") {
    return [card, ...cards];
  }
  const rank = priorityRank[card.priority];
  const index = cards.findIndex((item) => priorityRank[item.priority] >= rank);
  if (index === -1) {
    return [...cards, card];
  }
  return [...cards.slice(0, index), card, ...cards.slice(index)];
};
