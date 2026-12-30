import { Link } from "@tanstack/react-router";
import { useCallback } from "react";
import { RunStatusBadge } from "#/components/routines/routine-status-badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import {
  formatDateTimeValue,
  formatTimeValue,
  useFormatDate,
} from "#/lib/format-date.ts";
import type { RoutineId, RoutineRunRow } from "#/lib/routines.ts";
import {
  RUN_PAGE_SIZE,
  ranLate,
  runReasonText,
  runTriggerLabel,
  useRoutineRuns,
} from "#/lib/routines.ts";
import { formatAgoAt, threadParam } from "#/lib/threads.ts";

// A routine's runs, newest first (api.routines.runs, paginated). A run that
// opened a thread links to it; a skipped run names the thread that blocked it.

const THREAD_LINK =
  "text-foreground decoration-border-strong underline-offset-3 hover:underline";

const ThreadKeyLink = ({ threadKey }: { threadKey: string }) => (
  <Link
    className={`${THREAD_LINK} font-mono text-[12px]`}
    params={{ threadId: threadParam(threadKey) }}
    to="/threads/$threadId"
  >
    {threadKey}
  </Link>
);

/** The run's headline: its thread, or why it didn't open one. */
const RunSummary = ({ run }: { run: RoutineRunRow }) => {
  if (run.reason === "previous_run_open" && run.thread) {
    return (
      <span className="text-fg-2">
        Skipped — <ThreadKeyLink threadKey={run.thread.key} /> was still open
      </span>
    );
  }
  const reason = runReasonText(run);
  if (reason) {
    return <span className="text-fg-2 break-words">{reason}</span>;
  }
  if (!run.thread) {
    return <span className="text-fg-3">Thread deleted</span>;
  }
  return (
    <Link
      className={`${THREAD_LINK} flex min-w-0 items-baseline gap-2`}
      params={{ threadId: threadParam(run.thread.key) }}
      to="/threads/$threadId"
    >
      <span className="text-fg-3 shrink-0 font-mono text-[12px]">
        {run.thread.key}
      </span>
      <span className="truncate">{run.thread.title}</span>
    </Link>
  );
};

/**
 * " · late, due 07:00 (Handoff wasn't running)" for a run that started late;
 * " · was due Dec 31, 07:00" for a slot skipped as missed.
 */
const lateText = (run: RoutineRunRow): string => {
  const missed = run.reason === "missed";
  if (!(ranLate(run) || missed) || run.scheduledFor === undefined) {
    return "";
  }
  const sameDay =
    new Date(run.scheduledFor).toDateString() ===
    new Date(run.firedAt).toDateString();
  const due = sameDay
    ? formatTimeValue(run.scheduledFor)
    : formatDateTimeValue(run.scheduledFor);
  return missed
    ? ` · was due ${due}`
    : ` · late, due ${due} (Handoff wasn't running)`;
};

const RunItem = ({ run, now }: { now: number; run: RoutineRunRow }) => (
  <li className="border-divider flex items-start gap-3 border-t px-3.5 py-2.5 first:border-t-0">
    <span className="w-[86px] shrink-0 pt-px">
      <RunStatusBadge status={run.status} />
    </span>
    <div className="min-w-0 flex-1 text-sm">
      <RunSummary run={run} />
      <p className="text-fg-3 mt-0.5 text-xs tabular-nums">
        {runTriggerLabel[run.trigger]}
        {run.event ? ` · ${run.event.summary}` : ""} ·{" "}
        {formatDateTimeValue(run.firedAt)}
        {lateText(run)}
      </p>
    </div>
    <span className="text-fg-3 shrink-0 pt-px text-xs tabular-nums">
      {formatAgoAt(run.firedAt, now)}
    </span>
  </li>
);

const SKELETON_ROWS = ["a", "b", "c"] as const;

const RunsSkeleton = () => (
  <ul aria-label="Loading runs">
    {SKELETON_ROWS.map((key) => (
      <li
        className="border-divider flex min-h-(--row-h-2) items-center gap-3 border-t px-3.5 first:border-t-0"
        key={key}
      >
        <Skeleton className="rounded-pill h-5 w-[72px]" />
        <div className="flex flex-1 flex-col gap-1.5">
          <Skeleton className="rounded-pill h-3 w-[min(280px,70%)]" />
          <Skeleton className="rounded-pill h-2.5 w-32" />
        </div>
        <Skeleton className="rounded-pill h-2.5 w-8" />
      </li>
    ))}
  </ul>
);

export const RunHistory = ({
  routineId,
  now,
}: {
  now: number;
  routineId: RoutineId;
}) => {
  useFormatDate();
  const { results, status, loadMore } = useRoutineRuns(routineId);
  const more = useCallback(() => loadMore(RUN_PAGE_SIZE), [loadMore]);

  const body = () => {
    if (status === "LoadingFirstPage") {
      return <RunsSkeleton />;
    }
    if (results.length === 0) {
      return (
        <p className="text-fg-3 px-4 py-7 text-center text-sm">
          No runs yet. Each one shows up here with the task it started.
        </p>
      );
    }
    return (
      <ul aria-label="Runs">
        {results.map((run) => (
          <RunItem key={run._id} now={now} run={run} />
        ))}
      </ul>
    );
  };

  return (
    <section aria-labelledby="routine-runs" className="flex flex-col gap-2.5">
      <h2
        className="text-md font-semibold tracking-[-0.01em]"
        id="routine-runs"
      >
        Run history
      </h2>
      <div className="bg-card overflow-hidden rounded-xl border">{body()}</div>
      {status === "CanLoadMore" || status === "LoadingMore" ? (
        <div className="flex justify-center">
          <Button
            disabled={status === "LoadingMore"}
            onClick={more}
            size="sm"
            variant="secondary"
          >
            {status === "LoadingMore" ? "Loading…" : "Load more"}
          </Button>
        </div>
      ) : null}
    </section>
  );
};
