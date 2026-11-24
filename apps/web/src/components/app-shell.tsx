import {
  Add01Icon,
  ArrowDown01Icon,
  BotIcon,
  ComputerTerminal01Icon,
  FolderGitIcon,
  InboxIcon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  Search01Icon,
  UserCircleIcon,
  WorkflowCircle03Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AppSidebar } from "#/components/app-sidebar.tsx";
import { CommandPalette } from "#/components/command-palette.tsx";
import { ConnectionBar } from "#/components/connection-bar.tsx";
import { InboxBell } from "#/components/inbox/inbox-bell.tsx";
import { KeyboardShortcutsDialog } from "#/components/keyboard-shortcuts-dialog.tsx";
import type { AppPath } from "#/components/nav-items.ts";
import { pageTitle } from "#/components/nav-items.ts";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { ThemeToggle } from "#/components/theme-toggle.tsx";
import { ThreadPeekProvider } from "#/components/thread/thread-peek.tsx";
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
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Kbd, ShortcutHintsProvider } from "#/components/ui/kbd.tsx";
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
import { useDateFormatSync } from "#/lib/format-date.ts";
import { usePreferences } from "#/lib/preferences.ts";
import { useRoutineName } from "#/lib/routines.ts";
import { isLive, useSessionDetail } from "#/lib/sessions.ts";
import {
  useAgentRoles,
  useOrchestratorBySlug,
  useOrchestrators,
} from "#/lib/team.ts";
import { NEW_ROLE_ID } from "#/lib/team-types.ts";
import { keyFromParam, workspaceSessionsQuery } from "#/lib/threads.ts";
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
// get a "Threads" crumb and the thread key; a session workspace gets
// "Threads / HND-88 / Fixer", the thread crumb linking back to the thread.
const THREAD_PATH = /^\/threads\/(?<id>[^/]+)/u;
const SESSION_PATH = /^\/sessions\/(?<id>[^/]+)/u;
// An orchestrator page gets "Orchestrators / Security" (the list lives in Settings).
const ORCHESTRATOR_PATH = /^\/orchestrators\/(?<slug>[^/]+)/u;
// An agent role's page gets "Orchestrators / Security / Fixer".
const AGENT_PATH = /^\/agents\/(?<slug>[^/]+)/u;
// A routine's page gets "Routines / Weekly dependency audit".
const ROUTINE_PATH = /^\/routines\/(?<id>[^/]+)/u;

