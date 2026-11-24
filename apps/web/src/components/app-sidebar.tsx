import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import {
  Add01Icon,
  ArrowRight01Icon,
  PencilEdit02Icon,
  Pulse01Icon,
  Search01Icon,
  Settings01Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import type { NavIcon, NavItem } from "#/components/nav-items.ts";
import {
  isAppIcon,
  primaryNav,
  settingsNav,
  workspaceNav,
} from "#/components/nav-items.ts";
import { OrchestratorNav } from "#/components/sidebar/orchestrator-nav.tsx";
import { useWorkingNow } from "#/components/teammates/teammate-data.ts";
import { WorkingNowList } from "#/components/teammates/working-now-popover.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "#/components/ui/collapsible.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "#/components/ui/sidebar.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type { UserMenuProps } from "#/components/user-menu.tsx";
import { UserMenu } from "#/components/user-menu.tsx";
import { WorkspaceSwitcher } from "#/components/workspace-switcher.tsx";
import { badgeText, inboxCountsQuery } from "#/lib/inbox.ts";
import { isLive } from "#/lib/sessions.ts";
import { signalStatsQuery } from "#/lib/signals.ts";
import { useCanManageTeam } from "#/lib/team.ts";
import { threadListQuery, workspaceSessionsQuery } from "#/lib/threads.ts";
import { membersQuery } from "#/lib/workspace.ts";

interface AppSidebarProps extends UserMenuProps {
  onNewThread: () => void;
  onOpenPalette: () => void;
}

type Badge =
  | { kind: "unread"; value: number }
  | { kind: "count"; value: number }
  | { kind: "live"; value: number }
  /** The user must act; `label` says why (screen readers and tooltip). */
  | { kind: "alert"; label: string };

type Badges = Partial<Record<NavItem["to"], Badge>>;

const CLOSED_THREADS = new Set(["done", "failed", "cancelled"]);

const claudeConnectionQuery = convexQuery(api.harnesses.claudeConnection, {});

const CLAUDE_ATTENTION = "Claude sign-in needs attention";

/**
 * Sidebar counts (all live from Convex): the inbox, open threads you
 * opened, open signals, running sessions, and an alert on Settings only
 * when the Claude login is dead and worker turns need a new sign-in.
 */
const useBadges = (): Badges => {
  const { data: threads } = useQuery(threadListQuery);
  const { data: sessions } = useQuery(workspaceSessionsQuery);
  const { data: stats } = useQuery(signalStatsQuery);
  const { data: members } = useQuery(membersQuery);
  const { data: inbox } = useQuery(inboxCountsQuery);
  const { data: claude } = useQuery(claudeConnectionQuery);
  const viewerId = members?.members.find((member) => member.isViewer)?.userId;
  const mine = (threads ?? []).filter(
    (thread) =>
      viewerId !== undefined &&
      thread.createdBy === viewerId &&
      !CLOSED_THREADS.has(thread.status)
  ).length;
  const live = (sessions ?? []).filter(
    (session) => isLive(session.state) && session.state !== "suspended"
  ).length;
  return {
    "/inbox":
      inbox && inbox.unread > 0
        ? { kind: "unread", value: inbox.unread }
        : undefined,
    "/my-threads": mine > 0 ? { kind: "count", value: mine } : undefined,
    "/signals":
      stats && stats.open > 0
        ? { kind: "count", value: stats.open }
        : undefined,
    "/sessions": live > 0 ? { kind: "live", value: live } : undefined,
    // Harnesses lives in Settings now, so the alert rides on Settings.
    "/settings": claude?.needsReconnect
      ? { kind: "alert", label: CLAUDE_ATTENTION }
      : undefined,
  };
};

const NavBadge = ({ badge }: { badge: Badge }) => {
  switch (badge.kind) {
    case "unread":
      return (
        <span className="bg-primary text-2xs text-primary-foreground ml-auto grid h-4 min-w-4 place-items-center rounded-full px-1 font-semibold tabular-nums">
          {badgeText(badge.value)}
        </span>
      );
    case "count":
      return (
        <span className="text-2xs text-fg-3 ml-auto tabular-nums">
          {badge.value}
        </span>
      );
    case "live":
      return (
        <span className="text-2xs text-fg-3 ml-auto flex items-center gap-1.5 tabular-nums">
          {badge.value > 0 && (
            <span className="bg-st-progress size-1.5 animate-pulse rounded-full" />
          )}
          {badge.value}
        </span>
      );
    default:
      return (
        <span
          className="bg-red ml-auto size-1.5 shrink-0 rounded-full"
          title={badge.label}
        >
          <span className="sr-only">{badge.label}</span>
        </span>
      );
  }
};

const railDotColor: Record<Badge["kind"], string> = {
  unread: "bg-primary",
  count: "",
  live: "bg-st-progress",
  alert: "bg-red",
};

/** Collapsed rail: unread pills and alerts become a 6px dot on the icon. */
const RailDot = ({ badge }: { badge?: Badge }) => {
  if (!badge || badge.kind === "count") {
    return null;
  }
  return (
    <span
      className={cn(
        "pointer-events-none absolute top-1 right-1 hidden size-1.5 rounded-full group-data-[collapsible=icon]:block",
        railDotColor[badge.kind]
      )}
    />
  );
};

const shortcutTooltip = (item: NavItem, badge?: Badge) => ({
  children: (
    <span className="flex flex-col gap-0.5">
      <span className="flex items-center gap-1.5">
        {item.label}
        {item.goKey ? (
          <>
            <Kbd>G</Kbd>
            <Kbd>{item.goKey.toUpperCase()}</Kbd>
          </>
        ) : null}
      </span>
      {badge?.kind === "alert" ? <span>{badge.label}</span> : null}
    </span>
  ),
});

const NavGlyph = ({ icon }: { icon: NavIcon }) => {
  if (isAppIcon(icon)) {
    return <Icon icon={icon} />;
  }
  const Mark = icon;
  return <Mark />;
};

const NavEntry = ({ item }: { item: NavItem }) => {
  const { pathname } = useLocation();
  const badge = useBadges()[item.to];

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={pathname === item.to || pathname.startsWith(`${item.to}/`)}
        tooltip={shortcutTooltip(item, badge)}
      >
        <Link to={item.to}>
          <NavGlyph icon={item.icon} />
          <span>{item.label}</span>
          {badge ? <NavBadge badge={badge} /> : null}
        </Link>
      </SidebarMenuButton>
      <RailDot badge={badge} />
    </SidebarMenuItem>
  );
};

