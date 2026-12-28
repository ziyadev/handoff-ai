import {
  Brain02Icon,
  Clock02Icon,
  KanbanIcon,
  LeftToRightListBulletIcon,
  Settings02Icon,
  UserIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { Link } from "@tanstack/react-router";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";

// A team page's view tabs (DESIGN.md 5.4 recipe, as links so each view has
// its own URL): Profile (who it is, its agents), Board and List (its tasks),
// Activity, Memory and Settings. The strip bleeds to the page edges so the
// first label still starts on the gutter.

export const ORCHESTRATOR_TABS = [
  "profile",
  "board",
  "list",
  "activity",
  "memory",
  "settings",
] as const;
export type OrchestratorTab = (typeof ORCHESTRATOR_TABS)[number];

const TAB_META: Record<
  OrchestratorTab,
  { icon: IconSvgElement; label: string }
> = {
  profile: { icon: UserIcon, label: "Profile" },
  board: { icon: KanbanIcon, label: "Board" },
  list: { icon: LeftToRightListBulletIcon, label: "List" },
  activity: { icon: Clock02Icon, label: "Activity" },
  memory: { icon: Brain02Icon, label: "Memory" },
  settings: { icon: Settings02Icon, label: "Settings" },
};

const STRIP =
  "max-nav:-mx-4 max-nav:px-1.5 -mx-6 flex scrollbar-none gap-0.5 overflow-x-auto border-b px-3.5";

const TAB =
  "text-fg-2 hover:text-foreground aria-[current=page]:text-foreground after:bg-foreground relative inline-flex h-9 shrink-0 items-center gap-1.5 px-2.5 text-sm font-medium whitespace-nowrap transition-colors outline-none after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:opacity-0 focus-visible:outline-2 focus-visible:-outline-offset-2 aria-[current=page]:after:opacity-100";

interface OrchestratorTabsProps {
  /** Per-tab counts; a tab without one (or with 0) shows none. */
  counts: Partial<Record<OrchestratorTab, number>>;
  slug: string;
  tab: OrchestratorTab;
}

export const OrchestratorTabs = ({
  counts,
  slug,
  tab,
}: OrchestratorTabsProps) => (
  <nav aria-label="Team views" className={STRIP}>
    {ORCHESTRATOR_TABS.map((value) => {
      const { icon, label } = TAB_META[value];
      const count = counts[value];
      return (
        <Link
          aria-current={value === tab ? "page" : undefined}
          className={TAB}
          key={value}
          params={{ orchestratorId: slug }}
          replace
          resetScroll={false}
          search={{ tab: value }}
          to="/orchestrators/$orchestratorId"
        >
          <Icon className="size-3.5" icon={icon} />
          {label}
          {count === undefined || count === 0 ? null : (
            <span className="text-fg-3 text-2xs font-medium tabular-nums">
              {count}
            </span>
          )}
        </Link>
      );
    })}
  </nav>
);

/** The strip's placeholder while the orchestrator loads. */
export const OrchestratorTabsSkeleton = () => (
  <div aria-hidden="true" className={`${STRIP} h-9 items-center`}>
    {ORCHESTRATOR_TABS.map((item) => (
      <Skeleton className="rounded-pill mx-2.5 h-3 w-12" key={item} />
    ))}
  </div>
);
