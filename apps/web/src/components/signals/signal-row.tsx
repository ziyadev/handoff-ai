import { cn } from "cn";
import { useCallback } from "react";
import { RetentionText } from "#/components/retention-text.tsx";
import {
  DecisionOutcome,
  SeverityBadge,
  SignalStatusLabel,
  SourceIcon,
} from "#/components/signals/signal-parts.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { deletionNote } from "#/lib/retention.ts";
import type { SignalId, SignalView } from "#/lib/signals.ts";
import { formatAgo, formatCount, sourceLabel } from "#/lib/signals.ts";

export const SIGNAL_GRID =
  "@3xl:grid @3xl:grid-cols-[minmax(0,1fr)_84px_96px_minmax(150px,200px)_112px] @3xl:items-center @3xl:gap-4";

/** One signal: the title button stretches over the row. */
export const SignalRow = ({
  signal,
  selected,
  routeTo,
  now,
  onOpen,
}: {
  now: number;
  onOpen: (id: SignalId) => void;
  /** Name of the specialist a `hand-off` decision routes to. */
  routeTo?: string;
  selected: boolean;
  signal: SignalView;
}) => {
  const open = useCallback(() => onOpen(signal._id), [onOpen, signal._id]);
  const closed = signal.status === "ignored" || signal.status === "resolved";
  return (
    <li
      className={cn(
        "hover:bg-surface-2 border-divider relative flex flex-col gap-2 border-b px-3.5 py-2.5 transition-colors last:border-b-0 max-sm:px-3",
        SIGNAL_GRID,
        selected && "bg-brand-soft hover:bg-brand-soft"
      )}
    >
      <div className="flex min-w-0 items-start gap-3">
        <SourceIcon kind={signal.source} />
        <div className="min-w-0 flex-1">
          <button
            className={cn(
              "block w-full truncate text-left text-base font-[450] outline-none after:absolute after:inset-0 focus-visible:after:rounded-md focus-visible:after:shadow-[inset_0_0_0_2px_var(--ring)]",
              closed && "text-fg-2"
            )}
            onClick={open}
            type="button"
          >
            {signal.title}
          </button>
          <p className="text-fg-3 mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <SeverityBadge severity={signal.severity} />
            <span className="max-w-[180px] truncate">
              {signal.sourceName || sourceLabel(signal.source)}
            </span>
            <span className="font-mono text-[11px]">{signal.kind}</span>
            {signal.environment ? (
              <span className="max-sm:hidden">{signal.environment}</span>
            ) : null}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 pl-[38px] text-xs @3xl:pl-0">
        <span className="text-fg-2 tabular-nums">
          {formatCount(signal.occurrenceCount)}
          <span className="text-fg-3">
            {signal.occurrenceCount === 1 ? " event" : " events"}
          </span>
        </span>
        <span className="text-fg-3 ml-auto tabular-nums @3xl:hidden">
          {formatAgo(signal.lastSeenAt, now)}
        </span>
      </div>

      <div className="text-xs leading-tight @max-3xl:hidden">
        <p className="text-fg-2 tabular-nums">
          {formatAgo(signal.lastSeenAt, now)}
        </p>
        <p className="text-fg-3 tabular-nums">
          first {formatAgo(signal.firstSeenAt, now)}
        </p>
      </div>

      <div className="flex min-w-0 items-center gap-3 pl-[38px] @3xl:contents">
        <DecisionOutcome
          className="min-w-0"
          decision={signal.decision}
          routeTo={routeTo}
        />
        <div className="ml-auto flex flex-col items-end @3xl:ml-0 @3xl:items-start">
          <SignalStatusLabel status={signal.status} />
          {closed && signal.deletesAt !== undefined ? (
            <RetentionText
              className="text-xs"
              note={deletionNote(signal.deletesAt, now)}
            />
          ) : null}
        </div>
      </div>
    </li>
  );
};

const SKELETON_ROWS = ["a", "b", "c", "d", "e"] as const;

export const SignalRowsSkeleton = () => (
  <ul
    aria-label="Loading signals"
    className="overflow-hidden rounded-xl border"
  >
    {SKELETON_ROWS.map((key) => (
      <li
        className="border-divider flex min-h-(--row-h-2) items-center gap-3 border-b px-3.5 last:border-b-0"
        key={key}
      >
        <Skeleton className="size-[26px] rounded-md" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <Skeleton className="rounded-pill h-3.5 w-[min(360px,70%)]" />
          <Skeleton className="rounded-pill h-3 w-40" />
        </div>
        <Skeleton className="rounded-pill h-3 w-16 max-sm:hidden" />
        <Skeleton className="rounded-pill h-3 w-24 max-sm:hidden" />
      </li>
    ))}
  </ul>
);
