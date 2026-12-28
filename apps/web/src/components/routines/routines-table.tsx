import { Link } from "@tanstack/react-router";
import { useCallback } from "react";
import { RoutineActions } from "#/components/routines/routine-actions.tsx";
import {
  RoutineStatusBadge,
  RunStatusBadge,
} from "#/components/routines/routine-status-badge.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { formatDateTimeValue, useFormatDate } from "#/lib/format-date.ts";
import {
  isEventRoutine,
  routineWhen,
  watchState,
} from "#/lib/routine-status.ts";
import type { RoutineId, RoutineRow } from "#/lib/routines.ts";
import { formatIn } from "#/lib/routines.ts";
import { formatAgoAt, threadParam } from "#/lib/threads.ts";

// The /routines table (DESIGN.md 5.8 list + header row): one grid row per
// routine at container widths >= 48rem, a stacked card-like row below. The
// name is a link stretched over the row; the thread link, status tooltip and
// "…" menu sit above it.

const ROUTINE_GRID =
  "@3xl:grid @3xl:grid-cols-[minmax(0,1fr)_170px_130px_120px_76px_28px] @3xl:items-center @3xl:gap-3 @5xl:grid-cols-[minmax(0,1fr)_170px_110px_140px_130px_120px_76px_28px]";

/** Stacks above the row's stretched name link. */
const ABOVE_LINK = "relative z-[1]";

/** Event routines: "Watching" / "Listening" and how many it handled. */
const EventState = ({ routine }: { routine: RoutineRow }) => {
  const state = watchState(routine);
  const handled = routine.eventsHandled ?? 0;
  return (
    <span className="flex min-w-0 flex-col leading-tight">
      <span
        className={`truncate text-sm ${state.tone === "error" ? "text-red" : "text-fg-2"}`}
        title={state.message}
      >
        {state.label}
      </span>
      <span className="text-fg-3 text-xs tabular-nums">
        {handled === 0 ? "Nothing yet" : `${handled} handled`}
      </span>
    </span>
  );
};

const NextRun = ({ routine, now }: { now: number; routine: RoutineRow }) => {
  if (isEventRoutine(routine)) {
    return <EventState routine={routine} />;
  }
  if (routine.status !== "active" || routine.nextRunAt === undefined) {
    return <span className="text-fg-3 text-sm">—</span>;
  }
  return (
    <span className="flex min-w-0 flex-col leading-tight">
      <span className="text-fg-2 truncate text-sm tabular-nums">
        {formatDateTimeValue(routine.nextRunAt)}
      </span>
      <span className="text-fg-3 text-xs tabular-nums">
        {formatIn(routine.nextRunAt, now)}
      </span>
    </span>
  );
};

const LastRun = ({ routine, now }: { now: number; routine: RoutineRow }) => {
  const run = routine.lastRun;
  if (!run) {
    return <span className="text-fg-3 text-sm">Never</span>;
  }
  return (
    <span className="flex min-w-0 items-center gap-2">
      <RunStatusBadge status={run.status} />
      {run.thread ? (
        <Link
          className={`${ABOVE_LINK} text-fg-3 hover:text-foreground truncate font-mono text-[12px] underline-offset-3 hover:underline`}
          params={{ threadId: threadParam(run.thread.key) }}
          title={run.thread.title}
          to="/threads/$threadId"
        >
          {run.thread.key}
        </Link>
      ) : (
        <span className="text-fg-3 text-xs tabular-nums">
          {formatAgoAt(run.firedAt, now)}
        </span>
      )}
    </span>
  );
};