const crumbTitle = (pathname: string, threadId: string | undefined) => {
  if (threadId !== undefined) {
    return keyFromParam(threadId) ?? "Not found";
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
  const { session: sessionDetail } = useSessionDetail(sessionId);
  const session = sessionDetail ?? undefined;
  const orchestratorSlug = ORCHESTRATOR_PATH.exec(pathname)?.groups?.slug;
  const { orchestrator, isPending: orchestratorPending } =
    useOrchestratorBySlug(orchestratorSlug ?? "");
  const inOrchestrator = orchestratorSlug !== undefined;
  const roleSlug = AGENT_PATH.exec(pathname)?.groups?.slug;
  const inRole = roleSlug !== undefined;
  const { roles, isPending: rolesPending } = useAgentRoles();
  const role = roles.find((item) => item.slug === roleSlug);
  const roleName = role?.name;
  const { orchestrators } = useOrchestrators();
  const roleOwner = orchestrators.find(
    (item) => item._id === role?.orchestratorId
  );
  const routineId = ROUTINE_PATH.exec(pathname)?.groups?.id;
  const inRoutine = routineId !== undefined;
  const { name: routineName, isPending: routinePending } =
    useRoutineName(routineId);
  let title = session?.agent ?? crumbTitle(pathname, threadId);
  if (inOrchestrator) {
    title = orchestratorCrumb(orchestrator?.name, orchestratorPending);
  } else if (inRole) {
    title = orchestratorCrumb(roleName, rolesPending);
  } else if (inRoutine) {
    title = orchestratorCrumb(routineName, routinePending);
  }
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
        {inOrchestrator || inRole ? (
          <>
            <BreadcrumbItem className="max-sm:hidden">
              {inRole ? (
                <BreadcrumbLink asChild>
                  <Link to="/settings/orchestrators">Orchestrators</Link>
                </BreadcrumbLink>
              ) : (
                <span className="text-fg-3">Orchestrators</span>
              )}
            </BreadcrumbItem>
            <BreadcrumbSeparator className="max-sm:hidden" />
          </>
        ) : null}
        {inRole && roleOwner ? (
          <>
            <BreadcrumbItem className="max-sm:hidden">
              <BreadcrumbLink asChild>
                <Link
                  params={{ orchestratorId: roleOwner.slug }}
                  to="/orchestrators/$orchestratorId"
                >
                  {roleOwner.name}
                </Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="max-sm:hidden" />
          </>
        ) : null}
        {inRoutine ? (
          <>
            <BreadcrumbItem className="max-sm:hidden">
              <BreadcrumbLink asChild>
                <Link to="/routines">Routines</Link>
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
          {inOrchestrator && orchestrator ? (
            <OrchestratorAvatar
              icon={orchestrator.icon}
              isLead={orchestrator.isLead}
              size={16}
            />
          ) : null}
          <BreadcrumbPage>{title}</BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
};

// Each item opens a page's own create flow through its search param, gated
// by the same capability as that page's button.
const NewMenu = ({ onNewThread }: { onNewThread: () => void }) => {
  const canManageTeam = useCan("agent:manage");
  const canManageRepos = useCan("integration:manage");
  const hasMore = canManageTeam || canManageRepos;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button className="max-sm:hidden" size="sm" variant="secondary">
          <Icon icon={Add01Icon} />
          New
          <Icon className="text-fg-4 size-3!" icon={ArrowDown01Icon} />
        </Button>
      </DropdownMenuTrigger>
      {/* Don't hand focus back to the trigger: the item moves it to the page. */}
      <DropdownMenuContent align="end" onCloseAutoFocus={preventFocus}>
        <DropdownMenuItem onSelect={onNewThread}>
          <Icon icon={PencilEdit02Icon} />
          Thread
          <DropdownMenuShortcut>
            <Kbd>C</Kbd>
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        {hasMore ? <DropdownMenuSeparator /> : null}
        {canManageTeam ? (
          <DropdownMenuGroup>
            <DropdownMenuItem asChild>
              <Link search={{ new: true }} to="/settings/orchestrators">
                <Icon icon={WorkflowCircle03Icon} />
                Orchestrator
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link search={{ role: NEW_ROLE_ID }} to="/settings/agent-roles">
                <Icon icon={BotIcon} />
                Agent role
              </Link>
            </DropdownMenuItem>
          </DropdownMenuGroup>
        ) : null}
        {canManageRepos ? (
          <DropdownMenuItem asChild>
            <Link search={{ add: true }} to="/settings/repositories">
              <Icon icon={FolderGitIcon} />
              Repositories
            </Link>
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const preventFocus = (event: Event) => event.preventDefault();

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
      <Icon className="text-fg-4 size-3.5" icon={Search01Icon} />
      <span className="flex-1 text-left">Search…</span>
      <Kbd>⌘K</Kbd>
    </button>
    <Button
      aria-label="Open command palette"
      className="wide:hidden"
      onClick={onOpenPalette}
      size="icon"
      variant="ghost"
    >
      <Icon className="size-4" icon={Search01Icon} />
    </Button>
    <InboxBell />
    <NewMenu onNewThread={onNewThread} />
    <ThemeToggle />
  </header>
);

const mobileTabs: {
  icon: AppIcon;
  label: string;
  live?: boolean;
  to: AppPath;
}[] = [
  { label: "Inbox", icon: InboxIcon, to: "/inbox" },
  { label: "My threads", icon: UserCircleIcon, to: "/my-threads" },
  {
    label: "Sessions",
    icon: ComputerTerminal01Icon,
    to: "/sessions",
    live: true,
  },
  { label: "Agents", icon: BotIcon, to: "/settings/agent-roles" },
];

// DESIGN.md 4.2 / 8.8: bottom tab bar below 640px; "More" opens the drawer.
const MobileTabBar = () => {
  const { pathname } = useLocation();
  const { setOpenMobile } = useSidebar();
  // Same live count as the sidebar's Sessions badge.
  const { data: sessions } = useQuery(workspaceSessionsQuery);
  const hasLiveSessions = (sessions ?? []).some((session) =>
    isLive(session.state)
  );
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
            <Icon className="size-4" icon={tab.icon} />
            {tab.live === true && hasLiveSessions ? (
              <span className="bg-primary ring-background absolute -top-0.5 -right-1 size-[7px] rounded-full ring-2" />
            ) : null}
          </span>
          {tab.label}
        </Link>
      ))}
      <button className={itemClass} onClick={openMore} type="button">
        <Icon icon={MoreHorizontalIcon} />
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
  // Date and time style and shortcut hints follow Settings > Preferences.
  useDateFormatSync();
  const { showShortcutHints } = usePreferences().preferences;

  // The sidebar help popover asks for the shortcuts dialog through an event so
  // it does not need the shell's state threaded through every row.
  useEffect(() => {
    window.addEventListener("handoff:open-shortcuts", openShortcuts);
    return () =>
      window.removeEventListener("handoff:open-shortcuts", openShortcuts);
  }, [openShortcuts]);

  return (
    <ShortcutHintsProvider visible={showShortcutHints}>
      <ThreadPeekProvider>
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
            <ConnectionBar />
            <div className="nav:[scrollbar-gutter:stable] min-h-0 flex-1 overflow-auto">
              {children}
            </div>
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
      </ThreadPeekProvider>
    </ShortcutHintsProvider>
  );
};