const WORKING_LABEL = "Working now";

/**
 * DESIGN.md 8.3 "Active runs": agents working right now, with the pulse dot
 * and count; opens a popover listing them (no per-agent sidebar list).
 */
const WorkingNowEntry = () => {
  const { agents, threadCount } = useWorkingNow();
  const { isMobile } = useSidebar();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const badge: Badge = { kind: "live", value: agents.length };
  return (
    <SidebarMenuItem>
      <Popover onOpenChange={setOpen} open={open}>
        <SidebarMenuButton
          asChild
          isActive={open}
          tooltip={{
            children: `${WORKING_LABEL}: ${agents.length}`,
          }}
        >
          <PopoverTrigger
            aria-label={`${WORKING_LABEL}: ${agents.length} ${agents.length === 1 ? "agent" : "agents"}`}
          >
            <Icon icon={Pulse01Icon} />
            <span>{WORKING_LABEL}</span>
            {agents.length > 0 ? <NavBadge badge={badge} /> : null}
          </PopoverTrigger>
        </SidebarMenuButton>
        <PopoverContent
          align="start"
          className="w-[320px]"
          side={isMobile ? "bottom" : "right"}
        >
          <WorkingNowList
            agents={agents}
            onNavigate={close}
            threadCount={threadCount}
          />
        </PopoverContent>
      </Popover>
      {agents.length > 0 ? <RailDot badge={badge} /> : null}
    </SidebarMenuItem>
  );
};

interface GroupAction {
  icon: AppIcon;
  label: string;
  onClick: () => void;
}

interface CollapsibleGroupProps {
  actions?: GroupAction[];
  children: ReactNode;
  defaultOpen?: boolean;
  label: string;
}

// DESIGN.md 8.3: collapsible eyebrow with a rotating chevron and hover actions.
// In the rail, the label hides and the group becomes a border-t separator.
const CollapsibleGroup = ({
  label,
  actions,
  defaultOpen = true,
  children,
}: CollapsibleGroupProps) => (
  <Collapsible className="group/sg" defaultOpen={defaultOpen}>
    <SidebarGroup className="group-data-[collapsible=icon]:border-sidebar-border mt-3.5 group-data-[collapsible=icon]:mt-2.5 group-data-[collapsible=icon]:border-t group-data-[collapsible=icon]:pt-2.5">
      <div className="flex items-center">
        <SidebarGroupLabel asChild className="hover:text-fg-2 flex-1 gap-1">
          <CollapsibleTrigger>
            {label}
            <Icon
              className="text-fg-4 size-3! opacity-0 transition-[opacity,transform] group-hover/sg:opacity-100 group-data-[state=open]/sg:rotate-90"
              icon={ArrowRight01Icon}
            />
          </CollapsibleTrigger>
        </SidebarGroupLabel>
        {actions?.map((action) => (
          <Tooltip key={action.label}>
            <TooltipTrigger asChild>
              <Button
                aria-label={action.label}
                className="text-fg-3 opacity-0 group-hover/sg:opacity-100 group-data-[collapsible=icon]:hidden focus-visible:opacity-100 in-data-[mobile=true]:opacity-100 [@media(hover:none)]:opacity-100"
                onClick={action.onClick}
                size="icon-xs"
                variant="ghost"
              >
                <Icon icon={action.icon} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">{action.label}</TooltipContent>
          </Tooltip>
        ))}
      </div>
      <CollapsibleContent className="group-data-[collapsible=icon]:block!">
        {children}
      </CollapsibleContent>
    </SidebarGroup>
  </Collapsible>
);

