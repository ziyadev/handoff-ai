import { Link, useLocation } from "@tanstack/react-router";
import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import {
  BookOpenIcon,
  ChartNoAxesColumnIcon,
  ChevronRightIcon,
  CircleHelpIcon,
  EllipsisIcon,
  FolderIcon,
  FolderKanbanIcon,
  FolderPlusIcon,
  GaugeIcon,
  GitBranchIcon,
  HistoryIcon,
  InboxIcon,
  KeyboardIcon,
  LayersIcon,
  LifeBuoyIcon,
  MessageSquareHeartIcon,
  MessagesSquareIcon,
  PlugIcon,
  PlusIcon,
  RadioIcon,
  SearchIcon,
  ServerIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  SquarePenIcon,
  UserPlusIcon,
  UsersIcon,
  UsersRoundIcon,
  WorkflowIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useState } from "react";
import { AgentAvatar, EntityTile } from "#/components/entity-avatars.tsx";
import type { NavItem } from "#/components/nav-items.ts";
import {
  homeNav,
  notBuiltYet,
  primaryNav,
  workspaceNav,
} from "#/components/nav-items.ts";
import { StatusIcon } from "#/components/status-icon.tsx";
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
import { Progress } from "#/components/ui/progress.tsx";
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
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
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
import type { Favorite, MockAgent, MockTeam } from "#/lib/mock-data.ts";
import {
  agents,
  changelogTeaser,
  counts,
  favorites,
  harnessHue,
  teams,
  usage,
} from "#/lib/mock-data.ts";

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

const moreItems: { icon: LucideIcon; label: string }[] = [
  { label: "Members", icon: UsersIcon },
  { label: "Automations", icon: WorkflowIcon },
  { label: "Repositories", icon: GitBranchIcon },
  { label: "Machines", icon: ServerIcon },
  { label: "Integrations", icon: PlugIcon },
  { label: "Analytics", icon: ChartNoAxesColumnIcon },
];

// Rows inside the More / Help popovers. Without `onClick` the row is a
// placeholder that toasts its label.
const PopoverRow = ({
  icon: Icon,
  label,
  onClick,
  trailing,
}: {
  icon: LucideIcon;
  label: string;
  onClick?: () => void;
  trailing?: ReactNode;
}) => {
  const placeholder = useCallback(() => notBuiltYet(label), [label]);
  return (
    <button
      className="hover:bg-surface-2 [&>svg]:text-fg-2 flex min-h-7.5 w-full items-center gap-[9px] rounded-md px-2 text-left text-base [&>svg]:size-4"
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
          <PopoverRow icon={item.icon} key={item.label} label={item.label} />
        ))}
        <div className="bg-divider -mx-1 my-1 h-px" />
        <PopoverRow icon={SlidersHorizontalIcon} label="Customize sidebar…" />
      </PopoverContent>
    </Popover>
  </SidebarMenuItem>
);

const FavoriteGlyph = ({ favorite }: { favorite: Favorite }) => {
  switch (favorite.kind) {
    case "thread":
      return <StatusIcon status={favorite.status} />;
    case "project":
      return (
        <EntityTile color={favorite.color} label={favorite.title} size={16} />
      );
    case "view":
      return <LayersIcon />;
    default:
      return <FolderIcon />;
  }
};

const favoriteMeta = (favorite: Favorite) => {
  if (favorite.kind === "thread") {
    return <span className="font-mono text-[11px]">{favorite.key}</span>;
  }
  if (favorite.kind === "folder") {
    return favorite.count;
  }
  return null;
};

