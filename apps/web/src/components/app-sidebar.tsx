import {
  MoreHorizontalIcon,
  PencilEdit02Icon,
  Search01Icon,
  Settings01Icon,
  ToolboxIcon,
} from "@hugeicons/core-free-icons";
import { Link, useLocation } from "@tanstack/react-router";
import { cn } from "cn";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useModKey } from "#/components/chat/chat-list.tsx";
import type { NavIcon, NavItem } from "#/components/nav-items.ts";
import {
  CONNECTIONS_PATH,
  DESKTOP_ROW_CLASS,
  desktopToolSections,
  isAppIcon,
  primaryNav,
  settingsNav,
  workspaceNav,
} from "#/components/nav-items.ts";
import { useRecentThreads } from "#/components/sidebar/recent-context.tsx";
import {
  RecentThreads,
  sidebarSections,
} from "#/components/sidebar/recent-threads.tsx";
import { SidebarChats } from "#/components/sidebar/sidebar-chats.tsx";
import { UpdateReadyEntry } from "#/components/sidebar/update-ready-entry.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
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
  // Desktop app: the shortcut shows on hover even with the sidebar open.
  ...(IS_DESKTOP ? { hidden: false } : {}),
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

/** A record's page lights up the row of the list it belongs to. */
const RECORD_PAGES: Partial<Record<NavItem["to"], string>> = {
  "/settings/orchestrators": "/orchestrators",
  "/settings/agent-roles": "/agents",
};

const isRowAt = (pathname: string, to: NavItem["to"]) => {
  const record = RECORD_PAGES[to];
  return isAt(pathname, to) || (record !== undefined && isAt(pathname, record));
};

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
    flattenSections(sidebarSections(sections)).some(
      (row) => row.key === activeKey
    );

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        className={DESKTOP_ROW_CLASS}
        isActive={isRowAt(pathname, item.to) && !isListedBelow}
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

/** The pages behind the desktop sidebar's "Agents & tools" menu. */
const TOOL_PAGES: NavItem[] = desktopToolSections.flatMap(
  (section) => section.items
);

const isToolPage = (pathname: string) =>
  TOOL_PAGES.some((item) => isRowAt(pathname, item.to));

/** Settings pages with a row of their own light that row, not Settings. */
const OWN_ROW_SETTINGS: ReadonlySet<string> = new Set(
  IS_DESKTOP ? TOOL_PAGES.map((item) => item.to) : ["/settings/orchestrators"]
);

const TOOLS_LABEL = "Agents & tools";

const ToolsMenuItem = ({ badge, item }: { badge?: Badge; item: NavItem }) => {
  const { pathname } = useLocation();
  const current = isRowAt(pathname, item.to);
  return (
    <DropdownMenuItem asChild>
      <Link
        aria-current={current ? "page" : undefined}
        className="aria-[current=page]:text-foreground aria-[current=page]:font-medium"
        to={item.to}
      >
        <NavGlyph icon={item.icon} />
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
        {badge ? <NavBadge badge={badge} /> : null}
        {item.goKey && !badge ? (
          <DropdownMenuShortcut>
            G {item.goKey.toUpperCase()}
          </DropdownMenuShortcut>
        ) : null}
      </Link>
    </DropdownMenuItem>
  );
};

/**
 * Desktop app (DESIGN.md 8.3, desktop): one row above the profile opens the
 * agents and the workspace's tools (Orchestrators, Agent roles, Skills,
 * Sessions, Routines, Connections), so the sidebar itself stays Home, Inbox,
 * Tasks, your tasks and your chats. It lights up on any of those pages and
 * shows a live dot while sessions run.
 */
