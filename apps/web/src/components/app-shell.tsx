import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import {
  ActivityIcon,
  BellIcon,
  BotIcon,
  ChevronDownIcon,
  CircleUserIcon,
  EllipsisIcon,
  FolderKanbanIcon,
  InboxIcon,
  LayersIcon,
  PlusIcon,
  SearchIcon,
  SquarePenIcon,
  WorkflowIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AppSidebar } from "#/components/app-sidebar.tsx";
import { CommandPalette } from "#/components/command-palette.tsx";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import { KeyboardShortcutsDialog } from "#/components/keyboard-shortcuts-dialog.tsx";
import type { AppPath } from "#/components/nav-items.ts";
import { notBuiltYet, pageTitle } from "#/components/nav-items.ts";
import { RunRow } from "#/components/run-row.tsx";
import { ThemeToggle } from "#/components/theme-toggle.tsx";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "#/components/ui/breadcrumb.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "#/components/ui/sidebar.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type { UserMenuProps } from "#/components/user-menu.tsx";
import { useShellShortcuts } from "#/hooks/use-go-shortcuts.ts";
import { useAppearance } from "#/lib/appearance.ts";
import { counts, liveRuns, notifications } from "#/lib/mock-data.ts";
import { sessionById } from "#/lib/mock-sessions.ts";
import { threadFixture } from "#/lib/mock-thread-details/index.ts";
import { useOrchestratorBySlug } from "#/lib/team.ts";
import { useActiveWorkspace, useCan } from "#/lib/workspace.ts";

interface AppShellProps extends UserMenuProps {
  children: ReactNode;
}

interface ShellActions {
  onNewThread: () => void;
  onOpenPalette: () => void;
  onOpenShortcuts: () => void;
}

const ShellHotkeys = ({
  onNewThread,
  onOpenPalette,
  onOpenShortcuts,
}: ShellActions) => {
  const { toggleSidebar } = useSidebar();
  useShellShortcuts({
    onNewThread,
    onOpenPalette,
    onOpenShortcuts,
    onToggleSidebar: toggleSidebar,
  });
  return null;
};

const isAppPath = (pathname: string): pathname is AppPath =>
  pathname in pageTitle;

// DESIGN.md 8.6: crumbs start on the gutter; below 640px only the page shows.
// Settings sub-pages get a "Settings" crumb (DESIGN.md 10.1); thread pages
// get a "Threads" crumb and the (mock) thread key; a session workspace gets
// "Threads / HND-88 / Fixer", the thread crumb linking back to the thread.
const THREAD_PATH = /^\/threads\/(?<id>[^/]+)/u;
const SESSION_PATH = /^\/sessions\/(?<id>[^/]+)/u;
// An orchestrator detail page gets "Orchestrators / Security".
const ORCHESTRATOR_PATH = /^\/orchestrators\/(?<slug>[^/]+)/u;

const crumbTitle = (pathname: string, threadId: string | undefined) => {
  if (threadId !== undefined) {
    return threadFixture(threadId)?.detail.key ?? "Not found";
  }
  return isAppPath(pathname) ? pageTitle[pathname] : "Home";
};

// Neutral placeholder while the Convex query loads; "Not found" only once it
// resolved with no match.
const orchestratorCrumb = (name: string | undefined, isPending: boolean) => {
  if (isPending) {
    return "…";
  }
  return name ?? "Not found";
};

