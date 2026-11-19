import { Link, useLocation } from "@tanstack/react-router";
import { ChevronsUpDownIcon } from "lucide-react";
import { useCallback } from "react";
import type { NavItem } from "#/components/nav-items.ts";
import {
  footerNav,
  notBuiltYet,
  primaryNav,
  workspaceNav,
} from "#/components/nav-items.ts";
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
} from "#/components/ui/sidebar.tsx";

const openWorkspaceSwitcher = () => notBuiltYet("Workspace switcher");

const NavEntry = ({ item }: { item: NavItem }) => {
  const { pathname } = useLocation();
  const handlePlaceholder = useCallback(
    () => notBuiltYet(item.label),
    [item.label]
  );

  if (item.to) {
    return (
      <SidebarMenuButton
        asChild
        isActive={pathname === item.to}
        tooltip={item.label}
      >
        <Link to={item.to}>
          <item.icon />
          <span>{item.label}</span>
        </Link>
      </SidebarMenuButton>
    );
  }

  return (
    <SidebarMenuButton onClick={handlePlaceholder} tooltip={item.label}>
      <item.icon />
      <span>{item.label}</span>
    </SidebarMenuButton>
  );
};

const NavMenu = ({ items }: { items: NavItem[] }) => (
  <SidebarMenu>
    {items.map((item) => (
      <SidebarMenuItem key={item.label}>
        <NavEntry item={item} />
      </SidebarMenuItem>
    ))}
  </SidebarMenu>
);

// DESIGN.md 4.1 / 5.5: workspace switcher, primary nav, WORKSPACE group,
// footer with settings. Items without a route are placeholders.
export const AppSidebar = () => (
  <Sidebar className="select-none" collapsible="icon">
    <SidebarHeader className="p-2 pb-1">
      <button
        className="hover:bg-surface-3 flex w-full items-center gap-2 rounded-md px-1.5 py-[5px] text-left transition-colors group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
        onClick={openWorkspaceSwitcher}
        type="button"
      >
        <span className="bg-foreground text-fg-inv grid size-[22px] shrink-0 place-items-center rounded-md text-[11px] font-semibold">
          H
        </span>
        <span className="text-foreground flex-1 truncate text-base font-semibold group-data-[collapsible=icon]:hidden">
          Handoff AI
        </span>
        <ChevronsUpDownIcon className="text-fg-4 size-3.5 group-data-[collapsible=icon]:hidden" />
      </button>
    </SidebarHeader>
    <SidebarContent className="scrollbar-none gap-0 pt-1 pb-3">
      <SidebarGroup>
        <NavMenu items={primaryNav} />
      </SidebarGroup>
      <SidebarGroup className="mt-3.5">
        <SidebarGroupLabel>Workspace</SidebarGroupLabel>
        <NavMenu items={workspaceNav} />
      </SidebarGroup>
    </SidebarContent>
    <SidebarFooter className="border-sidebar-border border-t px-2 pt-1.5 pb-2">
      <NavMenu items={footerNav} />
    </SidebarFooter>
  </Sidebar>
);