const AgentsToolsEntry = ({ badges }: { badges: Badges }) => {
  const { pathname } = useLocation();
  const { isMobile } = useSidebar();
  const live = badges["/sessions"];
  return (
    <SidebarMenuItem>
      <DropdownMenu>
        <SidebarMenuButton
          asChild
          className={DESKTOP_ROW_CLASS}
          isActive={isToolPage(pathname)}
          tooltip={{ children: TOOLS_LABEL }}
        >
          <DropdownMenuTrigger>
            <Icon icon={ToolboxIcon} />
            <span>{TOOLS_LABEL}</span>
            {live ? <NavBadge badge={live} /> : null}
          </DropdownMenuTrigger>
        </SidebarMenuButton>
        <DropdownMenuContent
          align="end"
          className="w-[230px]"
          side={isMobile ? "top" : "right"}
        >
          {desktopToolSections.map((section, index) => (
            <DropdownMenuGroup key={section.id}>
              {index > 0 ? <DropdownMenuSeparator /> : null}
              <DropdownMenuLabel>{section.label}</DropdownMenuLabel>
              {section.items.map((item) => (
                <ToolsMenuItem
                  badge={badges[item.to]}
                  item={item}
                  key={item.to}
                />
              ))}
            </DropdownMenuGroup>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <RailDot badge={live} />
    </SidebarMenuItem>
  );
};

const SettingsEntry = ({ badge }: { badge?: Badge }) => {
  const { pathname } = useLocation();
  const active = isAt(pathname, "/settings") && !OWN_ROW_SETTINGS.has(pathname);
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

/** Settings as a gear next to the profile, like a native app's footer. */
const SettingsGear = ({ badge }: { badge?: Badge }) => {
  const { pathname } = useLocation();
  const { isMobile } = useSidebar();
  const active = isAt(pathname, "/settings") && !OWN_ROW_SETTINGS.has(pathname);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-current={active ? "page" : undefined}
          asChild
          className={cn(
            "relative shrink-0 group-data-[collapsible=icon]:size-7.5",
            active && "bg-sidebar-accent text-sidebar-accent-foreground"
          )}
          size="icon-sm"
          variant="ghost"
        >
          <Link
            aria-label="Settings"
            to={badge ? CONNECTIONS_PATH : "/settings"}
          >
            <Icon icon={Settings01Icon} />
            {badge ? (
              <span className="bg-red pointer-events-none absolute top-1 right-1 size-1.5 rounded-full" />
            ) : null}
          </Link>
        </Button>
      </TooltipTrigger>
      <TooltipContent side={isMobile ? "top" : "right"}>
        {shortcutTooltip(settingsNav, badge).children}
      </TooltipContent>
    </Tooltip>
  );
};

/**
 * The header's pen. Desktop app: a new chat with Handoff (Home), like the
 * Ctrl/Cmd+N shortcut; tasks start from a chat, Tasks or ⌘K. Web: a new thread.
 */
const NewButton = ({ onNewThread }: { onNewThread: () => void }) => {
  const { isMobile } = useSidebar();
  const mod = useModKey();
  const className = "group-data-[collapsible=icon]:size-7.5";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {IS_DESKTOP ? (
          <Button asChild className={className} size="icon-sm" variant="ghost">
            <Link aria-label="New chat" to="/dashboard">
              <Icon icon={PencilEdit02Icon} />
            </Link>
          </Button>
        ) : (
          <Button
            aria-label="New thread"
            className={className}
            onClick={onNewThread}
            size="icon-sm"
            variant="ghost"
          >
            <Icon icon={PencilEdit02Icon} />
          </Button>
        )}
      </TooltipTrigger>
      <TooltipContent side={isMobile ? "bottom" : "right"}>
        {IS_DESKTOP ? (
          <span className="flex items-center gap-1.5">
            New chat <Kbd>{mod}</Kbd>
            <Kbd>N</Kbd>
          </span>
        ) : (
          <span className="flex items-center gap-1.5">
            New thread <Kbd>C</Kbd>
          </span>
        )}
      </TooltipContent>
    </Tooltip>
  );
};

// DESIGN.md 8.3: header (workspace, search, new), the primary rows, then the
// viewer's tasks and chats; the footer holds the user menu (8.4) and Settings,
// and on desktop the "Agents & tools" menu above them.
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
          <NewButton onNewThread={onNewThread} />
        </div>
      </SidebarHeader>

      <SidebarContent className="scroll-pb-10 scrollbar-none gap-3 pt-1 pb-0">
        <SidebarGroup>
          <SidebarMenu>
            {primaryNav.map((item) => (
              <NavEntry badge={badges[item.to]} item={item} key={item.to} />
            ))}
            {IS_DESKTOP ? null : <MoreEntry badges={badges} />}
          </SidebarMenu>
        </SidebarGroup>
        {IS_DESKTOP ? (
          <>
            <RecentThreads />
            <SidebarChats />
          </>
        ) : (
          <>
            <SidebarChats />
            <RecentThreads />
          </>
        )}
      </SidebarContent>

      {IS_DESKTOP ? (
        <SidebarFooter className="gap-0 px-2 pt-1 pb-2">
          <SidebarMenu>
            <AgentsToolsEntry badges={badges} />
            <UpdateReadyEntry />
          </SidebarMenu>
          <div className="mt-1 flex flex-row items-center gap-0.5 group-data-[collapsible=icon]:flex-col">
            <div className="min-w-0 flex-1 group-data-[collapsible=icon]:flex-none">
              <UserMenu compact onSignOut={onSignOut} user={user} />
            </div>
            <SettingsGear badge={badges["/settings"]} />
          </div>
        </SidebarFooter>
      ) : (
        <SidebarFooter className="border-sidebar-border gap-0 border-t px-2 pt-1.5 pb-2">
          <SidebarMenu>
            <SettingsEntry badge={badges["/settings"]} />
          </SidebarMenu>
          <div className="mt-1">
            <UserMenu onSignOut={onSignOut} user={user} />
          </div>
        </SidebarFooter>
      )}
    </Sidebar>
  );
};
