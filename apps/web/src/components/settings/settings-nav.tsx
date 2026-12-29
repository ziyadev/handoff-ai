import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import {
  Building06Icon,
  CableIcon,
  ChartBarLineIcon,
  Download04Icon,
  FilterHorizontalIcon,
  HandIcon,
  Key01Icon,
  PaintBoardIcon,
  Plug01Icon,
  SecurityCheckIcon,
  Settings01Icon,
  Shield01Icon,
  SmartPhone01Icon,
  SparklesIcon,
  UserIcon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link, redirect, useLocation } from "@tanstack/react-router";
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
import { IS_DESKTOP } from "#/lib/desktop.ts";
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
const webNavGroups: SettingsNavGroup[] = [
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
      {
        label: "AI subscription",
        icon: SparklesIcon,
        to: "/settings/ai-subscription",
      },
      { label: "Usage", icon: ChartBarLineIcon, to: "/settings/usage" },
      { label: "Members", icon: UserMultipleIcon, to: "/settings/members" },
      { label: "Permissions", icon: Shield01Icon, to: "/settings/permissions" },
      { label: "Ask me first", icon: HandIcon, to: "/settings/ask-first" },
    ],
  },
  {
    label: "Advanced",
    items: [
      { label: "API tokens", icon: Key01Icon, to: "/settings/api-tokens" },
      { label: "MCP server", icon: CableIcon, to: "/settings/mcp-server" },
    ],
  },
];

// DESIGN.md 10.5. The desktop app is one person on their own computer: no
// members, roles, workspace address or browser sessions, so its Preferences
// are the app itself, the agents it runs, and the person signed in.
const desktopNavGroups: SettingsNavGroup[] = [
  {
    label: "App",
    items: [
      { label: "General", icon: Settings01Icon, to: "/settings/preferences" },
      { label: "Appearance", icon: PaintBoardIcon, to: "/settings/appearance" },
      {
        label: "About & updates",
        icon: Download04Icon,
        to: "/settings/updates",
      },
      // Handoff on your phone: pair it, see and remove phones.
      { label: "Phone", icon: SmartPhone01Icon, to: "/settings/phone" },
    ],
  },
  {
    label: "Agents",
    items: [
      { label: "Folders & logins", icon: Plug01Icon, to: CONNECTIONS_PATH },
      { label: "Ask me first", icon: HandIcon, to: "/settings/ask-first" },
      {
        label: "AI subscription",
        icon: SparklesIcon,
        to: "/settings/ai-subscription",
      },
      { label: "Usage", icon: ChartBarLineIcon, to: "/settings/usage" },
    ],
  },
  {
    label: "Account",
    items: [{ label: "Profile", icon: UserIcon, to: "/settings/profile" }],
  },
  {
    label: "Advanced",
    items: [
      {
        label: "Connect AI clients",
        icon: CableIcon,
        to: "/settings/mcp-server",
      },
      { label: "API tokens", icon: Key01Icon, to: "/settings/api-tokens" },
    ],
  },
];

export const settingsNavGroups: SettingsNavGroup[] = IS_DESKTOP
  ? desktopNavGroups
  : webNavGroups;

/** Where `/settings` lands: Profile on the web, General in the desktop app. */
export const SETTINGS_HOME: SettingsPath = IS_DESKTOP
  ? "/settings/preferences"
  : "/settings/profile";

/**
 * `beforeLoad` of a web-only settings page (members, permissions, workspace
 * address, browser sessions): the desktop app goes to `to` instead, so old
 * links and menu entries never land on a team or cloud page.
 */
export const webOnlySettingsPage = (to: SettingsPath = SETTINGS_HOME) => {
  if (IS_DESKTOP) {
    throw redirect({ to });
  }
};

export const settingsNavItems: SettingsNavItem[] = settingsNavGroups.flatMap(
  (group) => group.items
);

/** Page title for a settings path (breadcrumbs). */
export const settingsTitle = (pathname: string) =>
  settingsNavItems.find((item) => item.to === pathname)?.label;

const llmModeQuery = convexQuery(api.llmGateway.mode, {});

/** Pages that only exist in some deployments (AI subscription: desktop app). */
const useHidden = (to: SettingsPath) => {
  const { data: mode } = useQuery(llmModeQuery);
  return to === "/settings/ai-subscription" && mode?.gateway !== true;
};

/** Same alert the main sidebar's Settings row shows: a dead Claude login. */
const CLAUDE_ATTENTION = "Claude sign-in needs attention";

// Same row recipe as the main sidebar (ui/sidebar.tsx `SidebarMenuButton`):
// 30px tall, 16px icon, 9px gap, 13.5px/450 label, raised chip when active.
const NavEntry = ({ item }: { item: SettingsNavItem }) => {
  const { pathname } = useLocation();
  const active = pathname === item.to;
  const counts = useNavCounts();
  const isConnections = item.to === CONNECTIONS_PATH;
  const alert = isConnections && counts?.needsReconnect === true;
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
// In the desktop app's Settings window (`inWindow`, DESIGN.md 10.5) it is the
// window's sidebar: titled, tinted, and never a strip.
export const SettingsNav = ({ inWindow = false }: { inWindow?: boolean }) => (
  <nav
    aria-label="Settings"
    className={
      inWindow
        ? "bg-sidebar overflow-y-auto border-r pt-5 pb-4"
        : "bg-background max-nav:scrollbar-none max-nav:flex max-nav:items-center max-nav:gap-1 max-nav:overflow-x-auto max-nav:border-r-0 max-nav:border-b max-nav:px-3 max-nav:py-2 overflow-y-auto border-r pt-8 pb-6"
    }
  >
    {inWindow ? (
      <p className="mb-4 px-4 text-lg font-semibold tracking-[-0.01em]">
        Settings
      </p>
    ) : null}
    {settingsNavGroups.map((group, index) => (
      <SidebarGroup
        className={
          inWindow ? "mt-3.5 first:mt-0" : "max-nav:contents mt-3.5 first:mt-0"
        }
        key={group.label}
      >
        {index > 0 && !inWindow ? (
          <span
            aria-hidden="true"
            className="bg-border max-nav:block mx-1 hidden h-4 w-px shrink-0"
          />
        ) : null}
        <SidebarGroupLabel className={inWindow ? undefined : "max-nav:hidden"}>
          {group.label}
        </SidebarGroupLabel>
        <SidebarMenu className={inWindow ? undefined : "max-nav:contents"}>
          {group.items.map((item) => (
            <NavEntry item={item} key={item.to} />
          ))}
        </SidebarMenu>
      </SidebarGroup>
    ))}
  </nav>
);
