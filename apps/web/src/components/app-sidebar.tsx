import {
  MoreHorizontalIcon,
  PencilEdit02Icon,
  Search01Icon,
  Settings01Icon,
} from "@hugeicons/core-free-icons";
import { Link, useLocation } from "@tanstack/react-router";
import { cn } from "cn";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { NavIcon, NavItem } from "#/components/nav-items.ts";
import {
  CONNECTIONS_PATH,
  isAppIcon,
  primaryNav,
  settingsNav,
  workspaceNav,
} from "#/components/nav-items.ts";
import { useRecentThreads } from "#/components/sidebar/recent-context.tsx";
import { RecentThreads } from "#/components/sidebar/recent-threads.tsx";
import { UpdateReadyEntry } from "#/components/sidebar/update-ready-entry.tsx";
import { Button } from "#/components/ui/button.tsx";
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
import { IS_DESKTOP, titleBarProps } from "#/lib/desktop.ts";
import { badgeText } from "#/lib/inbox.ts";
import type { NavCounts } from "#/lib/nav-counts.ts";
import { useNavCounts } from "#/lib/nav-counts.ts";
import { flattenSections } from "#/lib/recent-threads.ts";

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

const CLAUDE_ATTENTION = "Claude sign-in needs attention";

const badgeOf = (kind: "count" | "live" | "unread", value: number) =>
  value > 0 ? { kind, value } : undefined;

/**
 * The rows' badges from one live count query: the inbox, your open threads,
 * open signals, running sessions, and an alert on Settings only when the
 * Claude login is dead and runs need a new sign-in.
 */
const toBadges = (counts: NavCounts | undefined): Badges => {
  if (!counts) {
    return {};
  }
  return {
    "/inbox": badgeOf("unread", counts.inboxUnread),
    "/threads": badgeOf("count", counts.myOpenThreads),
    "/signals": badgeOf("count", counts.openSignals),
    "/sessions": badgeOf("live", counts.liveSessions),
    "/settings": counts.needsReconnect
      ? { kind: "alert", label: CLAUDE_ATTENTION }
      : undefined,
  };
};

