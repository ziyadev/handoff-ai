import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Folder01Icon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  Plug01Icon,
  RepeatIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import {
  Link,
  useHydrated,
  useLocation,
  useNavigate,
} from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AppSidebar } from "#/components/app-sidebar.tsx";
import { ArtifactPanel } from "#/components/artifacts/artifact-panel.tsx";
import { ArtifactPanelProvider } from "#/components/artifacts/artifact-panel-context.tsx";
import { ConnectionBar } from "#/components/connection-bar.tsx";
import { InboxBell } from "#/components/inbox/inbox-bell.tsx";
import type { AppPath } from "#/components/nav-items.ts";
import {
  CONNECTIONS_PATH,
  isAppIcon,
  pageTitle,
  primaryNav,
} from "#/components/nav-items.ts";
import { PhoneTabBar } from "#/components/phone/phone-tab-bar.tsx";
import { QuickActionBridge } from "#/components/quick-prompt/quick-action-bridge.tsx";
import { RouteProgress } from "#/components/route-progress.tsx";
import {
  RecentThreadsProvider,
  useRecentThreads,
} from "#/components/sidebar/recent-context.tsx";
import { AgentPeekHost } from "#/components/team/peek/agent-peek-host.tsx";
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
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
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
import { useAppHistory } from "#/hooks/use-app-history.ts";
import { useShellShortcuts } from "#/hooks/use-go-shortcuts.ts";
import { useAppearance } from "#/lib/appearance.ts";
import type { ArtifactId } from "#/lib/artifacts.ts";
import { artifactIdOfPath, useArtifactPlace } from "#/lib/artifacts.ts";
import { IS_DESKTOP, titleBarProps } from "#/lib/desktop.ts";
import { useDateFormatSync } from "#/lib/format-date.ts";
import { useReconcileConnections } from "#/lib/harnesses.ts";
import { useNavCounts } from "#/lib/nav-counts.ts";
import { isPhoneCompanion } from "#/lib/phone.ts";
import { usePreferences } from "#/lib/preferences.ts";
import { useRoutineName } from "#/lib/routines.ts";
import { useSessionDetail } from "#/lib/sessions.ts";
import {
  useAgentRoles,
  useOrchestratorBySlug,
  useOrchestrators,
} from "#/lib/team.ts";
import { keyFromParam } from "#/lib/threads.ts";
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
  const { step } = useRecentThreads();
  useShellShortcuts({
    onNewThread,
    onOpenPalette,
    onOpenShortcuts,
    onStepThread: step,
    onToggleSidebar: toggleSidebar,
  });
  return null;
};

const isAppPath = (pathname: string): pathname is AppPath =>
  pathname in pageTitle;

// DESIGN.md 8.6: crumbs start on the gutter; below 640px only the page shows.
// Settings sub-pages get a "Settings" crumb (DESIGN.md 10.1); thread pages
// get a "Tasks" crumb and the thread key; a session workspace gets
// "Tasks / HND-88 / Fixer", the thread crumb linking back to the thread.
const THREAD_PATH = /^\/threads\/(?<id>[^/]+)/u;
const SESSION_PATH = /^\/sessions\/(?<id>[^/]+)/u;
// An orchestrator page gets "Orchestrators / Security" (the list lives in Settings).
const ORCHESTRATOR_PATH = /^\/orchestrators\/(?<slug>[^/]+)/u;
// An agent role's page gets "Orchestrators / Security / Fixer".
const AGENT_PATH = /^\/agents\/(?<slug>[^/]+)/u;
// A routine's page gets "Routines / Weekly dependency audit".
const ROUTINE_PATH = /^\/routines\/(?<id>[^/]+)/u;

// A Home chat is Home (its title is in the chat's header); the task composer "Tasks / New task".
const CHAT_PATH = /^\/chat\/(?<id>[^/]+)/u;
const NEW_TASK_PATH = "/threads/new";

const crumbTitle = (pathname: string, threadId: string | undefined) => {
  if (pathname === NEW_TASK_PATH) {
    return "New task";
  }
  if (threadId !== undefined) {
    return keyFromParam(threadId) ?? "Not found";
  }
  return isAppPath(pathname) ? pageTitle[pathname] : "Home";
};

/** A parent page in the trail (hidden below 640px). */
const Crumb = ({ children }: { children: ReactNode }) => (
  <>
    <BreadcrumbItem className="max-sm:hidden">
      <BreadcrumbLink asChild>{children}</BreadcrumbLink>
    </BreadcrumbItem>
    <BreadcrumbSeparator className="max-sm:hidden" />
  </>
);

const PageCrumb = ({ children }: { children: ReactNode }) => (
  <BreadcrumbItem>
    <BreadcrumbPage>{children}</BreadcrumbPage>
  </BreadcrumbItem>
);

