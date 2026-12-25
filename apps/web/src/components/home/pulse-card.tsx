import {
  AlertCircleIcon,
  Analytics01Icon,
  CheckmarkCircle02Icon,
  DollarCircleIcon,
  GitMergeIcon,
  Timer02Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import { Card, CardHeader, CardTitle } from "#/components/ui/card.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Progress } from "#/components/ui/progress.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { RELOAD_TO_RETRY } from "#/lib/desktop.ts";
import type { Pulse } from "#/lib/home.ts";
import { usePulse } from "#/lib/home.ts";

const PERCENT = 100;
const BUDGET_WARN = 0.8;
const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const STAT_SLOTS = ["resolved", "prs", "fix", "spend"] as const;

interface PulseStat {
  delta: string;
  icon: AppIcon;
  label: string;
  value: string;
}

const usd = (value: number) => `$${value.toFixed(2)}`;

const countText = (value: number, capped: boolean) =>
  capped ? `${value}+` : `${value}`;

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

/** 42m, 3h 10m, 2d 4h. */
const duration = (ms: number) => {
  const minutes = Math.max(1, Math.round(ms / MINUTE_MS));
  if (minutes < MINUTES_PER_HOUR) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours < HOURS_PER_DAY) {
    const rest = minutes % MINUTES_PER_HOUR;
    return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`;
  }
  const days = Math.floor(hours / HOURS_PER_DAY);
  const rest = hours % HOURS_PER_DAY;
  return rest > 0 ? `${days}d ${rest}h` : `${days}d`;
};

const buildStats = (pulse: Pulse): PulseStat[] => {
  const { capped } = pulse;
  return [
    {
      icon: CheckmarkCircle02Icon,
      label: "Threads resolved",
      value: countText(pulse.resolved, capped),
      delta: `of ${plural(pulse.active, "active thread")}`,
    },
    {
      icon: GitMergeIcon,
      label: "PRs merged",
      value: countText(pulse.prsMerged, capped),
      delta: `of ${countText(pulse.prsOpened, capped)} opened`,
    },
    {
      icon: Timer02Icon,
      label: "Avg time to fix",
      value:
        pulse.avgTimeToFixMs === null ? "–" : duration(pulse.avgTimeToFixMs),
      delta:
        pulse.resolved > 0
          ? `Across ${plural(pulse.resolved, "thread")}`
          : "Nothing resolved yet",
    },
    {
      icon: DollarCircleIcon,
      label: "Spend",
      value: usd(pulse.spendUsd),
      delta: `On ${plural(pulse.active, "active thread")}`,
    },
  ];
};

const BudgetMeter = ({ used, limit }: { limit: number; used: number }) => {
  const ratio = limit > 0 ? used / limit : 0;
  const percent = Math.min(PERCENT, Math.round(ratio * PERCENT));
  return (
    <div className="border-divider flex flex-col gap-2 border-t px-3.5 py-3">
      <div className="flex items-baseline gap-2 text-sm">
        <span className="text-fg-2">This month</span>
        <span className="ml-auto tabular-nums">
          {usd(used)} <span className="text-fg-3">of {usd(limit)}</span>
        </span>
      </div>
      <Progress
        aria-label="Monthly budget used"
        className={cn(
          "animate-grow-x origin-left",
          ratio >= BUDGET_WARN && "[&>*]:bg-amber"
        )}
        value={percent}
      />
      <span className="text-fg-3 text-xs tabular-nums">
        {percent}% of the orchestrators' monthly caps
      </span>
    </div>
  );
};

/* 1px gaps over a border-coloured track draw the cell dividers in every
   layout: 2×2 in the side column, 4 across when the page is one column
   (900–1099px), 2×2 again on phones. */
const StatGrid = ({ children }: { children: ReactNode }) => (
  <div className="nav:grid-cols-4 wide:grid-cols-2 bg-border grid grid-cols-2 gap-px border-t">
    {children}
  </div>
);

const StatCell = ({ stat }: { stat: PulseStat }) => (
  <div className="bg-card flex min-w-0 flex-col gap-1 px-3.5 py-3">
    <span className="text-fg-2 flex items-center gap-1.5 truncate text-sm">
      <Icon className="text-fg-4 size-3.5 shrink-0" icon={stat.icon} />
      {stat.label}
    </span>
    <span className="text-[24px] leading-[1.1] font-semibold tracking-[-0.02em] tabular-nums">
      {stat.value}
    </span>
    <span className="text-fg-3 truncate text-xs">{stat.delta}</span>
  </div>
);

/** Same cell heights as StatCell: 20px label, 24px value, 16px hint. */
const SkeletonCell = () => (
  <div className="bg-card flex min-w-0 flex-col gap-1 px-3.5 py-3">
    <div className="flex h-5 items-center">
      <Skeleton className="rounded-pill h-3 w-24" />
    </div>
    <div className="flex h-6 items-center">
      <Skeleton className="rounded-pill h-5 w-12" />
    </div>
    <div className="flex h-4 items-center">
      <Skeleton className="rounded-pill h-2.5 w-20" />
    </div>
  </div>
);

/** DESIGN.md 5.18 compact empty/error state, sized for a card. */
const CardMessage = ({
  icon,
  title,
  description,
  tone = "default",
}: {
  description: string;
  icon: AppIcon;
  title: string;
  tone?: "default" | "error";
}) => (
  <div
    className="flex flex-col items-center gap-1.5 border-t px-4 py-7 text-center"
    role={tone === "error" ? "alert" : undefined}
  >
    <Icon
      className={cn("size-[24px]", tone === "error" ? "text-red" : "text-fg-4")}
      icon={icon}
    />
    <h3 className="text-md font-semibold tracking-[-0.01em]">{title}</h3>
    <p className="text-fg-2 max-w-[340px] text-sm">{description}</p>
  </div>
);

const PulseBody = () => {
  const { data, isError } = usePulse();
  if (isError) {
    return (
      <CardMessage
        description={`The weekly numbers didn't load. ${RELOAD_TO_RETRY}`}
        icon={AlertCircleIcon}
        title="Couldn't load this week"
        tone="error"
      />
    );
  }
  if (data === undefined) {
    return (
      <StatGrid>
        {STAT_SLOTS.map((slot) => (
          <SkeletonCell key={slot} />
        ))}
      </StatGrid>
    );
  }
  if (data.active === 0) {
    return (
      <CardMessage
        description="Resolved threads, merged PRs and spend show up here once threads run."
        icon={Analytics01Icon}
        title="Quiet week so far"
      />
    );
  }
  return (
    <>
      <StatGrid>
        {buildStats(data).map((stat) => (
          <StatCell key={stat.label} stat={stat} />
        ))}
      </StatGrid>
      {data.budgetUsd === null || data.monthSpendUsd === null ? null : (
        <BudgetMeter limit={data.budgetUsd} used={data.monthSpendUsd} />
      )}
    </>
  );
};

// DESIGN.md 12 pulse, reframed for threads: resolved, PRs, time to fix and
// spend, computed from the workspace's threads (api.home.pulse).
export const PulseCard = () => (
  <Card className="overflow-hidden">
    <CardHeader>
      <CardTitle>
        This week <span className="text-fg-3 font-normal">· Last 7 days</span>
      </CardTitle>
    </CardHeader>
    <PulseBody />
  </Card>
);
