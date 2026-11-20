import { Link, useLocation } from "@tanstack/react-router";
import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import {
  ChartNoAxesColumnIcon,
  ChevronRightIcon,
  EllipsisIcon,
  GitBranchIcon,
  PlugIcon,
  SearchIcon,
  ServerIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  SquarePenIcon,
  UsersIcon,
  WorkflowIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCallback } from "react";
import type { NavItem } from "#/components/nav-items.ts";
import {
  homeNav,
  notBuiltYet,
  primaryNav,
  settingsNav,
  workspaceNav,
} from "#/components/nav-items.ts";
import { Button } from "#/components/ui/button.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "#/components/ui/collapsible.tsx";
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
import { counts } from "#/lib/mock-data.ts";

interface AppSidebarProps extends UserMenuProps {
  onNewThread: () => void;
  onOpenPalette: () => void;
}

type Badge =
  | { kind: "unread"; value: number }
  | { kind: "count"; value: number }
  | { kind: "live"; value: number }
  | { kind: "alert" };

const badgeFor: Partial<Record<NavItem["to"], Badge>> = {
  "/inbox": { kind: "unread", value: counts.inbox },
  "/my-threads": { kind: "count", value: counts.myThreads },
  "/review": { kind: "unread", value: counts.needsReview },
  "/runs": { kind: "live", value: counts.activeRuns },
  "/agents": { kind: "count", value: counts.onlineAgents },
  "/harnesses": counts.harnessDisconnected ? { kind: "alert" } : undefined,
};

const NavBadge = ({ badge }: { badge: Badge }) => {
  switch (badge.kind) {
    case "unread":
      return (
        <span className="bg-primary text-2xs text-primary-foreground ml-auto grid h-4 min-w-4 place-items-center rounded-full px-1 font-semibold tabular-nums">
          {badge.value}
        </span>
      );
    case "count":
      return (
        <span className="text-2xs text-fg-3 ml-auto tabular-nums">
          {badge.value}
        </span>
      );
    case "live":
      return (
        <span className="text-2xs text-fg-3 ml-auto flex items-center gap-1.5 tabular-nums">
          {badge.value > 0 && (
            <span className="bg-st-progress size-1.5 animate-pulse rounded-full" />
          )}
          {badge.value}
        </span>
      );
    default:
      return <span className="bg-red ml-auto size-1.5 rounded-full" />;
  }
};

const railDotColor: Record<Badge["kind"], string> = {
  unread: "bg-primary",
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

const shortcutTooltip = (item: NavItem) => ({
  children: (
    <span className="flex items-center gap-1.5">
      {item.label}
      {item.goKey ? (
        <>
          <Kbd>G</Kbd>
          <Kbd>{item.goKey.toUpperCase()}</Kbd>
        </>
      ) : null}
    </span>
  ),
});

const NavEntry = ({ item }: { item: NavItem }) => {
  const { pathname } = useLocation();
  const badge = badgeFor[item.to];

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={pathname === item.to}
        tooltip={shortcutTooltip(item)}
      >
        <Link to={item.to}>
          <item.icon />
          <span>{item.label}</span>
          {badge ? <NavBadge badge={badge} /> : null}
        </Link>
      </SidebarMenuButton>
      <RailDot badge={badge} />
    </SidebarMenuItem>
  );
};

interface GroupAction {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
}

interface CollapsibleGroupProps {
  actions?: GroupAction[];
  children: ReactNode;
  defaultOpen?: boolean;
  label: string;
}

// DESIGN.md 8.3: collapsible eyebrow with a rotating chevron and hover actions.
// In the rail, the label hides and the group becomes a border-t separator.
const CollapsibleGroup = ({
  label,
  actions,
  defaultOpen = true,
  children,
}: CollapsibleGroupProps) => (
  <Collapsible className="group/sg" defaultOpen={defaultOpen}>
    <SidebarGroup className="group-data-[collapsible=icon]:border-sidebar-border mt-3.5 group-data-[collapsible=icon]:mt-2.5 group-data-[collapsible=icon]:border-t group-data-[collapsible=icon]:pt-2.5">
      <div className="flex items-center">
        <SidebarGroupLabel asChild className="hover:text-fg-2 flex-1 gap-1">
          <CollapsibleTrigger>
            {label}
            <ChevronRightIcon className="text-fg-4 size-3! opacity-0 transition-[opacity,transform] group-hover/sg:opacity-100 group-data-[state=open]/sg:rotate-90" />
          </CollapsibleTrigger>
        </SidebarGroupLabel>
        {actions?.map((action) => (
          <Tooltip key={action.label}>
            <TooltipTrigger asChild>
              <Button
                aria-label={action.label}
                className="text-fg-3 opacity-0 group-hover/sg:opacity-100 group-data-[collapsible=icon]:hidden focus-visible:opacity-100"
                onClick={action.onClick}
                size="icon-xs"
                variant="ghost"
              >
                <action.icon />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">{action.label}</TooltipContent>
          </Tooltip>
        ))}
      </div>
      <CollapsibleContent className="group-data-[collapsible=icon]:block!">
        {children}
      </CollapsibleContent>
    </SidebarGroup>
  </Collapsible>
);

