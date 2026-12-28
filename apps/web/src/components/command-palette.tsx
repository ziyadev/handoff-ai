import {
  Activity01Icon,
  Add01Icon,
  ArrowLeftRightIcon,
  CellularNetworkIcon,
  ComputerIcon,
  ConnectIcon,
  File02Icon,
  InboxIcon,
  KeyboardIcon,
  Link04Icon,
  Moon02Icon,
  PaintBoardIcon,
  PanelLeftIcon,
  PauseIcon,
  PencilEdit02Icon,
  Sun03Icon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import { toast } from "sonner";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import type { NavIcon } from "#/components/nav-items.ts";
import {
  CONNECTIONS_PATH,
  goTargets,
  isAppIcon,
} from "#/components/nav-items.ts";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { useRecentThreads } from "#/components/sidebar/recent-context.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import { CommandShortcut } from "#/components/ui/command.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import { useSidebar } from "#/components/ui/sidebar.tsx";
import { useAppearanceSettings } from "#/lib/appearance.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { flattenSections, useThreadSearch } from "#/lib/recent-threads.ts";
import {
  useAgentRoles,
  useCanManageTeam,
  useOrchestrators,
  useSetOrchestratorStatus,
} from "#/lib/team.ts";
import type { AgentRoleView, OrchestratorView } from "#/lib/team-types.ts";
import { NEW_ROLE_ID } from "#/lib/team-types.ts";
import { useThemePreference } from "#/lib/theme.ts";
import { THEME_PRESETS, THEMES } from "#/lib/themes.ts";
import type { ThreadStatus } from "#/lib/thread-types.ts";
import { threadParam } from "#/lib/threads.ts";
import { setActiveWorkspace, workspacesQuery } from "#/lib/workspace.ts";

// The palette's entries live in one source (DESIGN.md 8.7) so the global ⌘K
// dialog and the Home composer's inline results (DESIGN.md 12) never drift.

export type PaletteGroupId =
  | "suggestions"
  | "navigation"
  | "team"
  | "agents"
  | "threads"
  | "workspace"
  | "preferences"
  | "help";

export interface PaletteItem {
  /** The orchestrator an entry opens; its mark is the glyph. */
  agent?: OrchestratorView;
  /** Muted text after the label (an agent's team). */
  aside?: string;
  /** A second, muted line (where a task matched: a message or result line). */
  detail?: string;
  icon?: NavIcon;
  id: string;
  /** Kbd chips on the right (`G I`, `C`). */
  keys?: string[];
  label: string;
  /** Mono meta on the right (thread key). */
  meta?: string;
  /** The agent role an entry opens; its mark is the glyph. */
  role?: AgentRoleView;
  run: () => void;
  /** Extra text matched by search but not shown. */
  search?: string;
  /** Thread status glyph, used instead of `icon`. */
  status?: ThreadStatus;
}

export interface PaletteGroup {
  heading: string;
  id: PaletteGroupId;
  items: PaletteItem[];
}

interface PaletteActions {
  onNewThread: () => void;
  onOpenShortcuts: () => void;
  /** What is typed in the palette. */
  text: string;
}

const MAX_THREADS = 8;

interface PaletteThread {
  key: string;
  /** Where it matched when not in the title (full-text search). */
  line?: string;
  status: ThreadStatus;
  title: string;
}

/**
 * The URL of the current page with the agent/team peek open (`?peek=`,
 * owned by the peek panel in the app shell): it opens over any page.
 */
const peekHref = (
  location: { pathname: string; searchStr: string },
  target: string
): string => {
  const params = new URLSearchParams(location.searchStr);
  params.set("peek", target);
  return `${location.pathname}?${params.toString()}`;
};
const WORD_GAP = /\s+/u;
/** Ids of thread entries; they are already matched, so they rank first. */
export const THREAD_ITEM_PREFIX = "thread:";

/**
 * Threads for the palette: the sidebar's (without the open one, which is
 * where you already are) until something is typed, then the ones whose title
 * or key matches, the sidebar's at once and the rest of the workspace's after.
 */
const usePaletteThreads = (text: string) => {
  const { activeKey, sections } = useRecentThreads();
  const found = useThreadSearch(text);
  return useMemo(() => {
    const recent = sections ? flattenSections(sections) : [];
    const words = text.toLowerCase().split(WORD_GAP).filter(Boolean);
    if (words.length === 0) {
      return recent
        .filter((row) => row.key !== activeKey)
        .slice(0, MAX_THREADS) as PaletteThread[];
    }
    const near: PaletteThread[] = recent.filter((row) => {
      const name = `${row.key} ${row.title}`.toLowerCase();
      return words.every((word) => name.includes(word));
    });
    const shown = new Set(near.map((row) => row.key));
    const rest = (found ?? []).filter((row) => !shown.has(row.key));
    return [...near, ...rest].slice(0, MAX_THREADS);
  }, [activeKey, found, sections, text]);
};

/** Every palette entry, grouped. Item `run` handlers don't close anything. */
export const usePaletteGroups = ({
  onNewThread,
  onOpenShortcuts,
  text,
}: PaletteActions): PaletteGroup[] => {
  const navigate = useNavigate();
  const { setPreference } = useThemePreference();
  const { selectTheme } = useAppearanceSettings();
  const { toggleSidebar } = useSidebar();
  const location = useLocation();
  const { orchestrators } = useOrchestrators();
  const { roles } = useAgentRoles();
  const canManageTeam = useCanManageTeam();
  const setOrchestratorStatus = useSetOrchestratorStatus();
  const { data: workspaces } = useQuery(workspacesQuery);
  const threads = usePaletteThreads(text);
  const openPeek = useCallback(
    (target: string) =>
      navigate({ href: peekHref(location, target) }).catch(() => undefined),
    [location, navigate]
  );
  const teamName = useMemo(
    () => new Map(orchestrators.map((item) => [item._id, item.name])),
    [orchestrators]
  );
  const searching = text.trim().length > 0;
  const activeOrchestrators = useMemo(
    () => orchestrators.filter((item) => item.status === "online"),
    [orchestrators]
  );

  const pauseAll = useCallback(async () => {
    try {
      await Promise.all(
        activeOrchestrators.map((item) =>
          setOrchestratorStatus({ id: item._id, status: "paused" })
        )
      );
      toast.success("Teams paused");
    } catch {
      toast.error("Couldn't pause every team");
    }
  }, [activeOrchestrators, setOrchestratorStatus]);

  const copyWorkspaceUrl = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      toast.success("Workspace URL copied");
    } catch {
      toast.error("Couldn't copy the workspace URL");
    }
  }, []);

  return useMemo(
    () => [
      {
        id: "threads",
        heading: searching ? "Tasks" : "Recent tasks",
        items: threads.map((thread) => ({
          id: `${THREAD_ITEM_PREFIX}${thread.key}`,
          label: thread.title,
          detail: thread.line,
          status: thread.status,
          run: () =>
            navigate({
              to: "/threads/$threadId",
              params: { threadId: threadParam(thread.key) },
            }),
        })),
      },
      {
        id: "suggestions",
        heading: "Suggestions",
        items: [
          {
            id: "new-thread",
            label: "New task",
            icon: PencilEdit02Icon,
            keys: ["C"],
            run: onNewThread,
          },
          {
            id: "open-inbox",
            label: "Open inbox",
            icon: InboxIcon,
            run: () => navigate({ to: "/inbox" }),
          },
          {
            id: "results",
            label: "See what agents made",
            icon: File02Icon,
            search: "results files documents videos reports outputs",
            run: () => navigate({ to: "/threads", search: { tab: "results" } }),
          },
          {
            id: "working-now",
            label: "See who's working now",
            icon: Activity01Icon,
            search: "sessions running live agents",
            run: () => navigate({ to: "/sessions" }),
          },
          // Signals need a public URL vendors can reach: not on a desktop.
          ...(IS_DESKTOP
            ? []
            : [
                {
                  id: "triage-signals",
                  label: "Triage new signals",
                  icon: CellularNetworkIcon,
                  run: () => navigate({ to: "/signals" }),
                },
              ]),
        ],
      },
      {
        id: "navigation",
        heading: "Navigation",
        items: goTargets.map((item) => ({
          id: `go-${item.to}`,
          label: `Go to ${item.label}`,
          icon: item.icon,
          keys: ["G", item.goKey?.toUpperCase() ?? ""],
          run: () => navigate({ to: item.to }),
        })),
      },
      {
        // Every team and agent by name: opens its peek over this page.
        id: "team",
        heading: "Team",
        items: [
          ...orchestrators.map((orchestrator) => ({
            id: `team-${orchestrator._id}`,
            label: orchestrator.name,
            aside: "Team",
            agent: orchestrator,
            search: orchestrator.scope.join(" "),
            run: () => {
              openPeek(`team:${orchestrator.slug}`);
            },
          })),
          ...roles.map((role) => ({
            id: `role-${role._id}`,
            label: role.name,
            aside: teamName.get(role.orchestratorId),
            role,
            search: `${teamName.get(role.orchestratorId) ?? ""} ${role.purpose}`,
            run: () => {
              openPeek(`role:${role.slug}`);
            },
          })),
        ],
      },
      {
        id: "agents",
        heading: "Agents",
        items: [
          ...(canManageTeam && activeOrchestrators.length > 0
            ? [
                {
                  id: "pause-agents",
                  label: "Pause all teams",
                  icon: PauseIcon,
                  run: pauseAll,
                },
              ]
            : []),
          {
            id: "create-orchestrator",
            label: "New team",
            icon: Add01Icon,
            search: "orchestrator lead create",
            run: () =>
              navigate({
                to: "/settings/orchestrators",
                search: { new: true },
              }),
          },
          {
            id: "create-agent-role",
            label: "New agent",
            icon: Add01Icon,
            search: "role create",
            run: () =>
              navigate({
                to: "/settings/agent-roles",
                search: { role: NEW_ROLE_ID },
              }),
          },
          {
            id: "connect",
            label: IS_DESKTOP
              ? "Add a folder, AI app or tool…"
              : "Connect an AI app, GitHub or a tool…",
            icon: ConnectIcon,
            search:
              "harness repository folder integration mcp claude cursor copilot",
            run: () => navigate({ to: CONNECTIONS_PATH }),
          },
        ],
      },
      {
        id: "workspace",
        heading: "Workspace",
        items: [
          ...(workspaces ?? [])
            .filter((item) => !item.isActive)
            .map((item) => ({
              id: `switch-workspace-${item.id}`,
              label: `Switch workspace: ${item.name}`,
              icon: ArrowLeftRightIcon,
              run: () => {
                setActiveWorkspace(item.id);
              },
            })),
          // One person on one computer: no team, and no URL to share.
          ...(IS_DESKTOP
            ? []
            : [
                {
                  id: "members",
                  label: "Members",
                  icon: UserMultipleIcon,
                  run: () => navigate({ to: "/settings/members" }),
                },
                {
                  id: "copy-workspace-url",
                  label: "Copy workspace URL",
                  icon: Link04Icon,
                  run: copyWorkspaceUrl,
                },
              ]),
        ],
      },
      {
        id: "preferences",
        heading: "Preferences",
        items: [
          {
            id: "theme-system",
            label: "Mode: System",
            icon: ComputerIcon,
            run: () => setPreference("system"),
          },
          {
            id: "theme-light",
            label: "Mode: Light",
            icon: Sun03Icon,
            run: () => setPreference("light"),
          },
          {
            id: "theme-dark",
            label: "Mode: Dark",
            icon: Moon02Icon,
            run: () => setPreference("dark"),
          },
          // The desktop app has one theme (lib/appearance.ts shownAppearance).
          ...(IS_DESKTOP ? [] : THEMES).map((theme) => ({
            id: `theme-preset-${theme}`,
            label: `Change theme: ${THEME_PRESETS[theme].name}`,
            icon: PaintBoardIcon,
            search: "theme preset appearance",
            run: () => {
              selectTheme(theme);
            },
          })),
          {
            id: "toggle-sidebar",
            label: "Toggle sidebar",
            icon: PanelLeftIcon,
            keys: ["["],
            run: toggleSidebar,
          },
          {
            id: "appearance",
            label: "Appearance settings",
            icon: PaintBoardIcon,
            run: () => navigate({ to: "/settings/appearance" }),
          },
        ],
      },
      {
        id: "help",
        heading: "Help",
        items: [
          {
            id: "shortcuts",
            label: "Keyboard shortcuts",
            icon: KeyboardIcon,
            keys: ["?"],
            run: onOpenShortcuts,
          },
        ],
      },
    ],
    [
      activeOrchestrators.length,
      canManageTeam,
      copyWorkspaceUrl,
      navigate,
      onNewThread,
      orchestrators,
      onOpenShortcuts,
      pauseAll,
      searching,
      openPeek,
      roles,
      selectTheme,
      setPreference,
      teamName,
      threads,
      toggleSidebar,
      workspaces,
    ]
  );
};

