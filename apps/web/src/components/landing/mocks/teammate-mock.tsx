import {
  CheckmarkCircle02Icon,
  DollarCircleIcon,
  Edit02Icon,
  GitPullRequestIcon,
  PlayIcon,
  SentIcon,
  Timer02Icon,
} from "@hugeicons/core-free-icons";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { HarnessPill } from "#/components/entity-avatars.tsx";
import { ThreadKey } from "#/components/home/card-parts.tsx";
import {
  FIXER_DAILY_RUNS,
  FIXER_STATS,
  ROLES,
} from "#/components/landing/mocks/fixtures.ts";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import { formatUsd, PipDot } from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { buttonVariants } from "#/components/ui/button.tsx";
import { Card, CardHeader, CardTitle } from "#/components/ui/card.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";

// The Fixer agent role page (/agents/$roleSlug) at rest: TeammateHeader,
// then TeammateLayout with the Now and Recent work cards and the Stats
// panel. Markup is copied from the real components (they link into the app
// or read the workspace); the data is the Acme fixture.

const ROW =
  "border-divider flex items-center gap-2.5 border-t px-3.5 py-2 first:border-t-0";

interface NowRow {
  cost: string;
  key: string;
  since: string;
  step: string;
  title: string;
}

const NOW: NowRow[] = [
  {
    key: "HND-244",
    title: "Fix OAuth refresh loop on Safari",
    step: "Running the auth test suite",
    since: "12m",
    cost: "$1.12",
  },
  {
    key: "HND-238",
    title: "Migrate avatars to tinted tiles",
    step: "Updating 14 avatar call sites",
    since: "4m",
    cost: "$0.41",
  },
];

interface RecentRow {
  cost: string;
  duration: string;
  key: string;
  pr: string;
  title: string;
}

const RECENT: RecentRow[] = [
  {
    key: "HND-236",
    title: "Show live cost in the thread header",
    pr: "acme/web#482",
    duration: "18m",
    cost: "$0.86",
  },
  {
    key: "HND-229",
    title: "Dense table density pass",
    pr: "acme/web#477",
    duration: "9m",
    cost: "$0.52",
  },
  {
    key: "HND-226",
    title: "Fix double toast on sign-out",
    pr: "acme/web#471",
    duration: "6m",
    cost: "$0.31",
  },
];

const PanelHeader = ({ count, title }: { count: string; title: string }) => (
  <CardHeader>
    <CardTitle className="flex items-baseline gap-2">
      {title}
      <span className="text-fg-3 text-xs font-normal tabular-nums">
        {count}
      </span>
    </CardTitle>
  </CardHeader>
);

const NowCard = () => (
  <Card className="overflow-hidden">
    <PanelHeader count="2 threads" title="Now" />
    <div className="border-divider flex flex-col border-t">
      {NOW.map((row, index) => (
        <div className={ROW} key={row.key}>
          <PipDot tone="working" />
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-baseline gap-2">
              <ThreadKey value={row.key} />
              <span className="min-w-0 truncate text-base font-[450] max-sm:whitespace-normal">
                {row.title}
              </span>
            </span>
            <span
              className={
                index === 0
                  ? "live-sweep mt-0.5 block truncate text-sm"
                  : "text-fg-2 mt-0.5 block truncate text-sm"
              }
            >
              {row.step}
            </span>
          </span>
          <span className="text-fg-3 flex shrink-0 flex-col items-end gap-0.5 text-xs tabular-nums">
            <span>{row.since}</span>
            <span>{row.cost}</span>
          </span>
        </div>
      ))}
    </div>
  </Card>
);

const RecentCard = () => (
  <Card className="max-nav:hidden overflow-hidden">
    <PanelHeader count="38" title="Recent work" />
    <div className="border-divider flex flex-col border-t">
      {RECENT.map((row) => (
        <div className={ROW} key={row.key}>
          <StatusIcon className="shrink-0" status="done" />
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-2">
              <ThreadKey value={row.key} />
              <span className="min-w-0 truncate text-base font-[450]">
                {row.title}
              </span>
            </span>
            <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-sm">
              <span className="text-green shrink-0">Done</span>
              <span className="text-fg-4">·</span>
              <span className="text-fg-2 flex min-w-0 items-center gap-1 font-mono text-[11px]">
                <Icon className="size-3 shrink-0" icon={GitPullRequestIcon} />
                <span className="truncate">{row.pr}</span>
              </span>
            </span>
          </span>
          <span className="text-fg-3 flex shrink-0 flex-col items-end gap-0.5 text-xs tabular-nums">
            <span>{row.duration}</span>
            <span>{row.cost}</span>
          </span>
        </div>
      ))}
    </div>
  </Card>
);

interface Kpi {
  hint: string;
  icon: AppIcon;
  label: string;
  value: string;
}

const KPIS: Kpi[] = [
  {
    icon: PlayIcon,
    label: "Runs",
    value: String(FIXER_STATS.runs),
    hint: `${FIXER_STATS.failed} failed · ${FIXER_STATS.stopped} stopped`,
  },
  {
    icon: CheckmarkCircle02Icon,
    label: "Success rate",
    value: FIXER_STATS.successRate,
    hint: `${FIXER_STATS.succeeded} of ${FIXER_STATS.succeeded + FIXER_STATS.failed} finished`,
  },
  {
    icon: Timer02Icon,
    label: "Avg duration",
    value: FIXER_STATS.avgDuration,
    hint: "Start to finish",
  },
  {
    icon: DollarCircleIcon,
    label: "Session cost",
    value: formatUsd(FIXER_STATS.costUsd),
    hint: `${formatUsd(FIXER_STATS.costUsd / FIXER_STATS.runs)} per run`,
  },
];

