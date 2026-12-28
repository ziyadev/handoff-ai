import { convexQuery } from "@convex-dev/react-query";
import { useDroppable } from "@dnd-kit/core";
import { api } from "@handoff/backend/convex/_generated/api";
import { Add01Icon } from "@hugeicons/core-free-icons";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useId, useMemo, useState } from "react";
import { StatusIcon } from "#/components/status-icon.tsx";
import type {
  BoardColumnArgs,
  BoardColumnDef,
  BoardFilters,
} from "#/components/threads/board/board-model.ts";
import {
  COLUMN_MAX,
  COLUMN_PAGE,
  cardMatchesFilters,
  recentSince,
  serverSourceKind,
} from "#/components/threads/board/board-model.ts";
import type { CardActions } from "#/components/threads/board/thread-card.tsx";
import { ThreadCard } from "#/components/threads/board/thread-card.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { ThreadStatus } from "#/lib/thread-types.ts";

// DESIGN.md 5.7 column: sunken well, header (glyph, name, count, +), cards,
// "Show more" (a higher `limit`). One `api.threadBoard.column` subscription
// per column, so a change in one column doesn't re-run the others.

const SKELETON_CARDS = ["a", "b", "c"] as const;
const COLUMN_FRAME = "border-divider bg-sunken rounded-xl border";
const DROP_OVER =
  "border-brand-line bg-[color-mix(in_srgb,var(--brand)_6%,var(--sunken))]";

/** Query args without `undefined` fields (stable keys, valid Convex args). */
const columnArgs = (
  def: BoardColumnDef,
  filters: BoardFilters,
  limit: number,
  now: number
): BoardColumnArgs => {
  const args: BoardColumnArgs = { status: def.status, limit, sort: def.sort };
  if (def.recentDays !== undefined) {
    args.updatedSince = recentSince(def.recentDays, now);
  }
  if (filters.repositoryId !== undefined) {
    args.repositoryId = filters.repositoryId;
  }
  if (filters.assignee !== undefined) {
    args.assignee = filters.assignee;
  }
  const sourceKind = serverSourceKind(filters.source);
  if (sourceKind !== undefined) {
    args.sourceKind = sourceKind;
  }
  return args;
};

/**
 * A specialist's filter is client-side, so a first page of 50 could look
 * empty: its columns load the most a column allows.
 */
const firstLimit = (filters: BoardFilters) =>
  filters.orchestratorId === undefined ? COLUMN_PAGE : COLUMN_MAX;

interface BoardColumnProps extends CardActions {
  def: BoardColumnDef;
  filters: BoardFilters;
  now: number;
  /** "+" in the header: start a thread in this column (Backlog / Todo). */
  onAdd?: (status: ThreadStatus) => void;
}

const CollapsedColumn = ({
  def,
  isOver,
  setNodeRef,
}: {
  def: BoardColumnDef;
  isOver: boolean;
  setNodeRef: (node: HTMLElement | null) => void;
}) => (
  <section
    aria-label={`${def.label}, no tasks`}
    className={cn(
      COLUMN_FRAME,
      "relative flex w-11 shrink-0 flex-col items-center gap-2 py-2.5 transition-colors",
      isOver && DROP_OVER
    )}
    ref={setNodeRef}
  >
    <StatusIcon status={def.status} />
    <span className="text-sm font-semibold [writing-mode:vertical-rl]">
      {def.label}
    </span>
    <span className="text-fg-3 text-sm font-medium tabular-nums">0</span>
  </section>
);