/** Leading glyph for an entry: the thread status glyph or its icon. */
export const PaletteItemIcon = ({ item }: { item: PaletteItem }) => {
  if (item.status) {
    return <StatusIcon status={item.status} />;
  }
  if (item.role) {
    return <RoleAvatar role={item.role} size={16} />;
  }
  if (item.agent) {
    const { icon, isLead, mark, name } = item.agent;
    return (
      <OrchestratorAvatar
        icon={icon}
        isLead={isLead}
        mark={mark}
        name={name}
        size={16}
      />
    );
  }
  if (item.icon) {
    if (isAppIcon(item.icon)) {
      return <Icon icon={item.icon} />;
    }
    const Mark = item.icon;
    return <Mark />;
  }
  return null;
};

/** An entry's label, its muted aside and, below, the line it matched on. */
export const PaletteItemLabel = ({ item }: { item: PaletteItem }) => {
  if (!(item.aside || item.detail)) {
    return <span className="truncate">{item.label}</span>;
  }
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="flex min-w-0 items-baseline gap-1.5">
        <span className="truncate">{item.label}</span>
        {item.aside ? (
          <span className="text-fg-3 shrink-0 text-xs">{item.aside}</span>
        ) : null}
      </span>
      {item.detail ? (
        <span className="text-fg-3 truncate text-xs">{item.detail}</span>
      ) : null}
    </span>
  );
};

/** Trailing hint for an entry: kbd chips or a mono key. */
export const PaletteItemHint = ({ item }: { item: PaletteItem }) => {
  if (item.meta) {
    return (
      <CommandShortcut className="shrink-0 font-mono whitespace-nowrap">
        {item.meta}
      </CommandShortcut>
    );
  }
  if (item.keys) {
    // Chords are a leader plus one key; split so `G G` never repeats a key.
    const [leader, ...rest] = item.keys;
    return (
      <CommandShortcut>
        <Kbd>{leader}</Kbd>
        {rest.map((key) => (
          <Kbd key={key}>{key}</Kbd>
        ))}
      </CommandShortcut>
    );
  }
  return null;
};