const FavoriteEntry = ({ favorite }: { favorite: Favorite }) => {
  const remove = useCallback(
    () => notBuiltYet(`Remove ${favorite.title} from favorites`),
    [favorite.title]
  );
  const open = useCallback(() => notBuiltYet(favorite.title), [favorite.title]);

  return (
    <SidebarMenuItem className="group/fav">
      <SidebarMenuButton onClick={open} tooltip={favorite.title}>
        <FavoriteGlyph favorite={favorite} />
        <span>{favorite.title}</span>
        <span className="text-2xs text-fg-3 ml-auto tabular-nums group-hover/fav:hidden">
          {favoriteMeta(favorite)}
        </span>
      </SidebarMenuButton>
      <button
        aria-label={`Remove ${favorite.title} from favorites`}
        className="text-fg-3 hover:bg-surface-3 hover:text-foreground absolute top-1 right-1 hidden size-[22px] place-items-center rounded-xs group-hover/fav:grid group-data-[collapsible=icon]:group-hover/fav:hidden"
        onClick={remove}
        type="button"
      >
        <XIcon className="size-3.5" />
      </button>
    </SidebarMenuItem>
  );
};

const AgentEntry = ({ agent }: { agent: MockAgent }) => {
  const hue = harnessHue[agent.harness];
  const trailing =
    agent.unread === undefined ? (
      <span className="text-2xs text-fg-3 ml-auto tabular-nums">
        {agent.liveRuns ?? ""}
      </span>
    ) : (
      <span className="bg-primary text-2xs text-primary-foreground ml-auto grid h-4 min-w-4 place-items-center rounded-full px-1 font-semibold tabular-nums">
        {agent.unread}
      </span>
    );

  return (
    <Collapsible asChild defaultOpen={agent.status === "running"}>
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>
          <SidebarMenuButton tooltip={`${agent.name} · ${agent.harness}`}>
            <AgentAvatar hue={hue} status={agent.status} />
            <span>{agent.name}</span>
            {trailing}
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarMenuSub>
            {agent.threads.map((thread) => (
              <SidebarMenuSubItem key={thread.key}>
                <SidebarMenuSubButton asChild>
                  <Link to="/threads">
                    <StatusIcon status={thread.status} />
                    <span>{thread.title}</span>
                    <span className="text-2xs text-fg-3 ml-auto">
                      {thread.time}
                    </span>
                  </Link>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            ))}
            <SidebarMenuSubItem>
              <SidebarMenuSubButton asChild className="text-fg-3">
                <Link to="/agents">
                  <span>Show all ({agent.totalThreads})</span>
                </Link>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
};

const teamChildren: { icon: LucideIcon; label: string; to: NavItem["to"] }[] = [
  { label: "Triage", icon: InboxIcon, to: "/inbox" },
  { label: "Threads", icon: MessagesSquareIcon, to: "/threads" },
  { label: "Projects", icon: FolderKanbanIcon, to: "/projects" },
  { label: "Runs", icon: HistoryIcon, to: "/runs" },
  { label: "Views", icon: LayersIcon, to: "/views" },
];

const TeamEntry = ({ team }: { team: MockTeam }) => (
  <Collapsible asChild defaultOpen={team.defaultOpen}>
    <SidebarMenuItem>
      <CollapsibleTrigger asChild>
        <SidebarMenuButton className="group/team" tooltip={team.name}>
          <EntityTile color={team.color} label={team.name} />
          <span>{team.name}</span>
          <ChevronRightIcon className="text-fg-4 ml-auto size-3! transition-transform group-data-[state=open]/team:rotate-90" />
        </SidebarMenuButton>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <SidebarMenuSub>
          {teamChildren.map((child) => (
            <SidebarMenuSubItem key={child.label}>
              <SidebarMenuSubButton asChild>
                <Link to={child.to}>
                  <child.icon />
                  <span>{child.label}</span>
                  {child.label === "Triage" && team.triage > 0 && (
                    <span className="text-2xs text-fg-3 ml-auto tabular-nums">
                      {team.triage}
                    </span>
                  )}
                </Link>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
        </SidebarMenuSub>
      </CollapsibleContent>
    </SidebarMenuItem>
  </Collapsible>
);

const RING_RADIUS = 8;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const USAGE_WARN = 80;
const USAGE_DANGER = 95;

// DESIGN.md 8.3: primary fill, amber at >= 80%, red at >= 95%.
const usageFill = (percent: number) => {
  if (percent >= USAGE_DANGER) {
    return "bg-red";
  }
  if (percent >= USAGE_WARN) {
    return "bg-amber";
  }
  return "bg-primary";
};

// DESIGN.md 8.3 footer item 1. Collapsed: a 20px ring with a tooltip.
const UsageMeter = () => {
  const percent = Math.round((usage.minutesUsed / usage.minutesTotal) * 100);
  const fill = usageFill(percent);
  const open = useCallback(() => notBuiltYet("Usage settings"), []);
  const summary = `${usage.minutesUsed.toLocaleString()} / ${usage.minutesTotal.toLocaleString()} agent minutes`;

  return (
    <>
      <button
        className="bg-background hover:border-border-strong mx-0.5 mb-1.5 flex w-[calc(100%-4px)] flex-col gap-1.5 rounded-lg border px-2.5 py-2 text-left transition-colors group-data-[collapsible=icon]:hidden"
        onClick={open}
        type="button"
      >
        <span className="text-fg-2 flex items-center gap-1.5 text-xs">
          <GaugeIcon className="text-fg-4 size-3.5" />
          Agent minutes
          <span className="text-fg-3 ml-auto tabular-nums">
            {usage.minutesUsed.toLocaleString()} /{" "}
            {usage.minutesTotal.toLocaleString()}
          </span>
        </span>
        <Progress
          aria-label={summary}
          className="h-1.5 rounded-[3px]"
          indicatorClassName={fill}
          value={percent}
        />
        <span className="text-2xs text-fg-3 flex items-center">
          {usage.plan} · {usage.daysLeft} days left
          <span className="text-primary ml-auto font-medium">Upgrade</span>
        </span>
      </button>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            aria-label={summary}
            className="hover:bg-sidebar-accent mx-auto mb-1.5 hidden size-7.5 place-items-center rounded-md group-data-[collapsible=icon]:grid"
            onClick={open}
            type="button"
          >
            <svg className="size-5 -rotate-90" role="img" viewBox="0 0 20 20">
              <title>{summary}</title>
              <circle
                className="stroke-surface-3"
                cx="10"
                cy="10"
                fill="none"
                r={RING_RADIUS}
                strokeWidth="3"
              />
              <circle
                className="stroke-primary"
                cx="10"
                cy="10"
                fill="none"
                r={RING_RADIUS}
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={RING_CIRCUMFERENCE * (1 - percent / 100)}
                strokeLinecap="round"
                strokeWidth="3"
              />
            </svg>
          </button>
        </TooltipTrigger>
        <TooltipContent side="right">{summary}</TooltipContent>
      </Tooltip>
    </>
  );
};

const helpItems: { icon: LucideIcon; keys?: string; label: string }[] = [
  { label: "Docs", icon: BookOpenIcon },
  { label: "Keyboard shortcuts", icon: KeyboardIcon, keys: "?" },
  { label: "What's new", icon: SparklesIcon },
  { label: "Status page", icon: RadioIcon },
  { label: "Contact support", icon: LifeBuoyIcon },
  { label: "Send feedback", icon: MessageSquareHeartIcon },
  { label: "Join community", icon: UsersRoundIcon },
];

const HelpEntry = ({ onOpenShortcuts }: { onOpenShortcuts: () => void }) => (
  <SidebarMenuItem>
    <Popover>
      <PopoverTrigger asChild>
        <SidebarMenuButton tooltip="Help & docs">
          <CircleHelpIcon />
          <span>Help & docs</span>
        </SidebarMenuButton>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[220px]" side="top">
        {helpItems.map((item) => (
          <PopoverRow
            icon={item.icon}
            key={item.label}
            label={item.label}
            onClick={
              item.label === "Keyboard shortcuts" ? onOpenShortcuts : undefined
            }
            trailing={item.keys ? <Kbd>{item.keys}</Kbd> : undefined}
          />
        ))}
      </PopoverContent>
    </Popover>
  </SidebarMenuItem>
);

const openWhatsNew = () => notBuiltYet("What's new");

const WhatsNewEntry = () => {
  const [dismissed, setDismissed] = useState(false);
  const dismiss = useCallback(() => setDismissed(true), []);
  if (dismissed) {
    return null;
  }
  return (
    <SidebarMenuItem className="group/new">
      <SidebarMenuButton
        onClick={openWhatsNew}
        tooltip={{ children: changelogTeaser }}
      >
        <SparklesIcon />
        <span>What's new</span>
        <span className="bg-primary ml-auto size-1.5 rounded-full group-hover/new:hidden" />
      </SidebarMenuButton>
      <button
        aria-label="Dismiss what's new"
        className="text-fg-3 hover:bg-surface-3 hover:text-foreground absolute top-1 right-1 hidden size-[22px] place-items-center rounded-xs group-hover/new:grid group-data-[collapsible=icon]:group-hover/new:hidden"
        onClick={dismiss}
        type="button"
      >
        <XIcon className="size-3.5" />
      </button>
    </SidebarMenuItem>
  );
};

const openKeyboardShortcuts = () => {
  window.dispatchEvent(new CustomEvent("handoff:open-shortcuts"));
};

// DESIGN.md 8.3: header, primary nav, Workspace / Favorites / Agents / Teams
// groups, footer with usage meter, help rows and the user menu (8.4).
export const AppSidebar = ({
  user,
  onSignOut,
  onOpenPalette,
  onNewThread,
}: AppSidebarProps) => {
  const { isMobile } = useSidebar();
  const createFavorite = useCallback(() => notBuiltYet("Add favorite"), []);
  const createFolder = useCallback(() => notBuiltYet("New folder"), []);
  const createAgent = useCallback(() => notBuiltYet("Create agent"), []);
  const createTeam = useCallback(() => notBuiltYet("Create team"), []);
  const invite = useCallback(() => notBuiltYet("Invite people"), []);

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

        {favorites.length > 0 && (
          <CollapsibleGroup
            actions={[
              {
                label: "New folder",
                icon: FolderPlusIcon,
                onClick: createFolder,
              },
              {
                label: "Add favorite",
                icon: PlusIcon,
                onClick: createFavorite,
              },
            ]}
            label="Favorites"
          >
            <SidebarMenu>
              {favorites.map((favorite) => (
                <FavoriteEntry favorite={favorite} key={favorite.id} />
              ))}
            </SidebarMenu>
          </CollapsibleGroup>
        )}

        <CollapsibleGroup
          actions={[
            { label: "Create agent", icon: PlusIcon, onClick: createAgent },
          ]}
          label="Agents"
        >
          <SidebarMenu>
            {agents.map((agent) => (
              <AgentEntry agent={agent} key={agent.id} />
            ))}
          </SidebarMenu>
        </CollapsibleGroup>

        <CollapsibleGroup
          actions={[
            { label: "Create team", icon: PlusIcon, onClick: createTeam },
          ]}
          label="Teams"
        >
          <SidebarMenu>
            {teams.map((team) => (
              <TeamEntry key={team.id} team={team} />
            ))}
          </SidebarMenu>
        </CollapsibleGroup>
      </SidebarContent>

      <SidebarFooter className="border-sidebar-border gap-0 border-t px-2 pt-1.5 pb-2">
        <UsageMeter />
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton onClick={invite} tooltip="Invite people">
              <UserPlusIcon />
              <span>Invite people</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <HelpEntry onOpenShortcuts={openKeyboardShortcuts} />
          <WhatsNewEntry />
        </SidebarMenu>
        <div className="mt-1">
          <UserMenu onSignOut={onSignOut} user={user} />
        </div>
      </SidebarFooter>
    </Sidebar>
  );
};
