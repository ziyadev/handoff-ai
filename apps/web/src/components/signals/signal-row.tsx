import { cn } from "cn";
import { useCallback } from "react";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import {
  SeverityBadge,
  SourceIcon,
  Sparkline,
  TriageOutcome,
} from "#/components/signals/signal-parts.tsx";
import { orchestratorById } from "#/lib/mock-orchestrators.ts";
import type { MockSignal } from "#/lib/mock-signals.ts";
import { sourceLabel } from "#/lib/mock-signals.ts";

export const SIGNAL_GRID =
  "@3xl:grid @3xl:grid-cols-[minmax(0,1fr)_118px_96px_minmax(180px,230px)] @3xl:items-center @3xl:gap-4";

const numberFormat = new Intl.NumberFormat("en-US");

export const formatCount = (value: number) => numberFormat.format(value);

/** One signal: the title button stretches over the row, the thread link sits above it. */
export const SignalRow = ({
  signal,
  selected,
  onOpen,
}: {
  onOpen: (id: string) => void;
  selected: boolean;
  signal: MockSignal;
}) => {
  const open = useCallback(() => onOpen(signal.id), [onOpen, signal.id]);
  const pending = signal.decision.kind === "pending";
  const specialist = signal.decision.routedTo
    ? orchestratorById(signal.decision.routedTo)
    : undefined;
  return (
    <li
      className={cn(
        "hover:bg-surface-2 border-divider relative flex flex-col gap-2 border-b px-3.5 py-2.5 transition-colors last:border-b-0 max-sm:px-3",
        SIGNAL_GRID,
        selected && "bg-brand-soft hover:bg-brand-soft"
      )}
    >
      <div className="flex min-w-0 items-start gap-3">
        <SourceIcon source={signal.source} />
        <div className="min-w-0 flex-1">
          <button
            className="block w-full truncate text-left text-base font-[450] outline-none after:absolute after:inset-0 focus-visible:after:rounded-md focus-visible:after:shadow-[inset_0_0_0_2px_var(--ring)]"
            onClick={open}
            type="button"
          >
            {pending ? <span className="sr-only">Needs triage: </span> : null}
            {signal.title}
          </button>
          <p className="text-fg-3 mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <SeverityBadge severity={signal.severity} />
            <span className="sr-only">{sourceLabel[signal.source]}</span>
            <span className="font-mono text-[11px]">{signal.issueKey}</span>
            <span className="max-sm:hidden">{signal.environment}</span>
            {signal.grouped > 1 ? (
              <span>{signal.grouped} alerts grouped</span>
            ) : null}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 pl-[38px] text-xs @3xl:pl-0">
        <Sparkline values={signal.trend} />
        <span className="text-fg-2 tabular-nums">
          {formatCount(signal.events)}
          <span className="text-fg-3"> events</span>
        </span>
        <span className="text-fg-3 ml-auto tabular-nums @3xl:hidden">
          {signal.lastSeen}
        </span>
      </div>

      <div className="text-xs leading-tight @max-3xl:hidden">
        <p className="text-fg-2 tabular-nums">{signal.lastSeen}</p>
        <p className="text-fg-3 tabular-nums">first {signal.firstSeen}</p>
      </div>

      <div className="flex min-w-0 items-center gap-2 pl-[38px] @3xl:pl-0">
        <TriageOutcome className="min-w-0" decision={signal.decision} />
        {specialist ? (
          <span
            className="text-fg-3 inline-flex shrink-0 items-center gap-1 text-xs"
            title={`Handed off to ${specialist.name}`}
          >
            <OrchestratorAvatar orchestratorId={specialist.id} size={14} />
            <span className="@3xl:sr-only">{specialist.name}</span>
          </span>
        ) : null}
      </div>
    </li>
  );
};