const NavBadge = ({ badge }: { badge: Badge }) => {
  switch (badge.kind) {
    case "unread":
      return (
        <span className="bg-brand-strong text-2xs text-brand-foreground ml-auto grid h-4 min-w-4 place-items-center rounded-full px-1 font-semibold tabular-nums">
          {badgeText(badge.value)}
        </span>
      );
    case "count":
      return (
        <span className="text-2xs text-fg-3 ml-auto tabular-nums">
          {badgeText(badge.value)}
        </span>
      );
    case "live":
      return (
        <span className="text-2xs text-fg-3 ml-auto flex items-center gap-1.5 tabular-nums">
          {badge.value > 0 && (
            <span className="bg-st-progress size-1.5 animate-pulse rounded-full" />
          )}
          {badgeText(badge.value)}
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
  unread: "bg-brand",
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

const isAt = (pathname: string, to: string) =>
  pathname === to || pathname.startsWith(`${to}/`);

const NavEntry = ({ badge, item }: { badge?: Badge; item: NavItem }) => {
  const { pathname } = useLocation();
  const { state } = useSidebar();
  const { activeKey, sections } = useRecentThreads();
  // An open thread listed below is highlighted there instead.
  const isListedBelow =
    item.to === "/threads" &&
    state === "expanded" &&
    activeKey !== null &&
    sections !== undefined &&
    flattenSections(sections).some((row) => row.key === activeKey);

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={isAt(pathname, item.to) && !isListedBelow}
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

/** An orchestrator's or a role's own page belongs to Orchestrators. */
const isMorePage = (pathname: string) =>
  workspaceNav.some((item) => isAt(pathname, item.to)) ||
  isAt(pathname, "/orchestrators") ||
  isAt(pathname, "/agents");

/**
 * DESIGN.md 8.3 "More": the pages you visit now and then, in a popover. The
 * row shows a live dot while sessions run, so nothing important hides in it.
 */
const MoreEntry = ({ badges }: { badges: Badges }) => {
  const { pathname } = useLocation();
  const { isMobile, setOpenMobile } = useSidebar();
  const [open, setOpen] = useState(false);
  const live = badges["/sessions"];
  const onNavigate = useCallback(() => {
    setOpen(false);
    setOpenMobile(false);
  }, [setOpenMobile]);
  return (
    <SidebarMenuItem>
      <Popover onOpenChange={setOpen} open={open}>
        <SidebarMenuButton
          asChild
          isActive={open || isMorePage(pathname)}
          tooltip={{ children: "More" }}
        >
          <PopoverTrigger aria-label="More">
            <Icon icon={MoreHorizontalIcon} />
            <span>More</span>
            {live ? <NavBadge badge={live} /> : null}
          </PopoverTrigger>
        </SidebarMenuButton>
        <PopoverContent
          align="start"
          className="w-[220px]"
          side={isMobile ? "bottom" : "right"}
        >
          <nav aria-label="More pages">
            <ul className="flex flex-col gap-px">
              {workspaceNav.map((item) => {
                const badge = badges[item.to];
                return (
                  <li key={item.to}>
                    <Link
                      className="hover:bg-surface-2 focus-visible:bg-surface-2 [&_svg]:text-fg-4 flex h-7.5 items-center gap-2 rounded-md px-2 text-base outline-none [&_svg]:size-4"
                      onClick={onNavigate}
                      to={item.to}
                    >
                      <NavGlyph icon={item.icon} />
                      <span>{item.label}</span>
                      {badge ? <NavBadge badge={badge} /> : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        </PopoverContent>
      </Popover>
      <RailDot badge={live} />
    </SidebarMenuItem>
  );
};

const SettingsEntry = ({ badge }: { badge?: Badge }) => {
  const { pathname } = useLocation();
  // Orchestrators is a settings page that lives under More.
  const active =
    isAt(pathname, "/settings") && pathname !== "/settings/orchestrators";
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={active}
        tooltip={shortcutTooltip(settingsNav, badge)}
      >
        {/* A dead Claude login sends you straight to where it's fixed. */}
        <Link to={badge ? CONNECTIONS_PATH : "/settings"}>
          <Icon icon={Settings01Icon} />
          <span>Settings</span>
          {badge ? <NavBadge badge={badge} /> : null}
        </Link>
      </SidebarMenuButton>
      <RailDot badge={badge} />
    </SidebarMenuItem>
  );
};

// DESIGN.md 8.3: header, Home / Inbox / Threads / More, footer with Settings and
// the user menu (8.4), with the viewer's threads under the navigation.
export const AppSidebar = ({
  user,
  onSignOut,
  onOpenPalette,
  onNewThread,
}: AppSidebarProps) => {
  const { isMobile, setOpenMobile } = useSidebar();
  const { pathname } = useLocation();
  const counts = useNavCounts();
  const badges = useMemo(() => toBadges(counts), [counts]);

  // The mobile drawer covers the page it just opened.
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes on every page change.
  useEffect(() => {
    setOpenMobile(false);
  }, [pathname, setOpenMobile]);

  return (
    <Sidebar className="select-none" collapsible="icon">
      <SidebarHeader className="gap-1 p-2 pb-1" {...titleBarProps}>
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

      <SidebarContent className="scroll-pb-10 scrollbar-none gap-3 pt-1 pb-0">
        <SidebarGroup>
          <SidebarMenu>
            {primaryNav.map((item) => (
              <NavEntry badge={badges[item.to]} item={item} key={item.to} />
            ))}
            <MoreEntry badges={badges} />
          </SidebarMenu>
        </SidebarGroup>
        <RecentThreads />
      </SidebarContent>

      <SidebarFooter className="border-sidebar-border gap-0 border-t px-2 pt-1.5 pb-2">
        <SidebarMenu>
          {IS_DESKTOP ? <UpdateReadyEntry /> : null}
          <SettingsEntry badge={badges["/settings"]} />
        </SidebarMenu>
        <div className="mt-1">
          <UserMenu onSignOut={onSignOut} user={user} />
        </div>
      </SidebarFooter>
    </Sidebar>
  );
};