const RoutineRowItem = ({
  routine,
  now,
  onEdit,
}: {
  now: number;
  onEdit: (id: RoutineId) => void;
  routine: RoutineRow;
}) => {
  const edit = useCallback(() => onEdit(routine._id), [onEdit, routine._id]);
  const schedule = routineWhen(routine);
  return (
    <li
      className={`hover:bg-surface-2 border-divider relative flex flex-col gap-1.5 border-b px-3.5 py-2.5 transition-colors last:border-b-0 max-sm:px-3 @3xl:min-h-10 @3xl:py-1.5 ${ROUTINE_GRID}`}
    >
      <div className="flex min-w-0 items-center pr-[120px] @3xl:pr-0">
        <Link
          className="decoration-border-strong truncate text-base font-[450] underline-offset-3 outline-none after:absolute after:inset-0 hover:underline focus-visible:after:rounded-md focus-visible:after:shadow-[inset_0_0_0_2px_var(--ring)]"
          params={{ routineId: routine._id }}
          to="/routines/$routineId"
        >
          {routine.name}
        </Link>
      </div>

      <div className="text-fg-3 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs @3xl:contents">
        <span
          className="@3xl:text-fg-2 min-w-0 truncate @3xl:text-sm"
          title={schedule}
        >
          {schedule}
        </span>
        <span className="text-fg-2 truncate text-sm @max-5xl:hidden">
          {routine.ownerName}
        </span>
        <span
          className="truncate text-sm @max-5xl:hidden"
          title={routine.repoFullName}
        >
          {routine.repoFullName ? (
            <span className="text-fg-2">{routine.repoFullName}</span>
          ) : (
            <span className="text-fg-3">Handoff picks</span>
          )}
        </span>
        <LastRun now={now} routine={routine} />
        <NextRun now={now} routine={routine} />
      </div>

      <div className="absolute top-2 right-3 flex items-center gap-1.5 @3xl:contents">
        <span className={ABOVE_LINK}>
          <RoutineStatusBadge
            pauseReason={routine.pauseReason}
            status={routine.status}
          />
        </span>
        <span className={`${ABOVE_LINK} flex justify-end`}>
          <RoutineActions layout="menu" onEdit={edit} routine={routine} />
        </span>
      </div>
    </li>
  );
};

/** Every routine of the workspace, newest first. */
export const RoutinesTable = ({
  routines,
  now,
  onEdit,
}: {
  now: number;
  onEdit: (id: RoutineId) => void;
  routines: readonly RoutineRow[];
}) => {
  // Re-renders the dates when the date / time format preference changes.
  useFormatDate();
  return (
    <div className="@container overflow-hidden rounded-xl border">
      <div
        aria-hidden="true"
        className={`text-fg-3 flex min-h-8 items-center border-b px-3.5 text-xs font-medium @max-3xl:hidden ${ROUTINE_GRID}`}
      >
        <span>Name</span>
        <span>When</span>
        <span className="@max-5xl:hidden">Owner</span>
        <span className="@max-5xl:hidden">
          {IS_DESKTOP ? "Folder" : "Repository"}
        </span>
        <span>Last run</span>
        <span>Next run / state</span>
        <span>Status</span>
        <span />
      </div>
      <ul aria-label="Routines">
        {routines.map((routine) => (
          <RoutineRowItem
            key={routine._id}
            now={now}
            onEdit={onEdit}
            routine={routine}
          />
        ))}
      </ul>
    </div>
  );
};

const SKELETON_ROWS = ["a", "b", "c", "d"] as const;

/** Shimmer rows at the real row height (DESIGN.md 5.18). */
export const RoutinesTableSkeleton = () => (
  <ul
    aria-label="Loading routines"
    className="overflow-hidden rounded-xl border"
  >
    {SKELETON_ROWS.map((key) => (
      <li
        className="border-divider flex min-h-[58px] items-center gap-4 border-b px-3.5 last:border-b-0"
        key={key}
      >
        <Skeleton className="rounded-pill h-3.5 w-[min(240px,40%)]" />
        <Skeleton className="rounded-pill h-3 w-36 max-sm:hidden" />
        <Skeleton className="rounded-pill ml-auto h-3 w-20 max-sm:hidden" />
        <Skeleton className="rounded-pill h-5 w-16" />
      </li>
    ))}
  </ul>
);
