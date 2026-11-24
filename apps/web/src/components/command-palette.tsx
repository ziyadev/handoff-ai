import {
  Add01Icon,
  ArrowExpand01Icon,
  ArrowLeftRightIcon,
  CellularNetworkIcon,
  ComputerIcon,
  ComputerTerminal01Icon,
  ConnectIcon,
  InboxIcon,
  KeyboardIcon,
  Link04Icon,
  Moon02Icon,
  PaintBoardIcon,
  PanelLeftIcon,
  PauseIcon,
  PencilEdit02Icon,
  Plug01Icon,
  Sun03Icon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import { toast } from "sonner";
import type { NavIcon } from "#/components/nav-items.ts";
import { goTargets, isAppIcon } from "#/components/nav-items.ts";
import { LeadMark } from "#/components/orchestrator/lead-mark.tsx";
import { orchestratorIconMap } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import {
  CommandDialog,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "#/components/ui/command.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import { useSidebar } from "#/components/ui/sidebar.tsx";
import { useAppearanceSettings } from "#/lib/appearance.ts";
import { isLive, useWorkspaceSessions } from "#/lib/sessions.ts";
import {
  useCanManageTeam,
  useOrchestrators,
  useSetOrchestratorStatus,
} from "#/lib/team.ts";
import { NEW_ROLE_ID } from "#/lib/team-types.ts";
import { useThemePreference } from "#/lib/theme.ts";
import { THEME_PRESETS, THEMES } from "#/lib/themes.ts";
import type { ThreadStatus } from "#/lib/thread-types.ts";
import { threadListQuery, threadParam } from "#/lib/threads.ts";
import { setActiveWorkspace, workspacesQuery } from "#/lib/workspace.ts";

// The palette's entries live in one source (DESIGN.md 8.7) so the global ⌘K
// dialog and the Home composer's inline results (DESIGN.md 12) never drift.

export type PaletteGroupId =
  | "suggestions"
  | "navigation"
  | "agents"
  | "sessions"
  | "threads"
  | "workspace"
  | "preferences"
  | "help";

export interface PaletteItem {
  icon?: NavIcon;
  id: string;
  /** Kbd chips on the right (`G I`, `C`). */
  keys?: string[];
  label: string;
  /** Mono meta on the right (thread key). */
  meta?: string;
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
}

/** Every palette entry, grouped. Item `run` handlers don't close anything. */
const RECENT_THREADS = 8;

export const usePaletteGroups = ({
  onNewThread,
  onOpenShortcuts,
}: PaletteActions): PaletteGroup[] => {
  const navigate = useNavigate();
  const { setPreference } = useThemePreference();
  const { selectTheme } = useAppearanceSettings();
  const { toggleSidebar } = useSidebar();
  const { orchestrators } = useOrchestrators();
  const canManageTeam = useCanManageTeam();
  const setOrchestratorStatus = useSetOrchestratorStatus();
  const { data: workspaces } = useQuery(workspacesQuery);
  const { sessions } = useWorkspaceSessions();
  const { data: threads } = useQuery(threadListQuery);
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
      toast.success("Orchestrators paused");
    } catch {
      toast.error("Couldn't pause every orchestrator");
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
        id: "suggestions",
        heading: "Suggestions",
        items: [
          {
            id: "new-thread",
            label: "New thread",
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
            id: "live-sessions",
            label: "Watch live sessions",
            icon: ComputerTerminal01Icon,
            run: () => navigate({ to: "/sessions" }),
          },
          {
            id: "triage-signals",
            label: "Triage new signals",
            icon: CellularNetworkIcon,
            run: () => navigate({ to: "/signals" }),
          },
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
        id: "agents",
        heading: "Agents",
        items: [
          ...(canManageTeam && activeOrchestrators.length > 0
            ? [
                {
                  id: "pause-agents",
                  label: "Pause all orchestrators",
                  icon: PauseIcon,
                  run: pauseAll,
                },
              ]
            : []),
          {
            id: "create-orchestrator",
            label: "Create orchestrator",
            icon: Add01Icon,
            search: "specialist security release qa",
            run: () =>
              navigate({
                to: "/settings/orchestrators",
                search: { new: true },
              }),
          },
          ...orchestrators.map((orchestrator) => ({
            id: `orchestrator-${orchestrator._id}`,
            label: `Go to ${orchestrator.name}`,
            icon: orchestrator.isLead
              ? LeadMark
              : orchestratorIconMap[
                  orchestrator.icon === "logo" ? "shield" : orchestrator.icon
                ],
            search: orchestrator.scope.join(" "),
            run: () =>
              navigate({
                to: "/orchestrators/$orchestratorId",
                params: { orchestratorId: orchestrator.slug },
              }),
          })),
          {
            id: "create-agent-role",
            label: "Create agent role",
            icon: Add01Icon,
            run: () =>
              navigate({
                to: "/settings/agent-roles",
                search: { role: NEW_ROLE_ID },
              }),
          },
          {
            id: "connect-harness",
            label: "Connect harness…",
            icon: ConnectIcon,
            run: () => navigate({ to: "/settings/harnesses" }),
          },
          {
            id: "connect-mcp",
            label: "Connect MCP server…",
            icon: Plug01Icon,
            run: () => navigate({ to: "/settings/mcps" }),
          },
        ],
      },
      {
        id: "sessions",
        heading: "Session workspaces",
        items: sessions
          .filter((session) => isLive(session.state))
          .map((session) => ({
            id: `workspace-${session.id}`,
            label: `Open session workspace: ${session.agent}`,
            icon: ArrowExpand01Icon,
            meta: session.thread.key,
            search: `${session.role} ${session.thread.title} ${session.branch ?? ""}`,
            run: () =>
              navigate({
                to: "/sessions/$sessionId",
                params: { sessionId: session.id },
              }),
          })),
      },
      {
        id: "threads",
        heading: "Recent threads",
        items: (threads ?? []).slice(0, RECENT_THREADS).map((thread) => ({
          id: `thread-${thread.key}`,
          label: thread.title,
          meta: thread.key,
          status: thread.status,
          search: `${thread.key} ${thread.repoFullName ?? ""}`,
          run: () =>
            navigate({
              to: "/threads/$threadId",
              params: { threadId: threadParam(thread.key) },
            }),
        })),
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
          ...THEMES.map((theme) => ({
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
      selectTheme,
      sessions,
      setPreference,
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
  if (item.icon) {
    if (isAppIcon(item.icon)) {
      return <Icon icon={item.icon} />;
    }
    const Mark = item.icon;
    return <Mark />;
  }
  return null;
};

/** Trailing hint for an entry: kbd chips or a mono key. */
export const PaletteItemHint = ({ item }: { item: PaletteItem }) => {
  if (item.meta) {
    return <CommandShortcut className="font-mono">{item.meta}</CommandShortcut>;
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

interface CommandPaletteProps {
  onNewThread: () => void;
  onOpenChange: (open: boolean) => void;
  onOpenShortcuts: () => void;
  open: boolean;
}

// DESIGN.md 5.14 + 8.7. Opened from the top bar trigger, `/` or Cmd/Ctrl+K.
export const CommandPalette = ({
  open,
  onOpenChange,
  onOpenShortcuts,
  onNewThread,
}: CommandPaletteProps) => {
  const groups = usePaletteGroups({ onNewThread, onOpenShortcuts });

  const select = useCallback(
    (item: PaletteItem) => () => {
      onOpenChange(false);
      item.run();
    },
    [onOpenChange]
  );

  return (
    <CommandDialog onOpenChange={onOpenChange} open={open}>
      <CommandInput placeholder="Type a command or search…" />
      <CommandList>
        <CommandEmpty>No results.</CommandEmpty>
        {groups.map((group) => (
          <CommandGroup heading={group.heading} key={group.id}>
            {group.items.map((item) => (
              <CommandItem
                key={item.id}
                onSelect={select(item)}
                value={`${item.label} ${item.search ?? ""}`}
              >
                <PaletteItemIcon item={item} />
                <span className="truncate">{item.label}</span>
                <PaletteItemHint item={item} />
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
      <CommandFooter>
        <span>↑↓ navigate</span>
        <span>↵ select</span>
        <span>Esc close</span>
      </CommandFooter>
    </CommandDialog>
  );
};
