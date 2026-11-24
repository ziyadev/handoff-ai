import {
  ArrowRight01Icon,
  BotIcon,
  Clock02Icon,
  KanbanIcon,
  LeftToRightListBulletIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { useCallback, useEffect, useId } from "react";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { useThreadsViewPreference } from "#/components/threads/board/view-preference.ts";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "#/components/ui/sidebar.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { oneOf } from "#/lib/local-store.ts";
import { useSidebarOrchestrators } from "#/lib/sidebar-orchestrators.ts";
import { agentRolesQuery, useOrchestrators } from "#/lib/team.ts";
import type { OrchestratorView } from "#/lib/team-types.ts";

// The main sidebar's "Orchestrators" group: one row per orchestrator, lead
// first, each expandable into its page's tabs (Board / List / Activity /
// Team) on a left hairline. Rows open the page; the chevron only toggles.

const ORCHESTRATOR_TABS = ["board", "list", "activity", "team"] as const;
type OrchestratorTab = (typeof ORCHESTRATOR_TABS)[number];

const TAB_LINKS: { icon: AppIcon; label: string; tab: OrchestratorTab }[] = [
  { tab: "board", label: "Board", icon: KanbanIcon },
  { tab: "list", label: "List", icon: LeftToRightListBulletIcon },
  { tab: "activity", label: "Activity", icon: Clock02Icon },
  { tab: "team", label: "Team", icon: BotIcon },
];

/** Fixed label widths: a random width would differ between SSR and hydration. */
const SKELETON_WIDTHS = ["w-[58%]", "w-[44%]", "w-[50%]"] as const;

/** Raised chip for the active sub item: the same recipe as the main rows. */
const SUB_BUTTON_CLASS =
  "h-7.5 gap-[9px] text-base font-[450] hover:text-foreground [&>svg]:size-3.5 [&>svg]:text-fg-4 hover:[&>svg]:text-fg-2 data-[active=true]:bg-background data-[active=true]:font-medium data-[active=true]:text-foreground data-[active=true]:shadow-card data-[active=true]:[&>svg]:text-fg-2 dark:data-[active=true]:bg-sidebar-accent dark:data-[active=true]:shadow-none";

/** What the row shows at its right edge: working count, paused, or nothing. */
const RowStatus = ({
  hideOnHover,
  status,
  working,
}: {
  hideOnHover: boolean;
  status: OrchestratorView["status"];
  working: number;
}) => {
  const hoverClass =
    hideOnHover &&
    "group-focus-within/orch-row:hidden group-hover/orch-row:hidden";
  if (working > 0) {
    return (
      <span
        className={cn(
          "text-2xs text-fg-3 ml-auto flex shrink-0 items-center gap-1.5 tabular-nums",
          hoverClass
        )}
      >
        <span className="bg-st-progress size-1.5 animate-pulse rounded-full" />
        {working}
        <span className="sr-only"> working</span>
      </span>
    );
  }
  if (status === "paused") {
    return (
      <span
        className={cn(
          "bg-amber ml-auto size-1.5 shrink-0 rounded-full",
          hoverClass
        )}
        title="Paused"
      >
        <span className="sr-only">Paused</span>
      </span>
    );
  }
  return null;
};

interface OrchestratorRowProps {
  /** The tab the page shows when this orchestrator's page is open. */
  activeTab: OrchestratorTab | null;
  /** A role page of this orchestrator's team is open (bold, no chip). */
  isOwner: boolean;
  onToggle: (slug: string, open: boolean) => void;
  open: boolean;
  orchestrator: OrchestratorView;
  working: number;
}

const OrchestratorRow = ({
  activeTab,
  isOwner,
  onToggle,
  open,
  orchestrator,
  working,
}: OrchestratorRowProps) => {
  const { isMobile, state } = useSidebar();
  const subId = useId();
  const { icon, isLead, name, slug, status } = orchestrator;
  const onPage = activeTab !== null;
  // The icon rail hides the sub list, so the row carries the chip there.
  const railed = state === "collapsed" && !isMobile;
  // One chip at a time: the row while collapsed, else the current sub item.
  const chip = onPage && (!open || railed);
  const bold = (onPage && open) || isOwner;
  // No hover on touch, so the chevron stays out on mobile.
  const pinned = open || isMobile;
  const toggle = useCallback(
    () => onToggle(slug, !open),
    [onToggle, open, slug]
  );

  return (
    <SidebarMenuItem>
      <div className="group/orch-row relative">
        <SidebarMenuButton
          asChild
          className={cn(
            pinned
              ? "pr-8"
              : "group-focus-within/orch-row:pr-8 group-hover/orch-row:pr-8 [@media(hover:none)]:pr-8",
            !chip &&
              "group-hover/orch-row:bg-sidebar-accent group-hover/orch-row:text-foreground",
            bold && "text-foreground font-medium",
            // Role page: a soft fill on the owner, short of the active chip.
            isOwner && !chip && "bg-sidebar-accent/70"
          )}
          isActive={chip}
          tooltip={name}
        >
          <Link
            params={{ orchestratorId: slug }}
            to="/orchestrators/$orchestratorId"
          >
            <OrchestratorAvatar
              className="group-data-[collapsible=icon]:inline-grid!"
              icon={icon}
              isLead={isLead}
              size={18}
            />
            <span className="min-w-0 truncate">{name}</span>
            <RowStatus
              hideOnHover={!pinned}
              status={status}
              working={working}
            />
          </Link>
        </SidebarMenuButton>
        <button
          aria-controls={open ? subId : undefined}
          aria-expanded={open}
          aria-label={`Show ${name} views`}
          className={cn(
            "text-fg-4 ring-sidebar-ring hover:bg-sidebar-accent hover:text-foreground absolute top-1.25 right-1.5 grid size-5 place-items-center rounded-[5px] outline-hidden transition-opacity group-data-[collapsible=icon]:hidden focus-visible:ring-2",
            // Bigger hit area on touch.
            "after:absolute after:-inset-2 md:after:hidden",
            pinned
              ? "opacity-100"
              : "opacity-0 group-focus-within/orch-row:opacity-100 group-hover/orch-row:opacity-100 [@media(hover:none)]:opacity-100"
          )}
          onClick={toggle}
          type="button"
        >
          <Icon
            className={cn(
              "size-3 transition-transform duration-150",
              open && "rotate-90"
            )}
            icon={ArrowRight01Icon}
          />
        </button>
      </div>
      {open ? (
        <SidebarMenuSub
          aria-label={`${name} views`}
          className="dark:border-border-strong mx-0 mt-px ml-4 gap-px border-l px-0 py-0 pl-2.5"
          id={subId}
        >
          {TAB_LINKS.map((link) => (
            <SidebarMenuSubItem key={link.tab}>
              <SidebarMenuSubButton
                asChild
                className={SUB_BUTTON_CLASS}
                isActive={activeTab === link.tab}
              >
                <Link
                  aria-current={activeTab === link.tab ? "page" : undefined}
                  params={{ orchestratorId: slug }}
                  search={{ tab: link.tab }}
                  to="/orchestrators/$orchestratorId"
                >
                  <Icon icon={link.icon} />
                  <span>{link.label}</span>
                </Link>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
        </SidebarMenuSub>
      ) : null}
    </SidebarMenuItem>
  );
};

/** Owner of the open role page (`/agents/$roleSlug`), if any. */
const useRolePageOwner = (roleSlug: string | undefined) => {
  const { data: roles } = useQuery({
    ...agentRolesQuery,
    enabled: roleSlug !== undefined,
  });
  if (roleSlug === undefined) {
    return;
  }
  return roles?.find((role) => role.slug === roleSlug)?.orchestratorId;
};

interface OrchestratorNavProps {
  /** Signed-in email: keys the expanded rows and the stored threads view. */
  email: string;
  /** Live working count per orchestrator id. */
  workingByOrchestrator: ReadonlyMap<string, readonly unknown[]>;
}

export const OrchestratorNav = ({
  email,
  workingByOrchestrator,
}: OrchestratorNavProps) => {
  const { orchestrators, isPending } = useOrchestrators();
  const params = useParams({ strict: false });
  const search = useSearch({ strict: false });
  const [storedView] = useThreadsViewPreference(email);
  const { open, setOpen } = useSidebarOrchestrators(email);
  const pageSlug = params.orchestratorId;
  const ownerId = useRolePageOwner(params.roleSlug);
  // Without `?tab`, the page shows the viewer's last threads view.
  const pageTab = oneOf(ORCHESTRATOR_TABS, search.tab) ?? storedView;

  // Arriving on an orchestrator's page opens its row; the chevron can still
  // close it, and then the row itself carries the chip.
  useEffect(() => {
    if (pageSlug !== undefined) {
      setOpen(pageSlug, true);
    }
  }, [pageSlug, setOpen]);

  if (isPending) {
    return (
      <SidebarMenu>
        {SKELETON_WIDTHS.map((width) => (
          <SidebarMenuItem
            className="flex h-7.5 items-center gap-[9px] px-2"
            key={width}
          >
            <Skeleton className="size-[18px] shrink-0 rounded-[5px]" />
            <Skeleton
              className={cn(
                "h-3 rounded-sm group-data-[collapsible=icon]:hidden",
                width
              )}
            />
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    );
  }

  return (
    <SidebarMenu>
      {orchestrators.map((orchestrator) => (
        <OrchestratorRow
          activeTab={orchestrator.slug === pageSlug ? pageTab : null}
          isOwner={orchestrator._id === ownerId}
          key={orchestrator._id}
          onToggle={setOpen}
          open={open.includes(orchestrator.slug)}
          orchestrator={orchestrator}
          working={workingByOrchestrator.get(orchestrator._id)?.length ?? 0}
        />
      ))}
    </SidebarMenu>
  );
};
