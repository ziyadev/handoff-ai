import { CellularNetworkIcon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import {
  CardCount,
  CardError,
  CompactEmpty,
  MoreRow,
  RowsSkeleton,
} from "#/components/home/card-parts.tsx";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Card,
  CardAction,
  CardHeader,
  CardTitle,
} from "#/components/ui/card.tsx";
import type { HomeSignal, SignalOutcome } from "#/lib/home-cards.ts";

const MAX_ROWS = 5;

const outcomeMeta: Record<SignalOutcome, { dot: string; label: string }> = {
  opened: { dot: "bg-st-progress", label: "Opened" },
  grouped: { dot: "bg-st-review", label: "Grouped" },
  ignored: { dot: "bg-st-backlog", label: "Ignored" },
  pending: { dot: "bg-st-todo", label: "Waiting" },
};

const outcomes: SignalOutcome[] = ["opened", "grouped", "pending", "ignored"];

const SignalBody = ({ signal }: { signal: HomeSignal }) => (
  <>
    <span className="mt-0.5 shrink-0">
      <IntegrationIcon name={signal.source} size={16} />
    </span>
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span
        className={cn(
          "truncate text-base font-[450]",
          signal.outcome === "ignored" && "text-fg-3"
        )}
      >
        {signal.title}
      </span>
      <span className="text-fg-3 flex min-w-0 items-center gap-1.5 text-xs">
        <span
          aria-hidden="true"
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            outcomeMeta[signal.outcome].dot
          )}
        />
        <span className="truncate">
          {signal.sourceLabel} · {signal.action}
        </span>
      </span>
    </span>
    <span className="text-fg-3 shrink-0 text-xs tabular-nums">
      {signal.time}
    </span>
  </>
);

const rowClass =
  "border-divider flex min-h-[58px] items-start gap-2.5 border-t px-3.5 py-2";

/** Signals tied to a thread open it; ignored ones are plain rows. */
const SignalRow = ({ signal }: { signal: HomeSignal }) => {
  const { threadId } = signal;
  if (!threadId) {
    return (
      <li className={rowClass}>
        <SignalBody signal={signal} />
      </li>
    );
  }
  return (
    <li>
      <ThreadLink
        className={cn(
          rowClass,
          "hover:bg-surface-2 focus-visible:bg-surface-2 transition-colors outline-none"
        )}
        threadId={threadId}
      >
        <SignalBody signal={signal} />
      </ThreadLink>
    </li>
  );
};

const OutcomeTally = ({ signals }: { signals: HomeSignal[] }) => (
  <ul className="text-fg-2 flex flex-wrap gap-x-3.5 gap-y-1 px-3.5 pb-2.5 text-xs">
    {outcomes.map((outcome) => (
      <li className="flex items-center gap-1.5" key={outcome}>
        <span
          aria-hidden="true"
          className={cn("size-1.5 rounded-full", outcomeMeta[outcome].dot)}
        />
        {outcomeMeta[outcome].label}
        <span className="text-fg-3 tabular-nums">
          {signals.filter((signal) => signal.outcome === outcome).length}
        </span>
      </li>
    ))}
  </ul>
);

interface SignalsCardProps {
  isError: boolean;
  isPending: boolean;
  signals: HomeSignal[];
}

const SignalsBody = ({
  isError,
  isPending,
  signals,
  visible,
}: SignalsCardProps & { visible: HomeSignal[] }) => {
  if (isPending) {
    return <RowsSkeleton />;
  }
  if (isError) {
    return <CardError what="signals" />;
  }
  if (visible.length === 0) {
    return (
      <CompactEmpty
        description="Connect Sentry, PostHog or ClickHouse and alerts open threads on their own."
        icon={CellularNetworkIcon}
        title="No signals today"
      />
    );
  }
  return (
    <>
      <OutcomeTally signals={signals} />
      <ul className="flex flex-col">
        {visible.map((signal) => (
          <SignalRow key={signal.id} signal={signal} />
        ))}
      </ul>
    </>
  );
};

// Alerts from connected sources and what happened to each.
export const SignalsCard = ({
  signals,
  isPending,
  isError,
}: SignalsCardProps) => {
  const visible = signals.slice(0, MAX_ROWS);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Signals today{" "}
          {isPending ? null : <CardCount value={signals.length} />}
        </CardTitle>
        <CardAction>
          <Button asChild size="sm" variant="ghost">
            <Link to="/signals">View all</Link>
          </Button>
        </CardAction>
      </CardHeader>
      <SignalsBody
        isError={isError}
        isPending={isPending}
        signals={signals}
        visible={visible}
      />
      <MoreRow count={signals.length - visible.length} to="/signals" />
    </Card>
  );
};
