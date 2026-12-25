import {
  ArrowRight01Icon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  Search01Icon,
  Settings01Icon,
} from "@hugeicons/core-free-icons";
import { Link, useLocation } from "@tanstack/react-router";
import { cn } from "cn";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { NavIcon, NavItem, NavSection } from "#/components/nav-items.ts";
import {
  CONNECTIONS_PATH,
  DESKTOP_ROW_CLASS,
  desktopNavSections,
  isAppIcon,
  primaryNav,
  settingsNav,
  workspaceNav,
} from "#/components/nav-items.ts";
import { useRecentThreads } from "#/components/sidebar/recent-context.tsx";
import { RecentThreads } from "#/components/sidebar/recent-threads.tsx";
import { SidebarChats } from "#/components/sidebar/sidebar-chats.tsx";
import { UpdateReadyEntry } from "#/components/sidebar/update-ready-entry.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Collapse } from "#/components/ui/collapse.tsx";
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
    flattenSections(sections).some((row) => row.key === activeKey);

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

/** Settings pages with a row of their own light that row, not Settings. */
const OWN_ROW_SETTINGS: ReadonlySet<string> = new Set(
  IS_DESKTOP
    ? desktopNavSections.flatMap((section) =>
        section.items.map((item) => item.to)
      )
    : ["/settings/orchestrators"]
);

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

const CLOSED_SECTIONS_KEY = "handoff:sidebar-closed-sections";
const sectionListeners = new Set<() => void>();

const readClosedSections = () => {
  try {
    return localStorage.getItem(CLOSED_SECTIONS_KEY) ?? "[]";
  } catch {
    return "[]";
  }
};

const subscribeSections = (listener: () => void) => {
  sectionListeners.add(listener);
  return () => {
    sectionListeners.delete(listener);
  };
};

const parseClosed = (raw: string): string[] => {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value)
      ? value.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
};

/** Which sidebar groups are folded, remembered on this computer. */
const useClosedSections = () => {
  const raw = useSyncExternalStore(
    subscribeSections,
    readClosedSections,
    () => "[]"
  );
  const closed = useMemo(() => new Set(parseClosed(raw)), [raw]);
  const toggle = useCallback((id: string) => {
    const next = new Set(parseClosed(readClosedSections()));
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    try {
      localStorage.setItem(CLOSED_SECTIONS_KEY, JSON.stringify([...next]));
    } catch {
      // Private storage: the group still folds until the next launch.
    }
    for (const listener of sectionListeners) {
      listener();
    }
  }, []);
  return { closed, toggle };
};

const SectionGroup = ({
  badges,
  closed,
  onToggle,
  section,
}: {
  badges: Badges;
  closed: boolean;
  onToggle: (id: string) => void;
  section: NavSection;
}) => {
  const { isMobile, state } = useSidebar();
  // The rail has no labels to unfold a group with: every row shows.
  const open = !closed || (state === "collapsed" && !isMobile);
  const toggle = useCallback(() => onToggle(section.id), [onToggle, section]);
  return (
    <SidebarGroup>
      <SidebarGroupLabel asChild>
        <button
          aria-expanded={open}
          className="hover:text-fg-2 group/section w-full gap-1 text-left"
          onClick={toggle}
          type="button"
        >
          {section.label}
          <Icon
            className={cn(
              "text-fg-4 size-3! opacity-0 transition-[transform,opacity] group-hover/section:opacity-100 group-focus-visible/section:opacity-100",
              open && "rotate-90",
              !open && "opacity-100"
            )}
            icon={ArrowRight01Icon}
          />
        </button>
      </SidebarGroupLabel>
      <Collapse open={open}>
        <SidebarMenu>
          {section.items.map((item) => (
            <NavEntry badge={badges[item.to]} item={item} key={item.to} />
          ))}
        </SidebarMenu>
      </Collapse>
    </SidebarGroup>
  );
};

/** Desktop app: every destination is a row, in labelled groups. */
const DesktopSections = ({ badges }: { badges: Badges }) => {
  const { closed, toggle } = useClosedSections();
  return (
    <>
      {desktopNavSections.map((section) => (
        <SectionGroup
          badges={badges}
          closed={closed.has(section.id)}
          key={section.id}
          onToggle={toggle}
          section={section}
        />
      ))}
    </>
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
            {IS_DESKTOP ? null : <MoreEntry badges={badges} />}
          </SidebarMenu>
        </SidebarGroup>
        {IS_DESKTOP ? <SidebarChats /> : null}
        {IS_DESKTOP ? <DesktopSections badges={badges} /> : null}
        <RecentThreads />
      </SidebarContent>

      {IS_DESKTOP ? (
        <SidebarFooter className="gap-0 px-2 pt-1 pb-2">
          <SidebarMenu>
            <UpdateReadyEntry />
          </SidebarMenu>
          <div className="flex flex-row items-center gap-0.5 group-data-[collapsible=icon]:flex-col">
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
