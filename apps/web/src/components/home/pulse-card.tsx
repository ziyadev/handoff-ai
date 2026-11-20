import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import { CoinsIcon, GitMergeIcon, SendIcon, TimerIcon } from "lucide-react";
import { Badge } from "#/components/ui/badge.tsx";
import { Card, CardHeader, CardTitle } from "#/components/ui/card.tsx";
import type { HomePulse, PulseOutcome, PulseStat } from "#/lib/mock-data.ts";

const MAX_HARNESSES = 5;

const statIcons: LucideIcon[] = [SendIcon, GitMergeIcon, TimerIcon, CoinsIcon];

const deltaTone: Record<PulseStat["tone"], string> = {
  good: "text-green",
  bad: "text-red",
  neutral: "text-fg-3",
};

const segments: {
  key: keyof Omit<PulseOutcome, "harness">;
  label: string;
  className: string;
}[] = [
  { key: "merged", label: "Merged", className: "bg-st-done" },
  { key: "review", label: "In review", className: "bg-st-review" },
  { key: "failed", label: "Failed", className: "bg-red" },
  { key: "cancelled", label: "Cancelled", className: "bg-surface-3" },
];

const outcomeTotal = (outcome: PulseOutcome) =>
  outcome.merged + outcome.review + outcome.failed + outcome.cancelled;

const OutcomeBar = ({ outcome }: { outcome: PulseOutcome }) => (
  <span className="animate-grow-x bg-surface-3 flex h-1.5 origin-left gap-0.5 overflow-hidden rounded-full">
    {segments.map((segment) =>
      outcome[segment.key] > 0 ? (
        <span
          className={segment.className}
          key={segment.key}
          style={{ flex: outcome[segment.key] }}
        />
      ) : null
    )}
  </span>
);

// DESIGN.md 12: last 7 days, a KPI strip and outcomes by harness. The
// "Sample data" badge stays until the numbers come from real threads.
export const PulseCard = ({ pulse }: { pulse: HomePulse }) => {
  const outcomes = pulse.outcomes
    .filter((outcome) => outcomeTotal(outcome) > 0)
    .sort((a, b) => outcomeTotal(b) - outcomeTotal(a))
    .slice(0, MAX_HARNESSES);

  return (
    <Card className="overflow-hidden">
      <CardHeader>
        <CardTitle>
          Pulse <span className="text-fg-3 font-normal">· Last 7 days</span>
        </CardTitle>
        {pulse.sample ? <Badge className="ml-auto">Sample data</Badge> : null}
      </CardHeader>
      {/* 1px gaps over a border-coloured track draw the cell dividers in
          every layout: 2×2 in the side column, 4 across when the page is one
          column (900–1099px), 2×2 again on phones. */}
      <div className="nav:grid-cols-4 wide:grid-cols-2 bg-border grid grid-cols-2 gap-px border-t">
        {pulse.stats.map((stat, index) => {
          const Icon = statIcons[index] ?? SendIcon;
          return (
            <div
              className="bg-card flex flex-col gap-1 px-3.5 py-3"
              key={stat.label}
            >
              <span className="text-fg-2 flex items-center gap-1.5 text-sm">
                <Icon className="text-fg-4 size-3.5" />
                {stat.label}
              </span>
              <span className="text-[22px] leading-[1.1] font-semibold tracking-[-0.02em] tabular-nums">
                {stat.value}
              </span>
              <span className={cn("text-xs", deltaTone[stat.tone])}>
                {stat.delta}
              </span>
            </div>
          );
        })}
      </div>
      <div className="border-divider border-t px-3.5 py-3">
        <p className="text-2xs text-fg-3 mb-2 font-semibold tracking-[0.06em] uppercase">
          Outcomes by harness
        </p>
        <ul className="flex flex-col">
          {outcomes.map((outcome) => (
            <li
              className="grid h-6 grid-cols-[88px_1fr_28px] items-center gap-2.5"
              key={outcome.harness}
            >
              <span className="text-fg-2 truncate text-xs">
                {outcome.harness}
              </span>
              <OutcomeBar outcome={outcome} />
              <span className="text-fg-3 text-right text-xs tabular-nums">
                {outcomeTotal(outcome)}
              </span>
            </li>
          ))}
        </ul>
        <ul className="text-2xs text-fg-3 mt-2 flex flex-wrap gap-x-3 gap-y-1">
          {segments.map((segment) => (
            <li className="flex items-center gap-1.5" key={segment.key}>
              <span
                className={cn("size-1.5 rounded-[2px]", segment.className)}
              />
              {segment.label}
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
};