const moreItems: { icon: LucideIcon; label: string; to?: NavItem["to"] }[] = [
  { label: "Members", icon: UsersIcon, to: "/settings/members" },
  { label: "Automations", icon: WorkflowIcon },
  { label: "Repositories", icon: GitBranchIcon },
  { label: "Machines", icon: ServerIcon },
  { label: "Integrations", icon: PlugIcon },
  { label: "Analytics", icon: ChartNoAxesColumnIcon },
];

const popoverRowClass =
  "hover:bg-surface-2 [&>svg]:text-fg-2 flex min-h-7.5 w-full items-center gap-[9px] rounded-md px-2 text-left text-base [&>svg]:size-4";

// Rows inside the More popover. With `to` the row is a link; without
// `onClick` it is a placeholder that toasts its label.
const PopoverRow = ({
  icon: Icon,
  label,
  onClick,
  to,
  trailing,
}: {
  icon: LucideIcon;
  label: string;
  onClick?: () => void;
  to?: NavItem["to"];
  trailing?: ReactNode;
}) => {
  const placeholder = useCallback(() => notBuiltYet(label), [label]);
  if (to) {
    return (
      <Link className={popoverRowClass} to={to}>
        <Icon />
        <span className="flex-1">{label}</span>
        {trailing}
      </Link>
    );
  }
  return (
    <button
      className={popoverRowClass}
      onClick={onClick ?? placeholder}
      type="button"
    >
      <Icon />
      <span className="flex-1">{label}</span>
      {trailing}
    </button>
  );
};

const MoreEntry = () => (
  <SidebarMenuItem>
    <Popover>
      <PopoverTrigger asChild>
        <SidebarMenuButton tooltip="More">
          <EllipsisIcon />
          <span>More</span>
        </SidebarMenuButton>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[220px]" side="right">
        {moreItems.map((item) => (
          <PopoverRow
            icon={item.icon}
            key={item.label}
            label={item.label}
            to={item.to}
          />
        ))}
        <div className="bg-divider -mx-1 my-1 h-px" />
        <PopoverRow icon={SlidersHorizontalIcon} label="Customize sidebar…" />
      </PopoverContent>
    </Popover>
  </SidebarMenuItem>
);

const SettingsEntry = () => {
  const { pathname } = useLocation();
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={pathname === "/settings" || pathname.startsWith("/settings/")}
        tooltip={shortcutTooltip(settingsNav)}
      >
        <Link to="/settings">
          <SettingsIcon />
          <span>Settings</span>
          <span className="text-fg-4 ml-auto flex items-center gap-1 group-data-[collapsible=icon]:hidden">
            <Kbd>G</Kbd>
            <Kbd>S</Kbd>
          </span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
};

// DESIGN.md 8.3: header, primary nav, Workspace group, footer with Settings
// and the user menu (8.4).
export const AppSidebar = ({
  user,
  onSignOut,
  onOpenPalette,
  onNewThread,
}: AppSidebarProps) => {
  const { isMobile } = useSidebar();

  return (
    <Sidebar className="select-none" collapsible="icon">
      <SidebarHeader className="gap-1 p-2 pb-1">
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
                <SearchIcon />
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
                <SquarePenIcon />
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

      <SidebarContent className="scrollbar-none gap-0 pt-1 pb-3">
        <SidebarGroup>
          <SidebarMenu>
            <NavEntry item={homeNav} />
            {primaryNav.map((item) => (
              <NavEntry item={item} key={item.to} />
            ))}
          </SidebarMenu>
        </SidebarGroup>

        <CollapsibleGroup label="Workspace">
          <SidebarMenu>
            {workspaceNav.map((item) => (
              <NavEntry item={item} key={item.to} />
            ))}
            <MoreEntry />
          </SidebarMenu>
        </CollapsibleGroup>
      </SidebarContent>

      <SidebarFooter className="border-sidebar-border gap-0 border-t px-2 pt-1.5 pb-2">
        <SidebarMenu>
          <SettingsEntry />
        </SidebarMenu>
        <div className="mt-1">
          <UserMenu onSignOut={onSignOut} user={user} />
        </div>
      </SidebarFooter>
    </Sidebar>
  );
};
