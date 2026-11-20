import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import {
  CircleCheckIcon,
  CoinsIcon,
  GitMergeIcon,
  TimerIcon,
} from "lucide-react";
import { Badge } from "#/components/ui/badge.tsx";
import { Card, CardHeader, CardTitle } from "#/components/ui/card.tsx";
import { Progress } from "#/components/ui/progress.tsx";
import type { WeekPulse, WeekStat } from "#/lib/mock-home.ts";

const PERCENT = 100;
const BUDGET_WARN = 0.8;

const statIcons: LucideIcon[] = [
  CircleCheckIcon,
  GitMergeIcon,
  TimerIcon,
  CoinsIcon,
];

const deltaTone: Record<WeekStat["tone"], string> = {
  good: "text-green",
  bad: "text-red",
  neutral: "text-fg-3",
};

const usd = (value: number) => `$${value.toFixed(2)}`;

const BudgetMeter = ({ budget }: { budget: WeekPulse["budget"] }) => {
  const ratio = budget.used / budget.limit;
  const percent = Math.round(ratio * PERCENT);
  return (
    <div className="border-divider flex flex-col gap-2 border-t px-3.5 py-3">
      <div className="flex items-baseline gap-2 text-sm">
        <span className="text-fg-2">Weekly budget</span>
        <span className="ml-auto tabular-nums">
          {usd(budget.used)}{" "}
          <span className="text-fg-3">of {usd(budget.limit)}</span>
        </span>
      </div>
      <Progress
        aria-label="Weekly budget used"
        className={cn(
          "animate-grow-x origin-left",
          ratio >= BUDGET_WARN && "[&>*]:bg-amber"
        )}
        value={percent}
      />
      <span className="text-fg-3 text-xs tabular-nums">
        {percent}% used · resets Monday
      </span>
    </div>
  );
};

// DESIGN.md 12 pulse, reframed for threads: resolved, PRs, time to fix and
// spend vs budget. The "Sample data" badge stays until numbers are real.
export const PulseCard = ({ pulse }: { pulse: WeekPulse }) => (
  <Card className="overflow-hidden">
    <CardHeader>
      <CardTitle>
        This week <span className="text-fg-3 font-normal">· Last 7 days</span>
      </CardTitle>
      {pulse.sample ? <Badge className="ml-auto">Sample data</Badge> : null}
    </CardHeader>
    {/* 1px gaps over a border-coloured track draw the cell dividers in
        every layout: 2×2 in the side column, 4 across when the page is one
        column (900–1099px), 2×2 again on phones. */}
    <div className="nav:grid-cols-4 wide:grid-cols-2 bg-border grid grid-cols-2 gap-px border-t">
      {pulse.stats.map((stat, index) => {
        const Icon = statIcons[index] ?? CircleCheckIcon;
        return (
          <div
            className="bg-card flex min-w-0 flex-col gap-1 px-3.5 py-3"
            key={stat.label}
          >
            <span className="text-fg-2 flex items-center gap-1.5 truncate text-sm">
              <Icon
                aria-hidden="true"
                className="text-fg-4 size-3.5 shrink-0"
              />
              {stat.label}
            </span>
            <span className="text-[22px] leading-[1.1] font-semibold tracking-[-0.02em] tabular-nums">
              {stat.value}
            </span>
            <span className={cn("truncate text-xs", deltaTone[stat.tone])}>
              {stat.delta}
            </span>
          </div>
        );
      })}
    </div>
    <BudgetMeter budget={pulse.budget} />
  </Card>
);