/**
 * A page named by its data. "…" while that loads, and until hydration: the
 * server streams the data after the shell, so the first client render must
 * not show it yet. "Not found" only once it resolved with no match.
 */
const useCrumbName = (name: string | undefined, isPending: boolean) => {
  const hydrated = useHydrated();
  if (isPending || !hydrated) {
    return "…";
  }
  return name ?? "Not found";
};

const OrchestratorsCrumb = () => (
  <Crumb>
    <Link to="/teams">Team</Link>
  </Crumb>
);

const OrchestratorCrumbs = ({ slug }: { slug: string }) => {
  const { orchestrator, isPending } = useOrchestratorBySlug(slug);
  return (
    <>
      <OrchestratorsCrumb />
      <PageCrumb>{useCrumbName(orchestrator?.name, isPending)}</PageCrumb>
    </>
  );
};

const RoleCrumbs = ({ slug }: { slug: string }) => {
  const { roles, isPending } = useAgentRoles();
  const { orchestrators } = useOrchestrators();
  const hydrated = useHydrated();
  const role = roles.find((item) => item.slug === slug);
  const owner = orchestrators.find((item) => item._id === role?.orchestratorId);
  return (
    <>
      <OrchestratorsCrumb />
      {owner && hydrated ? (
        <Crumb>
          <Link
            params={{ orchestratorId: owner.slug }}
            to="/orchestrators/$orchestratorId"
          >
            {owner.name}
          </Link>
        </Crumb>
      ) : null}
      <PageCrumb>{useCrumbName(role?.name, isPending)}</PageCrumb>
    </>
  );
};

const RoutineCrumbs = ({ id }: { id: string }) => {
  const { name, isPending } = useRoutineName(id);
  return (
    <>
      <Crumb>
        <Link to="/routines">Routines</Link>
      </Crumb>
      <PageCrumb>{useCrumbName(name, isPending)}</PageCrumb>
    </>
  );
};

/** An app: "Apps › Stock count". Anything else agents made: its title. */
const ArtifactCrumbs = ({ id }: { id: ArtifactId }) => {
  const { isApp, isPending, title } = useArtifactPlace(id);
  const name = useCrumbName(title, isPending);
  return (
    <>
      {isApp ? (
        <Crumb>
          <Link to="/apps">{pageTitle["/apps"]}</Link>
        </Crumb>
      ) : null}
      <PageCrumb>{name}</PageCrumb>
    </>
  );
};

const SessionCrumbs = ({ id }: { id: string }) => {
  const { session } = useSessionDetail(id);
  if (!session) {
    return <PageCrumb>Session</PageCrumb>;
  }
  return (
    <>
      <Crumb>
        <Link to="/threads">{pageTitle["/threads"]}</Link>
      </Crumb>
      <Crumb>
        <Link params={{ threadId: session.thread.id }} to="/threads/$threadId">
          {session.thread.key}
        </Link>
      </Crumb>
      <PageCrumb>{session.agent}</PageCrumb>
    </>
  );
};

/** The trail after the workspace; each kind of page reads only its own data. */
const PageCrumbs = ({ pathname }: { pathname: string }) => {
  // A chat's title is in its own header (chat-header.tsx): the bar only says
  // which part of the app this is.
  if (CHAT_PATH.test(pathname)) {
    return <PageCrumb>Home</PageCrumb>;
  }
  const artifact = artifactIdOfPath(pathname);
  if (artifact !== undefined) {
    return <ArtifactCrumbs id={artifact} />;
  }
  const orchestrator = ORCHESTRATOR_PATH.exec(pathname)?.groups?.slug;
  if (orchestrator !== undefined) {
    return <OrchestratorCrumbs slug={orchestrator} />;
  }
  const role = AGENT_PATH.exec(pathname)?.groups?.slug;
  if (role !== undefined) {
    return <RoleCrumbs slug={role} />;
  }
  const routine = ROUTINE_PATH.exec(pathname)?.groups?.id;
  if (routine !== undefined) {
    return <RoutineCrumbs id={routine} />;
  }
  const session = SESSION_PATH.exec(pathname)?.groups?.id;
  if (session !== undefined) {
    return <SessionCrumbs id={session} />;
  }
  const thread = THREAD_PATH.exec(pathname)?.groups?.id;
  return (
    <>
      {pathname.startsWith("/settings/") ? (
        <Crumb>
          <Link to="/settings/profile">Settings</Link>
        </Crumb>
      ) : null}
      {thread === undefined ? null : (
        <Crumb>
          <Link to="/threads">{pageTitle["/threads"]}</Link>
        </Crumb>
      )}
      <PageCrumb>{crumbTitle(pathname, thread)}</PageCrumb>
    </>
  );
};