const CHART_W = 300;
const CHART_H = 56;
const BAR_GAP = 2;
const MAX_RUNS = Math.max(...FIXER_DAILY_RUNS);
const BAR_W =
  (CHART_W - BAR_GAP * (FIXER_DAILY_RUNS.length - 1)) / FIXER_DAILY_RUNS.length;

const SEGMENT =
  "rounded-pill text-fg-2 inline-flex h-6 items-center px-[9px] text-xs font-medium";

/** stats-panel.tsx at rest (copied: its day labels follow the visitor's locale). */
const StatsMock = () => (
  <Card className="overflow-hidden">
    <CardHeader>
      <CardTitle>Stats</CardTitle>
      <span className="bg-surface-3 ml-auto inline-flex gap-0.5 rounded-md p-0.5">
        <span
          className={`${SEGMENT} bg-background text-foreground shadow-card`}
        >
          7 days
        </span>
        <span className={SEGMENT}>30 days</span>
      </span>
    </CardHeader>
    <div className="border-divider bg-border grid grid-cols-2 gap-px border-t">
      {KPIS.map((kpi) => (
        <div
          className="bg-card flex min-w-0 flex-col gap-1 px-3.5 py-3"
          key={kpi.label}
        >
          <span className="text-fg-2 flex items-center gap-1.5 truncate text-sm">
            <Icon className="text-fg-4 size-3.5 shrink-0" icon={kpi.icon} />
            {kpi.label}
          </span>
          <span className="text-[22px] leading-tight font-semibold tracking-[-0.01em] tabular-nums">
            {kpi.value}
          </span>
          <span className="text-fg-3 truncate text-xs">{kpi.hint}</span>
        </div>
      ))}
    </div>
    <div className="border-divider flex flex-col gap-2 border-t px-3.5 py-3">
      <div className="text-fg-2 flex items-baseline gap-2 text-sm">
        Daily runs
        <span className="text-fg-3 ml-auto text-xs">Last 30 days</span>
      </div>
      <svg
        aria-hidden="true"
        className="h-14 w-full"
        preserveAspectRatio="none"
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
      >
        {FIXER_DAILY_RUNS.map((runs, index) => {
          const height = runs > 0 ? (runs / MAX_RUNS) * CHART_H : 1;
          return (
            <rect
              className={runs > 0 ? "fill-primary" : "fill-border"}
              height={height}
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed series, one bar per day
              key={index}
              rx={1}
              width={BAR_W}
              x={index * (BAR_W + BAR_GAP)}
              y={CHART_H - height}
            />
          );
        })}
      </svg>
      <div className="text-fg-3 flex justify-between text-xs tabular-nums">
        <span>Oct 24</span>
        <span>Today</span>
      </div>
    </div>
  </Card>
);

const Header = () => (
  <div className="mb-5 flex flex-wrap items-start gap-3">
    <div className="mt-0.5 shrink-0">
      <RoleAvatar role={ROLES.fixer} size={36} />
    </div>
    <div className="min-w-0 flex-1 basis-[280px]">
      <p className="flex flex-wrap items-center gap-2 text-2xl leading-[1.2] font-semibold tracking-[-0.022em] max-sm:text-xl">
        Fixer
        <Badge variant="amber">
          <span className="bg-st-progress size-1.5 rounded-full motion-safe:animate-pulse" />
          2 working
        </Badge>
      </p>
      <p className="text-fg-3 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
        <span className="inline-flex items-center gap-1.5">
          Agent role on
          <span className="text-fg-2 inline-flex items-center gap-1 font-medium">
            <OrchestratorAvatar isLead size={16} />
            Handoff's team
          </span>
        </span>
        <span className="text-fg-4">·</span>
        <HarnessPill name="Claude Code" />
        <span className="text-fg-4">·</span>
        <span>38 runs this week</span>
      </p>
      <p className="text-fg-2 mt-1.5 text-base">
        Fixes bugs and small features end to end, with tests.
      </p>
    </div>
    <div className="ml-auto flex gap-1.5 max-sm:hidden">
      <span className={buttonVariants({ variant: "secondary" })}>
        <Icon icon={SentIcon} />
        Hand off work
      </span>
      <span className={buttonVariants({ variant: "secondary" })}>
        <Icon icon={Edit02Icon} />
        Edit role
      </span>
    </div>
  </div>
);

export const TeammatePageMock = () => (
  <div className="max-nav:px-4 max-nav:pt-5 wide:pb-72 px-6 pt-7 pb-10">
    <Header />
    <div className="nav:grid-cols-[minmax(0,1fr)_300px] wide:grid-cols-[minmax(0,1fr)_320px] grid grid-cols-1 items-start gap-4">
      <div className="flex min-w-0 flex-col gap-4">
        <NowCard />
        <RecentCard />
      </div>
      <div className="flex min-w-0 flex-col gap-4 max-sm:hidden">
        <StatsMock />
      </div>
    </div>
  </div>
);
