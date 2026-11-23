import {
  Building06Icon,
  CableIcon,
  FilterHorizontalIcon,
  Key01Icon,
  PaintBoardIcon,
  SecurityCheckIcon,
  Shield01Icon,
  UserIcon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons";
import { Link, useLocation } from "@tanstack/react-router";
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

// DESIGN.md 10.2: Account + Workspace groups (Billing intentionally omitted).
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
];

export const settingsNavItems: SettingsNavItem[] = settingsNavGroups.flatMap(
  (group) => group.items
);

/** Page title for a settings path (breadcrumbs). */
export const settingsTitle = (pathname: string) =>
  settingsNavItems.find((item) => item.to === pathname)?.label;

// Same row recipe as the main sidebar (ui/sidebar.tsx `SidebarMenuButton`):
// 30px tall, 16px icon, 9px gap, 13.5px/450 label, raised chip when active.
const NavEntry = ({ item }: { item: SettingsNavItem }) => {
  const { pathname } = useLocation();
  const active = pathname === item.to;
  return (
    <SidebarMenuItem className="max-nav:shrink-0">
      <SidebarMenuButton asChild isActive={active}>
        <Link
          aria-current={active ? "page" : undefined}
          className="max-nav:w-auto"
          to={item.to}
        >
          <Icon icon={item.icon} />
          <span>{item.label}</span>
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
    {settingsNavGroups.map((group) => (
      <SidebarGroup
        className="max-nav:contents mt-3.5 first:mt-0"
        key={group.label}
      >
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