const TopBreadcrumbs = () => {
  const { pathname } = useLocation();
  const { workspace } = useActiveWorkspace();
  return (
    <Breadcrumb className="min-w-0 flex-1">
      <BreadcrumbList>
        <Crumb>
          <Link to="/dashboard">{workspace?.name ?? "Workspace"}</Link>
        </Crumb>
        <PageCrumbs pathname={pathname} />
      </BreadcrumbList>
    </Breadcrumb>
  );
};

const preventFocus = (event: Event) => event.preventDefault();

// Each item opens a page's own create flow, gated by the same capability as
// that page's button. Setting up a team is Settings' job, not a daily action.
const NewMenu = ({ onNewThread }: { onNewThread: () => void }) => {
  const canConnect = useCan("integration:manage");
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
        <DropdownMenuItem asChild>
          <Link search={{ new: true }} to="/routines">
            <Icon icon={RepeatIcon} />
            Routine
          </Link>
        </DropdownMenuItem>
        {canConnect ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              {/* Desktop app: what you connect is a folder on this computer. */}
              {IS_DESKTOP ? (
                <Link search={{ add: true }} to={CONNECTIONS_PATH}>
                  <Icon icon={Folder01Icon} />
                  Folder
                </Link>
              ) : (
                <Link to={CONNECTIONS_PATH}>
                  <Icon icon={Plug01Icon} />
                  Connection
                </Link>
              )}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const TopBar = ({
  onNewThread,
  onOpenPalette,
}: Omit<ShellActions, "onOpenShortcuts">) => (
  <header
    className="bg-background max-nav:pl-4 relative z-[5] flex h-(--topbar-h) shrink-0 items-center gap-1.5 border-b pr-3 pl-6 max-sm:h-[54px]"
    {...titleBarProps}
  >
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

const HistoryButton = ({
  direction,
  disabled,
  onClick,
}: {
  direction: "Back" | "Forward";
  disabled: boolean;
  onClick: () => void;
}) => (
  <Button
    aria-label={direction}
    className="text-fg-3"
    disabled={disabled}
    onClick={onClick}
    size="icon-sm"
    title={direction}
    variant="ghost"
  >
    <Icon
      className="size-4"
      icon={direction === "Back" ? ArrowLeft01Icon : ArrowRight01Icon}
    />
  </Button>
);

/**
 * The desktop app's title bar, in place of the web top bar: the window's
 * chrome (the sidebar's colour, the drag region, a double click maximizes;
 * desktop.css keeps it clear of the traffic lights or caption buttons) with
 * the sidebar toggle, back / forward through the app's pages and where you
 * are. Search, New and the inbox live in the sidebar, the theme in Settings.
 * Top-level pages show their name; deeper ones a short trail to their parents.
 */
const DesktopTitleBar = () => {
  const { pathname } = useLocation();
  const { back, canGoBack, canGoForward, forward } = useAppHistory();
  return (
    <header
      className="bg-sidebar border-sidebar-border relative z-[5] flex h-(--desktop-titlebar-h) shrink-0 items-center gap-0.5 border-b pr-3 pl-2"
      {...titleBarProps}
    >
      <SidebarTrigger className="text-fg-3" />
      <HistoryButton direction="Back" disabled={!canGoBack} onClick={back} />
      <HistoryButton
        direction="Forward"
        disabled={!canGoForward}
        onClick={forward}
      />
      <Breadcrumb className="ml-2 min-w-0 flex-1 text-sm">
        <BreadcrumbList className="flex-nowrap">
          <PageCrumbs pathname={pathname} />
        </BreadcrumbList>
      </Breadcrumb>
    </header>
  );
};

// DESIGN.md 4.2 / 8.8: bottom tab bar below 640px with the sidebar's own rows;
// "More" opens the drawer.
const MobileTabBar = () => {
  const { pathname } = useLocation();
  const { setOpenMobile } = useSidebar();
  const counts = useNavCounts();
  const openMore = useCallback(() => setOpenMobile(true), [setOpenMobile]);
  const itemClass =
    "flex min-h-12 flex-1 flex-col items-center justify-center gap-0.5 text-[12px] text-fg-3 [&>svg]:size-4";
  const dot = (
    <span className="bg-brand ring-background absolute -top-0.5 -right-1 size-[7px] rounded-full ring-2" />
  );

  return (
    <nav
      aria-label="Primary"
      className="bg-background fixed inset-x-0 bottom-0 z-[5] flex border-t sm:hidden"
    >
      {primaryNav.map((tab) => (
        <Link
          className={cn(itemClass, pathname === tab.to && "text-foreground")}
          key={tab.to}
          to={tab.to}
        >
          <span className="relative">
            {isAppIcon(tab.icon) ? (
              <Icon className="size-4" icon={tab.icon} />
            ) : null}
            {tab.to === "/inbox" && counts && counts.needsYou > 0 ? dot : null}
          </span>
          {tab.label}
        </Link>
      ))}
      <button className={itemClass} onClick={openMore} type="button">
        <span className="relative">
          <Icon className="size-4" icon={MoreHorizontalIcon} />
          {counts && counts.workingNow > 0 ? dot : null}
        </span>
        More
      </button>
    </nav>
  );
};

/**
 * On a paired phone (lib/phone.ts): Chat, Approvals and Apps at any width.
 * Decided after hydration, as the server can't tell the phone from the window.
 */
const BottomTabs = () => {
  const hydrated = useHydrated();
  return hydrated && isPhoneCompanion() ? <PhoneTabBar /> : <MobileTabBar />;
};

/** Opened on demand; the code arrives once the page is idle. */
const loadPalette = () => import("#/components/command-palette-dialog.tsx");
const loadShortcuts = () =>
  import("#/components/keyboard-shortcuts-dialog.tsx");

const CommandPalette = lazy(() =>
  loadPalette().then((module) => ({ default: module.CommandPalette }))
);
const KeyboardShortcutsDialog = lazy(() =>
  loadShortcuts().then((module) => ({
    default: module.KeyboardShortcutsDialog,
  }))
);

const PALETTE_PRELOAD_MS = 2500;

/** Fetches the palette's code shortly after load, so its first ⌘K is instant. */
const usePalettePreload = () => {
  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadPalette().catch(() => undefined);
    }, PALETTE_PRELOAD_MS);
    return () => window.clearTimeout(timer);
  }, []);
};

