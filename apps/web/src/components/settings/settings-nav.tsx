import {
  BotIcon,
  Building06Icon,
  CableIcon,
  FilterHorizontalIcon,
  Key01Icon,
  PaintBoardIcon,
  Plug01Icon,
  SecurityCheckIcon,
  Shield01Icon,
  UserIcon,
  UserMultipleIcon,
  WorkflowCircle03Icon,
} from "@hugeicons/core-free-icons";
import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import type { SettingsPath } from "#/components/nav-items.ts";
import { CONNECTIONS_PATH } from "#/components/nav-items.ts";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "#/components/ui/sidebar.tsx";
import { useNavCounts } from "#/lib/nav-counts.ts";

export interface SettingsNavItem {
  icon: AppIcon;
  label: string;
  to: SettingsPath;
}

export interface SettingsNavGroup {
  items: SettingsNavItem[];
  label: string;
}

// DESIGN.md 10.2. Account and Workspace hold what everyone needs; Advanced is
// optional tuning, so it sits last.
export const settingsNavGroups: SettingsNavGroup[] = [
  {
    label: "Account",
    items: [
      { label: "Profile", icon: UserIcon, to: "/settings/profile" },
      {
        label: "Preferences",
        icon: FilterHorizontalIcon,
        to: "/settings/preferences",
      },
      { label: "Appearance", icon: PaintBoardIcon, to: "/settings/appearance" },
      { label: "Security", icon: SecurityCheckIcon, to: "/settings/security" },
    ],
  },
  {
    label: "Workspace",
    items: [
      { label: "General", icon: Building06Icon, to: "/settings/workspace" },
      { label: "Connections", icon: Plug01Icon, to: CONNECTIONS_PATH },
      { label: "Members", icon: UserMultipleIcon, to: "/settings/members" },
      { label: "Permissions", icon: Shield01Icon, to: "/settings/permissions" },
    ],
  },
  {
    label: "Advanced",
    items: [
      {
        label: "Orchestrators",
        icon: WorkflowCircle03Icon,
        to: "/settings/orchestrators",
      },
      { label: "Agent roles", icon: BotIcon, to: "/settings/agent-roles" },
      { label: "API tokens", icon: Key01Icon, to: "/settings/api-tokens" },
      { label: "MCP server", icon: CableIcon, to: "/settings/mcp-server" },
    ],
  },
];

export const settingsNavItems: SettingsNavItem[] = settingsNavGroups.flatMap(
  (group) => group.items
);

/** Page title for a settings path (breadcrumbs). */
export const settingsTitle = (pathname: string) =>
  settingsNavItems.find((item) => item.to === pathname)?.label;

/** Same alert the main sidebar's Settings row shows: a dead Claude login. */
const CLAUDE_ATTENTION = "Claude sign-in needs attention";

/** Connections' own detail pages: opening one keeps Connections selected. */
const CONNECTION_PAGES = new Set<string>([
  CONNECTIONS_PATH,
  "/settings/harnesses",
  "/settings/mcps",
  "/settings/repositories",
]);

const isActive = (to: SettingsPath, pathname: string) =>
  to === CONNECTIONS_PATH ? CONNECTION_PAGES.has(pathname) : pathname === to;

// Same row recipe as the main sidebar (ui/sidebar.tsx `SidebarMenuButton`):
// 30px tall, 16px icon, 9px gap, 13.5px/450 label, raised chip when active.
const NavEntry = ({ item }: { item: SettingsNavItem }) => {
  const { pathname } = useLocation();
  const active = isActive(item.to, pathname);
  const counts = useNavCounts();
  const isConnections = item.to === CONNECTIONS_PATH;
  const alert = isConnections && counts?.needsReconnect === true;
  const linkRef = useRef<HTMLAnchorElement>(null);
  // In the mobile strip the active tab can sit off-screen; bring it in view.
  useEffect(() => {
    if (active) {
      linkRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
    }
  }, [active]);
  return (
    <SidebarMenuItem className="max-nav:shrink-0">
      <SidebarMenuButton asChild isActive={active}>
        <Link
          aria-current={active ? "page" : undefined}
          className="max-nav:w-auto"
          ref={linkRef}
          to={item.to}
        >
          <Icon icon={item.icon} />
          <span>{item.label}</span>
          {alert ? (
            <span
              className="bg-red ml-auto size-1.5 shrink-0 rounded-full"
              title={CLAUDE_ATTENTION}
            >
              <span className="sr-only">{CLAUDE_ATTENTION}</span>
            </span>
          ) : null}
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
};

// DESIGN.md 10.1: a 220px inner nav column that reuses the sidebar group and
// row recipes (eyebrow h-6, 1px row gap, 14px between groups). Its top padding
// matches the body's `pt-8`, so the first eyebrow sits on the page h1's line.
// Below 900px it becomes a horizontal scroll strip with the eyebrows hidden.
export const SettingsNav = () => (
  <nav
    aria-label="Settings"
    className="bg-background max-nav:scrollbar-none max-nav:flex max-nav:items-center max-nav:gap-1 max-nav:overflow-x-auto max-nav:border-r-0 max-nav:border-b max-nav:px-3 max-nav:py-2 overflow-y-auto border-r pt-8 pb-6"
  >
    {settingsNavGroups.map((group, index) => (
      <SidebarGroup
        className="max-nav:contents mt-3.5 first:mt-0"
        key={group.label}
      >
        {index > 0 ? (
          <span
            aria-hidden="true"
            className="bg-border max-nav:block mx-1 hidden h-4 w-px shrink-0"
          />
        ) : null}
        <SidebarGroupLabel className="max-nav:hidden">
          {group.label}
        </SidebarGroupLabel>
        <SidebarMenu className="max-nav:contents">
          {group.items.map((item) => (
            <NavEntry item={item} key={item.to} />
          ))}
        </SidebarMenu>
      </SidebarGroup>
    ))}
  </nav>
);