const TopBreadcrumbs = () => {
  const { pathname } = useLocation();
  const inSettings = pathname.startsWith("/settings/");
  const threadId = THREAD_PATH.exec(pathname)?.groups?.id;
  const inThread = threadId !== undefined;
  const sessionId = SESSION_PATH.exec(pathname)?.groups?.id;
  const session = sessionId ? sessionById(sessionId) : undefined;
  const orchestratorSlug = ORCHESTRATOR_PATH.exec(pathname)?.groups?.slug;
  const { orchestrator, isPending: orchestratorPending } =
    useOrchestratorBySlug(orchestratorSlug ?? "");
  const inOrchestrator = orchestratorSlug !== undefined;
  const title =
    session?.agent ??
    (inOrchestrator
      ? orchestratorCrumb(orchestrator?.name, orchestratorPending)
      : crumbTitle(pathname, threadId));
  const { workspace } = useActiveWorkspace();

  return (
    <Breadcrumb className="min-w-0 flex-1">
      <BreadcrumbList>
        <BreadcrumbItem className="max-sm:hidden">
          <BreadcrumbLink asChild>
            <Link to="/dashboard">{workspace?.name ?? "Workspace"}</Link>
          </BreadcrumbLink>
        </BreadcrumbItem>
        <BreadcrumbSeparator className="max-sm:hidden" />
        {inSettings ? (
          <>
            <BreadcrumbItem className="max-sm:hidden">
              <BreadcrumbLink asChild>
                <Link to="/settings/profile">Settings</Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="max-sm:hidden" />
          </>
        ) : null}
        {inOrchestrator ? (
          <>
            <BreadcrumbItem className="max-sm:hidden">
              <BreadcrumbLink asChild>
                <Link to="/orchestrators">Orchestrators</Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="max-sm:hidden" />
          </>
        ) : null}
        {inThread || session ? (
          <>
            <BreadcrumbItem className="max-sm:hidden">
              <BreadcrumbLink asChild>
                <Link to="/threads">Threads</Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="max-sm:hidden" />
          </>
        ) : null}
        {session ? (
          <>
            <BreadcrumbItem className="max-sm:hidden">
              <BreadcrumbLink asChild>
                <Link
                  params={{ threadId: session.thread.id }}
                  to="/threads/$threadId"
                >
                  {session.thread.key}
                </Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="max-sm:hidden" />
          </>
        ) : null}
        <BreadcrumbItem>
          <BreadcrumbPage>{title}</BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
};

const markAllRead = () => notBuiltYet("Mark all read");
const newProject = () => notBuiltYet("New project");
const newAgent = () => notBuiltYet("New agent");
const newView = () => notBuiltYet("New view");
const newAutomation = () => notBuiltYet("New automation");

const RunActivity = () => {
  const running = liveRuns.filter((run) => run.state === "running").length;
  const queued = liveRuns.filter((run) => run.state === "queued").length;
  const failed = liveRuns.filter((run) => run.state === "failed").length;

  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              aria-label={`${counts.activeRuns} active runs`}
              className="gap-2 px-2 max-sm:hidden"
              size="sm"
              variant="ghost"
            >
              <ActivityIcon />
              <span className="tabular-nums">{counts.activeRuns}</span>
              <span className="bg-surface-3 flex h-1.5 w-9 gap-0.5 overflow-hidden rounded-full">
                <span className="bg-st-progress" style={{ flex: running }} />
                <span className="bg-st-todo" style={{ flex: queued }} />
                <span className="bg-red" style={{ flex: failed }} />
              </span>
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">Run activity</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-[360px] p-0">
        <div className="border-divider flex items-center gap-2 border-b px-3.5 py-2.5">
          <span className="text-base font-semibold">Live runs</span>
          <span className="text-fg-3 text-xs tabular-nums">
            {running} running · {queued} queued · {failed} failed
          </span>
        </div>
        <ul className="flex flex-col py-1">
          {liveRuns.map((run) => (
            <RunRow key={run.id} run={run} />
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
};

const NotificationsBell = () => {
  const unread = notifications.filter((item) => item.unread).length;

  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              aria-label={`Notifications, ${unread} unread`}
              className="relative"
              size="icon"
              variant="ghost"
            >
              <BellIcon className="size-4" />
              {unread > 0 && (
                <span className="bg-primary ring-background absolute top-1.5 right-1.5 size-1.5 rounded-full ring-2" />
              )}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">Notifications</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-[360px] p-0">
        <div className="border-divider flex items-center gap-2 border-b px-3.5 py-2.5">
          <span className="text-base font-semibold">Inbox</span>
          <span className="text-fg-3 text-xs tabular-nums">
            {unread} unread
          </span>
          <Button
            className="ml-auto"
            onClick={markAllRead}
            size="xs"
            variant="ghost"
          >
            Mark all read
          </Button>
        </div>
        <ul className="flex flex-col">
          {notifications.map((item) => (
            <li
              className={cn(
                "border-divider hover:bg-surface-2 flex items-start gap-3 border-t px-3.5 py-[11px] first:border-t-0",
                item.unread &&
                  "bg-[color-mix(in_srgb,var(--brand)_3.5%,transparent)]"
              )}
              key={item.id}
            >
              <UserAvatar color={item.color} name={item.initials} size={22} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm">
                  <span className="truncate font-medium">{item.title}</span>
                  <span className="text-fg-3 ml-auto shrink-0 text-xs">
                    {item.time}
                  </span>
                </div>
                <p className="text-fg-2 line-clamp-2 text-sm">{item.body}</p>
              </div>
              {item.unread ? (
                <span className="bg-primary mt-1.5 size-1.5 shrink-0 rounded-full" />
              ) : null}
            </li>
          ))}
        </ul>
        <div className="border-divider border-t px-3.5 py-2">
          <Button asChild className="w-full" size="sm" variant="ghost">
            <Link to="/inbox">Open inbox</Link>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
};

const NewMenu = ({ onNewThread }: { onNewThread: () => void }) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button className="max-sm:hidden" size="sm" variant="secondary">
        <PlusIcon />
        New
        <ChevronDownIcon className="text-fg-4 size-3!" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuGroup>
        <DropdownMenuItem onSelect={onNewThread}>
          <SquarePenIcon />
          Thread
          <DropdownMenuShortcut>
            <Kbd>C</Kbd>
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={newProject}>
          <FolderKanbanIcon />
          Project
          <DropdownMenuShortcut>
            <Kbd>P</Kbd>
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={newAgent}>
          <BotIcon />
          Agent
          <DropdownMenuShortcut>
            <Kbd>A</Kbd>
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={newView}>
          <LayersIcon />
          View
          <DropdownMenuShortcut>
            <Kbd>V</Kbd>
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={newAutomation}>
          <WorkflowIcon />
          Automation
        </DropdownMenuItem>
      </DropdownMenuGroup>
    </DropdownMenuContent>
  </DropdownMenu>
);

const TopBar = ({
  onNewThread,
  onOpenPalette,
}: Omit<ShellActions, "onOpenShortcuts">) => (
  <header className="bg-background max-nav:pl-4 relative z-[5] flex h-[46px] shrink-0 items-center gap-1.5 border-b pr-3 pl-6 max-sm:h-[50px]">
    <Tooltip>
      <TooltipTrigger asChild>
        <SidebarTrigger className="-ml-1.5" />
      </TooltipTrigger>
      <TooltipContent side="bottom">
        <span className="flex items-center gap-1.5">
          Toggle sidebar <Kbd>[</Kbd>
        </span>
      </TooltipContent>
    </Tooltip>
    <TopBreadcrumbs />
    <button
      aria-label="Open command palette"
      className="bg-sunken text-fg-3 hover:border-border-strong max-wide:hidden flex h-6.5 w-[220px] items-center gap-2 rounded-md border px-2 text-sm transition-colors"
      onClick={onOpenPalette}
      type="button"
    >
      <SearchIcon className="text-fg-4 size-3.5" />
      <span className="flex-1 text-left">Search…</span>
      <kbd>⌘K</kbd>
    </button>
    <Button
      aria-label="Open command palette"
      className="wide:hidden"
      onClick={onOpenPalette}
      size="icon"
      variant="ghost"
    >
      <SearchIcon className="size-4" />
    </Button>
    <RunActivity />
    <NotificationsBell />
    <NewMenu onNewThread={onNewThread} />
    <ThemeToggle />
  </header>
);

const mobileTabs: {
  icon: typeof InboxIcon;
  label: string;
  live?: boolean;
  to: AppPath;
}[] = [
  { label: "Inbox", icon: InboxIcon, to: "/inbox" },
  { label: "My threads", icon: CircleUserIcon, to: "/my-threads" },
  { label: "Sessions", icon: ActivityIcon, to: "/sessions", live: true },
  { label: "Agents", icon: BotIcon, to: "/agents" },
];

// DESIGN.md 4.2 / 8.8: bottom tab bar below 640px; "More" opens the drawer.
const MobileTabBar = () => {
  const { pathname } = useLocation();
  const { setOpenMobile } = useSidebar();
  const openMore = useCallback(() => setOpenMobile(true), [setOpenMobile]);
  const itemClass =
    "flex min-h-12 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] text-fg-3 [&>svg]:size-4";

  return (
    <nav
      aria-label="Primary"
      className="bg-background fixed inset-x-0 bottom-0 z-[5] flex border-t sm:hidden"
    >
      {mobileTabs.map((tab) => (
        <Link
          className={cn(itemClass, pathname === tab.to && "text-foreground")}
          key={tab.to}
          to={tab.to}
        >
          <span className="relative">
            <tab.icon className="size-4" />
            {tab.live && counts.activeRuns > 0 && (
              <span className="bg-primary ring-background absolute -top-0.5 -right-1 size-[7px] rounded-full ring-2" />
            )}
          </span>
          {tab.label}
        </Link>
      ))}
      <button className={itemClass} onClick={openMore} type="button">
        <EllipsisIcon />
        More
      </button>
    </nav>
  );
};

// DESIGN.md 4.1 / 8.x: 252px sidebar (52px rail), 46px top bar, content region.
export const AppShell = ({ user, onSignOut, children }: AppShellProps) => {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const openShortcuts = useCallback(() => setShortcutsOpen(true), []);
  // Gated by the role's thread:create capability (Settings > Permissions).
  const canCreateThread = useCan("thread:create");
  const navigate = useNavigate();
  // There is one composer in the app: Home's hero (DESIGN.md 12). `C`, the
  // + New menu, the sidebar and the palette all go there and focus it.
  const newThread = useCallback(() => {
    if (canCreateThread) {
      navigate({ to: "/dashboard", search: { compose: 1 } });
    } else {
      toast.error("Your role in this workspace can't create threads.");
    }
  }, [canCreateThread, navigate]);
  // Keeps the stored accent / density applied app-wide (Settings > Appearance).
  useAppearance();

  // The sidebar help popover asks for the shortcuts dialog through an event so
  // it does not need the shell's state threaded through every row.
  useEffect(() => {
    window.addEventListener("handoff:open-shortcuts", openShortcuts);
    return () =>
      window.removeEventListener("handoff:open-shortcuts", openShortcuts);
  }, [openShortcuts]);

  return (
    <SidebarProvider className="h-dvh min-h-0">
      <ShellHotkeys
        onNewThread={newThread}
        onOpenPalette={openPalette}
        onOpenShortcuts={openShortcuts}
      />
      <AppSidebar
        onNewThread={newThread}
        onOpenPalette={openPalette}
        onSignOut={onSignOut}
        user={user}
      />
      <SidebarInset className="min-h-0 min-w-0">
        <TopBar onNewThread={newThread} onOpenPalette={openPalette} />
        <div className="min-h-0 flex-1 overflow-auto">{children}</div>
        <MobileTabBar />
      </SidebarInset>
      <CommandPalette
        onNewThread={newThread}
        onOpenChange={setPaletteOpen}
        onOpenShortcuts={openShortcuts}
        open={paletteOpen}
      />
      <KeyboardShortcutsDialog
        onOpenChange={setShortcutsOpen}
        open={shortcutsOpen}
      />
    </SidebarProvider>
  );
};
