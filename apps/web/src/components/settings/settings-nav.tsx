import { Link, useLocation } from "@tanstack/react-router";
import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import {
  Building2Icon,
  PaletteIcon,
  ShieldCheckIcon,
  ShieldIcon,
  SlidersHorizontalIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react";
import type { SettingsPath } from "#/components/nav-items.ts";

export interface SettingsNavItem {
  icon: LucideIcon;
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
        icon: SlidersHorizontalIcon,
        to: "/settings/preferences",
      },
      { label: "Appearance", icon: PaletteIcon, to: "/settings/appearance" },
      { label: "Security", icon: ShieldCheckIcon, to: "/settings/security" },
    ],
  },
  {
    label: "Workspace",
    items: [
      { label: "General", icon: Building2Icon, to: "/settings/workspace" },
      { label: "Members", icon: UsersIcon, to: "/settings/members" },
      { label: "Permissions", icon: ShieldIcon, to: "/settings/permissions" },
    ],
  },
];

export const settingsNavItems: SettingsNavItem[] = settingsNavGroups.flatMap(
  (group) => group.items
);

/** Page title for a settings path (breadcrumbs). */
export const settingsTitle = (pathname: string) =>
  settingsNavItems.find((item) => item.to === pathname)?.label;

const NavEntry = ({ item }: { item: SettingsNavItem }) => {
  const { pathname } = useLocation();
  const active = pathname === item.to;
  return (
    <Link
      aria-current={active ? "page" : undefined}
      className={cn(
        "text-fg-2 hover:bg-surface-3 hover:text-foreground max-nav:w-auto max-nav:shrink-0 [&>svg]:text-fg-4 hover:[&>svg]:text-fg-2 flex h-7.5 w-full items-center gap-[9px] rounded-md px-2 text-base font-[450] transition-colors [&>svg]:size-[15px] [&>svg]:shrink-0",
        active &&
          "bg-background text-foreground dark:bg-surface-3 [&>svg]:text-fg-2 font-medium shadow-[0_1px_2px_rgba(0,0,0,.05),0_0_0_1px_var(--border)] dark:shadow-none"
      )}
      to={item.to}
    >
      <item.icon />
      <span>{item.label}</span>
    </Link>
  );
};

// DESIGN.md 10.1: 220px inner nav column; a horizontal strip below 900px.
export const SettingsNav = () => (
  <nav
    aria-label="Settings"
    className="bg-background max-nav:scrollbar-none max-nav:flex max-nav:gap-1 max-nav:overflow-x-auto max-nav:border-r-0 max-nav:border-b max-nav:px-3 max-nav:py-2 overflow-y-auto border-r px-2.5 py-5"
  >
    {settingsNavGroups.map((group) => (
      <div className="max-nav:contents" key={group.label}>
        <div className="text-2xs text-fg-3 max-nav:hidden px-2 pt-3.5 pb-1 font-semibold tracking-[0.06em] uppercase first:pt-0">
          {group.label}
        </div>
        {group.items.map((item) => (
          <NavEntry item={item} key={item.to} />
        ))}
      </div>
    ))}
  </nav>
);