/** Main sidebar "Orchestrators" group: one expandable row per orchestrator. */
const OrchestratorsGroup = ({ email }: { email: string }) => {
  const navigate = useNavigate();
  const canManage = useCanManageTeam();
  const { byOrchestrator } = useWorkingNow();
  const actions = useMemo<GroupAction[]>(() => {
    const manage: GroupAction = {
      icon: Settings01Icon,
      label: "Manage orchestrators",
      onClick: () => {
        navigate({ to: "/settings/orchestrators" }).catch(() => undefined);
      },
    };
    if (!canManage) {
      return [manage];
    }
    return [
      {
        icon: Add01Icon,
        label: "New orchestrator",
        onClick: () => {
          navigate({
            to: "/settings/orchestrators",
            search: { new: true },
          }).catch(() => undefined);
        },
      },
      manage,
    ];
  }, [canManage, navigate]);
  return (
    <CollapsibleGroup actions={actions} label="Orchestrators">
      <OrchestratorNav email={email} workingByOrchestrator={byOrchestrator} />
    </CollapsibleGroup>
  );
};

const SettingsEntry = () => {
  const { pathname } = useLocation();
  const badge = useBadges()["/settings"];
  // A dead Claude login sends you straight to Harnesses to fix it.
  const to = badge ? "/settings/harnesses" : "/settings";
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={pathname === "/settings" || pathname.startsWith("/settings/")}
        tooltip={shortcutTooltip(settingsNav, badge)}
      >
        <Link to={to}>
          <Icon icon={Settings01Icon} />
          <span>Settings</span>
          {badge ? <NavBadge badge={badge} /> : null}
        </Link>
      </SidebarMenuButton>
      <RailDot badge={badge} />
    </SidebarMenuItem>
  );
};

// DESIGN.md 8.3: header, primary nav, Workspace and Orchestrators groups, footer with Settings
// and the user menu (8.4).
export const AppSidebar = ({
  user,
  onSignOut,
  onOpenPalette,
  onNewThread,
}: AppSidebarProps) => {
  const { isMobile } = useSidebar();

  return (
    <Sidebar className="select-none" collapsible="icon">
      <SidebarHeader className="gap-1 p-2 pb-1">
        <div className="flex items-center gap-0.5 group-data-[collapsible=icon]:flex-col">
          <WorkspaceSwitcher email={user.email} onSignOut={onSignOut} />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label="Search"
                className="group-data-[collapsible=icon]:size-7.5"
                onClick={onOpenPalette}
                size="icon-sm"
                variant="ghost"
              >
                <Icon icon={Search01Icon} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side={isMobile ? "bottom" : "right"}>
              <span className="flex items-center gap-1.5">
                Search <Kbd>/</Kbd>
              </span>
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label="New thread"
                className="group-data-[collapsible=icon]:size-7.5"
                onClick={onNewThread}
                size="icon-sm"
                variant="ghost"
              >
                <Icon icon={PencilEdit02Icon} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side={isMobile ? "bottom" : "right"}>
              <span className="flex items-center gap-1.5">
                New thread <Kbd>C</Kbd>
              </span>
            </TooltipContent>
          </Tooltip>
        </div>
      </SidebarHeader>

      <SidebarContent className="scrollbar-none gap-0 pt-1 pb-3">
        <SidebarGroup>
          <SidebarMenu>
            {primaryNav.map((item) => (
              <NavEntry item={item} key={item.to} />
            ))}
            <WorkingNowEntry />
          </SidebarMenu>
        </SidebarGroup>

        <CollapsibleGroup label="Workspace">
          <SidebarMenu>
            {workspaceNav.map((item) => (
              <NavEntry item={item} key={item.to} />
            ))}
          </SidebarMenu>
        </CollapsibleGroup>

        <OrchestratorsGroup email={user.email} />
      </SidebarContent>

      <SidebarFooter className="border-sidebar-border gap-0 border-t px-2 pt-1.5 pb-2">
        <SidebarMenu>
          <SettingsEntry />
        </SidebarMenu>
        <div className="mt-1">
          <UserMenu onSignOut={onSignOut} user={user} />
        </div>
      </SidebarFooter>
    </Sidebar>
  );
};
