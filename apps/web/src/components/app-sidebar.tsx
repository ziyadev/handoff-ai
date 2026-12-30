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
import type { NavIcon, NavItem } from "#/components/nav-items.ts";
import {
  AI_ACCOUNTS_PATH,
  CONNECTIONS_PATH,
  DESKTOP_ROW_CLASS,
  desktopToolSections,
  isAppIcon,
  primaryNav,
  settingsNav,
  workspaceNav,
} from "#/components/nav-items.ts";
import {
  AppUpdateFooter,
  AppVersionButton,
} from "#/components/sidebar/app-update.tsx";
import { SidebarChats } from "#/components/sidebar/sidebar-chats.tsx";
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
import { artifactIdOfPath, useArtifactPlace } from "#/lib/artifacts.ts";
import { IS_DESKTOP, titleBarProps } from "#/lib/desktop.ts";
import { badgeText } from "#/lib/inbox.ts";
import type { NavCounts } from "#/lib/nav-counts.ts";
import { inboxBadgeOf, useNavCounts } from "#/lib/nav-counts.ts";

interface AppSidebarProps extends UserMenuProps {
  onNewThread: () => void;
  onOpenPalette: () => void;
}

type Badge =
  | { kind: "unread"; value: number }
  | { kind: "count"; value: number }
  | { kind: "live"; value: number }
  /** Tasks waiting on the user (a question, an approval). */
  | { kind: "needsYou"; value: number }
  /** The user must act; `label` says why (screen readers and tooltip). */
  | { kind: "alert"; label: string };

type Badges = Partial<Record<NavItem["to"], Badge>>;

/** Where a dead AI sign-in is fixed: AI accounts in the desktop app. */
const SIGN_IN_FIX_PATH = IS_DESKTOP ? AI_ACCOUNTS_PATH : CONNECTIONS_PATH;
const CLAUDE_ATTENTION = "Claude sign-in needs attention";

const badgeOf = (
  kind: "count" | "live" | "needsYou" | "unread",
  value: number
) => (value > 0 ? { kind, value } : undefined);

/**
 * The rows' badges: Inbox counts what waits on you (open asks and
 * approvals: the same set as Home's "Needs you"), else its unread rows,
 * quietly; open signals; agents working right now; and an alert on
 * Settings only when the Claude login is dead and runs need a new sign-in.
 */
const toBadges = (counts: NavCounts | undefined): Badges => {
  if (!counts) {
    return {};
  }
  return {
    "/inbox": inboxBadgeOf(counts),
    "/signals": badgeOf("count", counts.openSignals),
    "/sessions": badgeOf("live", counts.workingNow),
    "/settings": counts.needsReconnect
      ? { kind: "alert", label: CLAUDE_ATTENTION }
      : undefined,
  };
};

const PILL =
  "bg-brand-strong text-2xs text-brand-foreground ml-auto grid h-4 min-w-4 place-items-center rounded-full px-1 font-semibold tabular-nums";

const NavBadge = ({ badge }: { badge: Badge }) => {
  switch (badge.kind) {
    case "unread":
      return <span className={PILL}>{badgeText(badge.value)}</span>;
    case "needsYou":
      return (
        <span className={PILL}>
          {badgeText(badge.value)}
          <span className="sr-only">
            {badge.value === 1 ? " thing needs you" : " things need you"}
          </span>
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
  needsYou: "bg-brand",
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
const RECORD_PAGES: Partial<Record<NavItem["to"], readonly string[]>> = {
  "/teams": ["/orchestrators", "/agents"],
};

const isRowAt = (pathname: string, to: NavItem["to"]) =>
  isAt(pathname, to) ||
  (RECORD_PAGES[to] ?? []).some((record) => isAt(pathname, record));

/** An app's own page lights up Apps (other things agents made don't). */
const useOnAppPage = (pathname: string): boolean => {
  const { isApp } = useArtifactPlace(artifactIdOfPath(pathname));
  return isApp;
};

// A task's own page (and a deep link to one) lights up Tasks.
const NavEntry = ({ badge, item }: { badge?: Badge; item: NavItem }) => {
  const { pathname } = useLocation();
  const isApps = item.to === "/apps";
  const onAppPage = useOnAppPage(isApps ? pathname : "");
  const active = isRowAt(pathname, item.to) || onAppPage;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        className={DESKTOP_ROW_CLASS}
        isActive={active}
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

const isMorePage = (pathname: string) =>
  workspaceNav.some((item) => isAt(pathname, item.to));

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

/** The pages behind the desktop sidebar's "Tools" menu. */
const TOOL_PAGES: NavItem[] = desktopToolSections.flatMap(
  (section) => section.items
);

const isToolPage = (pathname: string) =>
  TOOL_PAGES.some((item) => isRowAt(pathname, item.to));

/** Settings pages with a row of their own light that row, not Settings. */
const OWN_ROW_SETTINGS: ReadonlySet<string> = new Set(
  IS_DESKTOP ? TOOL_PAGES.map((item) => item.to) : []
);

const TOOLS_LABEL = "Tools";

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
 * workspace's tools (Skills, Routines, Connections, Activity), so the
 * sidebar itself stays Home, Inbox, Tasks, Team and your chats. It lights up on any of those pages and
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
              {desktopToolSections.length > 1 ? (
                <DropdownMenuLabel>{section.label}</DropdownMenuLabel>
              ) : null}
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
        <Link to={badge ? SIGN_IN_FIX_PATH : "/settings"}>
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
            to={badge ? SIGN_IN_FIX_PATH : "/settings"}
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
 * Web: the header's pen starts a new thread. The desktop app has none: the
 * "New chat" row on top of the chats (and Ctrl/Cmd+N) starts a chat.
 */
const NewThreadButton = ({ onNewThread }: { onNewThread: () => void }) => {
  const { isMobile } = useSidebar();
  return (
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
  );
};

// DESIGN.md 8.3: header (workspace, search; web: new thread), the primary rows, then the
// viewer's chats. Chats and tasks are different things: the sidebar lists
// only chats; tasks live on Tasks and in the chat that started them. What
// waits on you is counted on Inbox (nav.counts.needsYou). The footer holds
// the user menu (8.4) and Settings, and on desktop the "Tools" menu above
// them, the app version next to the gear and the "Update ready" card
// above the user row.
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
          {IS_DESKTOP ? null : <NewThreadButton onNewThread={onNewThread} />}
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
        <SidebarChats />
      </SidebarContent>

      {IS_DESKTOP ? (
        <SidebarFooter className="gap-0 px-2 pt-1 pb-2">
          <SidebarMenu>
            <AgentsToolsEntry badges={badges} />
          </SidebarMenu>
          <div className="mt-1">
            <AppUpdateFooter />
          </div>
          <div className="flex flex-row items-center gap-0.5 group-data-[collapsible=icon]:flex-col">
            <div className="min-w-0 flex-1 group-data-[collapsible=icon]:flex-none">
              <UserMenu compact onSignOut={onSignOut} user={user} />
            </div>
            <AppVersionButton />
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
