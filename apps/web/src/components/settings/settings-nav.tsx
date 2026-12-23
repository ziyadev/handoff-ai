import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import {
  BotIcon,
  Building06Icon,
  CableIcon,
  ChipIcon,
  FilterHorizontalIcon,
  FolderGitIcon,
  Key01Icon,
  PaintBoardIcon,
  Plug01Icon,
  SecurityCheckIcon,
  Shield01Icon,
  SparklesIcon,
  UserIcon,
  UserMultipleIcon,
  WorkflowCircle03Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import type { SettingsPath } from "#/components/nav-items.ts";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "#/components/ui/sidebar.tsx";

export interface SettingsNavItem {
  icon: AppIcon;
  label: string;
  to: SettingsPath;
}

export interface SettingsNavGroup {
  items: SettingsNavItem[];
  label: string;
}

// DESIGN.md 10.2: Account + Workspace groups (Billing intentionally omitted),
// plus Connections: the coding agents and repositories threads run on.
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
      { label: "Members", icon: UserMultipleIcon, to: "/settings/members" },
      { label: "Permissions", icon: Shield01Icon, to: "/settings/permissions" },
      { label: "API tokens", icon: Key01Icon, to: "/settings/api-tokens" },
      { label: "MCP server", icon: CableIcon, to: "/settings/mcp-server" },
    ],
  },
  {
    label: "Agents",
    items: [
      {
        label: "Orchestrators",
        icon: WorkflowCircle03Icon,
        to: "/settings/orchestrators",
      },
      { label: "Agent roles", icon: BotIcon, to: "/settings/agent-roles" },
      { label: "MCPs", icon: Plug01Icon, to: "/settings/mcps" },
    ],
  },
  {
    label: "Connections",
    items: [
      { label: "Harnesses", icon: ChipIcon, to: "/settings/harnesses" },
      {
        label: "AI subscription",
        icon: SparklesIcon,
        to: "/settings/ai-subscription",
      },
      {
        label: "Repositories",
        icon: FolderGitIcon,
        to: "/settings/repositories",
      },
    ],
  },
];

export const settingsNavItems: SettingsNavItem[] = settingsNavGroups.flatMap(
  (group) => group.items
);

/** Page title for a settings path (breadcrumbs). */
export const settingsTitle = (pathname: string) =>
  settingsNavItems.find((item) => item.to === pathname)?.label;

const claudeConnectionQuery = convexQuery(api.harnesses.claudeConnection, {});
const llmModeQuery = convexQuery(api.llmGateway.mode, {});

/** Pages that only exist in some deployments (AI subscription: desktop app). */
const useHidden = (to: SettingsPath) => {
  const { data: mode } = useQuery(llmModeQuery);
  return to === "/settings/ai-subscription" && mode?.gateway !== true;
};

/** Same alert the main sidebar's Settings row shows: a dead Claude login. */
const CLAUDE_ATTENTION = "Claude sign-in needs attention";

const useNeedsAttention = (to: SettingsPath) => {
  const { data: claude } = useQuery(claudeConnectionQuery);
  return to === "/settings/harnesses" && claude?.needsReconnect === true;
};

// Same row recipe as the main sidebar (ui/sidebar.tsx `SidebarMenuButton`):
// 30px tall, 16px icon, 9px gap, 13.5px/450 label, raised chip when active.
const NavEntry = ({ item }: { item: SettingsNavItem }) => {
  const { pathname } = useLocation();
  const active = pathname === item.to;
  const alert = useNeedsAttention(item.to);
  const hidden = useHidden(item.to);
  const linkRef = useRef<HTMLAnchorElement>(null);
  // In the mobile strip the active tab can sit off-screen; bring it in view.
  useEffect(() => {
    if (active) {
      linkRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
    }
  }, [active]);
  if (hidden) {
    return null;
  }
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