/** True from the first time `open` is, so a closing dialog can animate out. */
const useOpened = (open: boolean) => {
  const [opened, setOpened] = useState(open);
  if (open && !opened) {
    setOpened(true);
  }
  return opened;
};

// DESIGN.md 4.1 / 8.x: 276px sidebar (58px rail), 52px top bar, content region.
/**
 * Desktop: looks for the coding agents' logins on this computer as soon as
 * the app opens (and on focus), so the first visit already shows them.
 */
const HostLoginsReconciler = () => {
  useReconcileConnections();
  return null;
};

export const AppShell = ({ user, onSignOut, children }: AppShellProps) => {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const paletteOpened = useOpened(paletteOpen);
  const shortcutsOpened = useOpened(shortcutsOpen);
  usePalettePreload();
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
        <ArtifactPanelProvider>
          <RecentThreadsProvider>
            {IS_DESKTOP ? <HostLoginsReconciler /> : null}
            <SidebarProvider className="h-dvh min-h-0">
              <ShellHotkeys
                onNewThread={newThread}
                onOpenPalette={openPalette}
                onOpenShortcuts={openShortcuts}
              />
              {IS_DESKTOP ? (
                <QuickActionBridge
                  onNewThread={newThread}
                  onOpenShortcuts={openShortcuts}
                />
              ) : null}
              <AppSidebar
                onNewThread={newThread}
                onOpenPalette={openPalette}
                onSignOut={onSignOut}
                user={user}
              />
              <SidebarInset className="min-h-0 min-w-0">
                {IS_DESKTOP ? (
                  <DesktopTitleBar />
                ) : (
                  <TopBar onNewThread={newThread} onOpenPalette={openPalette} />
                )}
                <ConnectionBar />
                <div className="relative flex min-h-0 flex-1">
                  <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
                    <RouteProgress />
                    <div className="nav:[scrollbar-gutter:stable] min-h-0 flex-1 overflow-auto">
                      {children}
                    </div>
                  </div>
                  {/* What an agent made, beside any page (artifact-panel.tsx). */}
                  <ArtifactPanel />
                </div>
                <BottomTabs />
              </SidebarInset>
              <AgentPeekHost />
              <Suspense>
                {paletteOpened ? (
                  <CommandPalette
                    onNewThread={newThread}
                    onOpenChange={setPaletteOpen}
                    onOpenShortcuts={openShortcuts}
                    open={paletteOpen}
                  />
                ) : null}
              </Suspense>
              <Suspense>
                {shortcutsOpened ? (
                  <KeyboardShortcutsDialog
                    onOpenChange={setShortcutsOpen}
                    open={shortcutsOpen}
                  />
                ) : null}
              </Suspense>
            </SidebarProvider>
          </RecentThreadsProvider>
        </ArtifactPanelProvider>
      </ThreadPeekProvider>
    </ShortcutHintsProvider>
  );
};