export const BoardColumn = ({
  def,
  filters,
  now,
  onAdd,
  onMove,
  onPriority,
}: BoardColumnProps) => {
  const headingId = useId();
  const [limit, setLimit] = useState(() => firstLimit(filters));
  const args = useMemo(
    () => columnArgs(def, filters, limit, now),
    [def, filters, limit, now]
  );
  // "Show more" and Done's hourly `updatedSince` change the query key: keep
  // the cards on screen (and the scroll) while the new page loads.
  const { data, isError } = useQuery({
    ...convexQuery(api.threadBoard.column, args),
    placeholderData: keepPreviousData,
  });
  const { isOver, setNodeRef } = useDroppable({ id: def.status });
  const cards = useMemo(
    () =>
      (data?.cards ?? []).filter((card) => cardMatchesFilters(card, filters)),
    [data, filters]
  );
  const showMore = useCallback(
    () => setLimit((current) => Math.min(current + COLUMN_PAGE, COLUMN_MAX)),
    []
  );
  const add = useCallback(() => onAdd?.(def.status), [def.status, onAdd]);

  const hasMore = data?.hasMore === true;
  if (def.collapsedWhenEmpty && data && cards.length === 0 && !hasMore) {
    return (
      <CollapsedColumn def={def} isOver={isOver} setNodeRef={setNodeRef} />
    );
  }

  const count = data ? `${cards.length}${hasMore ? "+" : ""}` : null;
  let body: ReactNode;
  if (isError) {
    body = (
      <li className="text-red px-1 py-2 text-xs">Couldn't load this column.</li>
    );
  } else if (data) {
    body =
      cards.length > 0 ? (
        cards.map((card) => (
          <ThreadCard
            card={card}
            key={card._id}
            onMove={onMove}
            onPriority={onPriority}
          />
        ))
      ) : (
        <li className="sr-only">No tasks</li>
      );
  } else {
    body = SKELETON_CARDS.map((item) => (
      <li key={item}>
        <Skeleton className="h-[68px] rounded-lg" />
      </li>
    ));
  }

  return (
    <section
      aria-busy={data === undefined && !isError}
      aria-labelledby={headingId}
      className={cn(
        COLUMN_FRAME,
        "min-h-0",
        "group relative flex w-[284px] shrink-0 flex-col transition-colors",
        isOver && DROP_OVER
      )}
      data-board-status={def.status}
      ref={setNodeRef}
    >
      <header className="flex items-center gap-[7px] pt-2.5 pr-2 pb-1.5 pl-3 text-sm font-semibold">
        <StatusIcon status={def.status} />
        <h2 id={headingId}>{def.label}</h2>
        {count === null ? null : (
          <span className="text-fg-3 font-medium tabular-nums">
            <span className="sr-only">, </span>
            {count}
            <span className="sr-only"> tasks</span>
          </span>
        )}
        {onAdd ? (
          <Button
            aria-label={`New task in ${def.label}`}
            className="ml-auto opacity-55 group-hover:opacity-100 focus-visible:opacity-100"
            onClick={add}
            size="icon-xs"
            variant="ghost"
          >
            <Icon icon={Add01Icon} />
          </Button>
        ) : null}
      </header>
      <ul className="flex min-h-[60px] flex-1 scrollbar-none flex-col gap-1.5 overflow-y-auto px-2 pt-1 pb-2">
        {body}
      </ul>
      {hasMore && limit < COLUMN_MAX ? (
        <div className="px-2 pb-2">
          <button
            className="text-fg-3 hover:bg-surface-3 hover:text-foreground h-7.5 w-full rounded-md px-2 text-left text-sm transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
            onClick={showMore}
            type="button"
          >
            Show more
          </button>
        </div>
      ) : null}
      {onAdd ? (
        <button
          className="text-fg-3 hover:bg-surface-3 hover:text-foreground mx-2 mb-2 flex h-7.5 items-center gap-1.5 rounded-md px-2 text-sm transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
          onClick={add}
          type="button"
        >
          <Icon className="size-3.5" icon={Add01Icon} />
          New task
        </button>
      ) : null}
      {hasMore && limit >= COLUMN_MAX ? (
        <p className="text-fg-3 px-3 pb-2.5 text-xs">
          Showing the first {COLUMN_MAX}. Narrow the filters to see others.
        </p>
      ) : null}
      {def.recentDays === undefined ? null : (
        <p className="text-fg-3 px-3 pb-2.5 text-xs">
          Last {def.recentDays} days
        </p>
      )}
    </section>
  );
};
