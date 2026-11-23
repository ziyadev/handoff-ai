import {
  AlertCircleIcon,
  Analytics01Icon,
  CheckmarkCircle02Icon,
  DollarCircleIcon,
  PlayIcon,
  Timer02Icon,
} from "@hugeicons/core-free-icons";
import type { ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import type {
  DailyStat,
  TeammateStats,
  WindowStats,
} from "#/components/teammates/teammate-data.ts";
import {
  formatDuration,
  formatRate,
  plural,
} from "#/components/teammates/teammate-data.ts";
import { formatUsd } from "#/components/thread/thread-parts.tsx";
import { Card, CardHeader, CardTitle } from "#/components/ui/card.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";

// Stats side panel of a teammate page: a 7 / 30-day segmented switch
// (DESIGN.md 5.3), a 2×2 KPI grid (5.6 stats strip, Home pulse layout), an
// optional month-spend row and a 30-day daily runs bar strip in inline SVG.

type Range = "7" | "30";

const RANGES: { label: string; value: Range }[] = [
  { label: "7 days", value: "7" },
  { label: "30 days", value: "30" },
];

const isRange = (value: string): value is Range =>
  value === "7" || value === "30";

interface Kpi {
  hint: string;
  icon: AppIcon;
  label: string;
  value: string;
}

const runsHint = (stats: WindowStats) => {
  if (stats.open > 0) {
    return `${stats.open} still open`;
  }
  return `${stats.failed} failed · ${stats.stopped} stopped`;
};

/** What the Cost cell measures: one teammate kind's own spend. */
export interface CostCopy {
  /** Shown before the per-run figure ("Own model calls"). */
  hint: string;
  label: string;
}

const DEFAULT_COST: CostCopy = { label: "Session cost", hint: "Sessions" };

const kpisOf = (stats: WindowStats, approx: boolean, cost: CostCopy): Kpi[] => {
  const prefix = approx ? "~" : "";
  const finished = stats.succeeded + stats.failed;
  return [
    {
      icon: PlayIcon,
      label: "Runs",
      value: `${prefix}${stats.runs}`,
      hint: runsHint(stats),
    },
    {
      icon: CheckmarkCircle02Icon,
      label: "Success rate",
      value: formatRate(stats.successRate),
      hint:
        finished > 0
          ? `${stats.succeeded} of ${finished} finished`
          : "Nothing finished",
    },
    {
      icon: Timer02Icon,
      label: "Avg duration",
      value:
        stats.avgDurationMs === null
          ? "–"
          : formatDuration(stats.avgDurationMs),
      hint: "Start to finish",
    },
    {
      icon: DollarCircleIcon,
      label: cost.label,
      value: `${prefix}${formatUsd(stats.costUsd)}`,
      hint:
        stats.runs > 0
          ? `${cost.hint} · ${formatUsd(stats.costUsd / stats.runs)} per run`
          : cost.hint,
    },
  ];
};

const KpiCell = ({ kpi }: { kpi: Kpi }) => {
  const glyph = kpi.icon;
  return (
    <div className="bg-card flex min-w-0 flex-col gap-1 px-3.5 py-3">
      <dt className="text-fg-2 flex items-center gap-1.5 truncate text-sm">
        <Icon
          aria-hidden="true"
          className="text-fg-4 size-3.5 shrink-0"
          icon={glyph}
        />
        {kpi.label}
      </dt>
      <dd className="text-[22px] leading-tight font-semibold tracking-[-0.01em] tabular-nums">
        {kpi.value}
      </dd>
      <dd className="text-fg-3 truncate text-xs">{kpi.hint}</dd>
    </div>
  );
};

const CHART_W = 300;
const CHART_H = 56;
const BAR_GAP = 2;
const MIN_BAR = 2;

const dayLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

/** 30 bars of runs per day (oldest left), each with a cost tooltip. */
const DailyBars = ({ daily }: { daily: readonly DailyStat[] }) => {
  const max = Math.max(1, ...daily.map((row) => row.runs));
  const barW = (CHART_W - BAR_GAP * (daily.length - 1)) / daily.length;
  const total = daily.reduce((sum, row) => sum + row.runs, 0);
  const cost = daily.reduce((sum, row) => sum + row.costUsd, 0);
  const busiest = daily.reduce<DailyStat | undefined>(
    (best, row) => (row.runs > (best?.runs ?? 0) ? row : best),
    undefined
  );
  const busiestText = busiest
    ? `, busiest ${dayLabel(busiest.day)} with ${plural(busiest.runs, "run")}`
    : "";
  const summary = `Runs per day over the last 30 days: ${plural(total, "run")}, ${formatUsd(cost)}${busiestText}.`;
  return (
    <div className="border-divider flex flex-col gap-2 border-t px-3.5 py-3">
      <div className="text-fg-2 flex items-baseline gap-2 text-sm">
        Daily runs
        <span className="text-fg-3 ml-auto text-xs">Last 30 days</span>
      </div>
      <svg
        aria-label={summary}
        className="h-14 w-full"
        preserveAspectRatio="none"
        role="img"
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
      >
        {daily.map((row, index) => {
          const height =
            row.runs > 0 ? Math.max(MIN_BAR, (row.runs / max) * CHART_H) : 1;
          return (
            <rect
              className={row.runs > 0 ? "fill-primary" : "fill-border"}
              height={height}
              key={row.day}
              rx={1}
              width={barW}
              x={index * (barW + BAR_GAP)}
              y={CHART_H - height}
            >
              <title>
                {`${dayLabel(row.day)}: ${plural(row.runs, "run")} · ${formatUsd(row.costUsd)}`}
              </title>
            </rect>
          );
        })}
      </svg>
      <div className="text-fg-3 flex justify-between text-xs tabular-nums">
        <span>{daily[0] ? dayLabel(daily[0].day) : null}</span>
        <span>Today</span>
      </div>
    </div>
  );
};

const StatsSkeleton = () => (
  <div aria-busy="true" className="border-divider border-t">
    <span className="sr-only">Loading stats</span>
    <div className="bg-border grid grid-cols-2 gap-px">
      {["a", "b", "c", "d"].map((key) => (
        <div className="bg-card flex flex-col gap-2 px-3.5 py-3" key={key}>
          <Skeleton className="rounded-pill h-3 w-16" />
          <Skeleton className="rounded-pill h-5 w-12" />
        </div>
      ))}
    </div>
    <div className="border-divider border-t px-3.5 py-3">
      <Skeleton className="h-14 w-full rounded-md" />
    </div>
  </div>
);

const StatsMessage = ({ isError }: { isError: boolean }) => (
  <div className="border-divider flex flex-col items-center gap-1.5 border-t px-4 py-7 text-center">
    {isError ? (
      <Icon
        aria-hidden="true"
        className="text-red size-[22px]"
        icon={AlertCircleIcon}
      />
    ) : (
      <Icon
        aria-hidden="true"
        className="text-fg-4 size-[22px]"
        icon={Analytics01Icon}
      />
    )}
    <p className="text-md font-semibold tracking-[-0.01em]">
      {isError ? "Couldn't load stats" : "No stats"}
    </p>
    <p className="text-fg-2 max-w-[340px] text-sm">
      {isError
        ? "Check your connection; it retries on its own."
        : "Stats show up once this teammate has run."}
    </p>
  </div>
);

interface StatsPanelProps {
  /** Label and hint of the Cost cell (defaults to a role's session cost). */
  cost?: CostCopy;
  isError: boolean;
  /** Orchestrators: this month's budget spend. */
  monthSpendUsd?: number;
  stats: TeammateStats | null | undefined;
}

/** 7 / 30-day runs, success rate, duration and cost, plus a daily strip. */
export const StatsPanel = ({
  cost = DEFAULT_COST,
  stats,
  isError,
  monthSpendUsd,
}: StatsPanelProps) => {
  const headingId = useId();
  const [range, setRange] = useState<Range>("7");
  const onRange = useCallback((value: string) => {
    if (isRange(value)) {
      setRange(value);
    }
  }, []);
  let body: ReactNode;
  if (stats === undefined && !isError) {
    body = <StatsSkeleton />;
  } else if (stats) {
    const current = range === "7" ? stats.last7 : stats.last30;
    body = (
      <>
        <dl className="border-divider bg-border grid grid-cols-2 gap-px border-t">
          {kpisOf(current, stats.truncated, cost).map((kpi) => (
            <KpiCell key={kpi.label} kpi={kpi} />
          ))}
        </dl>
        {monthSpendUsd === undefined ? null : (
          <div className="border-divider flex flex-col gap-0.5 border-t px-3.5 py-2.5">
            <div className="flex items-baseline gap-2 text-sm">
              <span className="text-fg-2">Budget used this month</span>
              <span className="ml-auto tabular-nums">
                {formatUsd(monthSpendUsd)}
              </span>
            </div>
            <p className="text-fg-3 text-xs">
              What counts toward its monthly cap, since the 1st (UTC).
            </p>
          </div>
        )}
        <DailyBars daily={stats.daily} />
        {stats.truncated ? (
          <p className="border-divider text-fg-3 border-t px-3.5 py-2 text-xs">
            Approx.: very busy teammate, numbers cover its newest 500 runs.
          </p>
        ) : null}
      </>
    );
  } else {
    body = <StatsMessage isError={isError} />;
  }
  return (
    <section aria-labelledby={headingId}>
      <Card className="overflow-hidden">
        <CardHeader>
          <CardTitle>
            <h2 className="text-base font-semibold" id={headingId}>
              Stats
            </h2>
          </CardTitle>
          <ToggleGroup
            aria-label="Stats window"
            className="ml-auto"
            onValueChange={onRange}
            type="single"
            value={range}
          >
            {RANGES.map((option) => (
              <ToggleGroupItem key={option.value} value={option.value}>
                {option.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </CardHeader>
        {body}
      </Card>
    </section>
  );
};
