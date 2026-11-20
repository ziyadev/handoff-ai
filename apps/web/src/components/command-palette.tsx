import { useNavigate } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import {
  ArrowLeftRightIcon,
  GitPullRequestIcon,
  HandIcon,
  KeyboardIcon,
  LinkIcon,
  MonitorIcon,
  MoonIcon,
  PaletteIcon,
  PanelLeftIcon,
  PauseIcon,
  PlayIcon,
  PlugZapIcon,
  PlusIcon,
  SquarePenIcon,
  SunIcon,
  UsersIcon,
} from "lucide-react";
import { useCallback, useMemo } from "react";
import { goTargets, notBuiltYet } from "#/components/nav-items.ts";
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
import { Kbd } from "#/components/ui/kbd.tsx";
import { useSidebar } from "#/components/ui/sidebar.tsx";
import type { ThreadStatus } from "#/lib/mock-data.ts";
import { recentThreads } from "#/lib/mock-data.ts";
import { useThemePreference } from "#/lib/theme.ts";

// The palette's entries live in one source (DESIGN.md 8.7) so the global ⌘K
// dialog and the Home composer's inline results (DESIGN.md 12) never drift.

export type PaletteGroupId =
  | "suggestions"
  | "navigation"
  | "agents"
  | "threads"
  | "workspace"
  | "preferences"
  | "help";

export interface PaletteItem {
  icon?: LucideIcon;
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
export const usePaletteGroups = ({
  onNewThread,
  onOpenShortcuts,
}: PaletteActions): PaletteGroup[] => {
  const navigate = useNavigate();
  const { setPreference } = useThemePreference();
  const { toggleSidebar } = useSidebar();

  return useMemo(
    () => [
      {
        id: "suggestions",
        heading: "Suggestions",
        items: [
          {
            id: "new-thread",
            label: "New thread",
            icon: SquarePenIcon,
            keys: ["C"],
            run: onNewThread,
          },
          {
            id: "hand-off-selected",
            label: "Hand off selected thread to…",
            icon: HandIcon,
            keys: ["H"],
            run: () => notBuiltYet("Hand off thread"),
          },
          {
            id: "resume-run",
            label: "Resume last run",
            icon: PlayIcon,
            run: () => notBuiltYet("Resume last run"),
          },
          {
            id: "review-next",
            label: "Review next in queue",
            icon: GitPullRequestIcon,
            keys: ["R"],
            run: () => navigate({ to: "/review" }),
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
          {
            id: "pause-agents",
            label: "Pause all my agents",
            icon: PauseIcon,
            run: () => notBuiltYet("Pause all my agents"),
          },
          {
            id: "create-agent",
            label: "Create agent",
            icon: PlusIcon,
            run: () => navigate({ to: "/agents" }),
          },
          {
            id: "connect-harness",
            label: "Connect harness…",
            icon: PlugZapIcon,
            run: () => navigate({ to: "/harnesses" }),
          },
        ],
      },
      {
        id: "threads",
        heading: "Recent threads",
        items: recentThreads.map((thread) => ({
          id: `thread-${thread.key}`,
          label: thread.title,
          meta: thread.key,
          status: thread.status,
          search: thread.key,
          run: () => navigate({ to: "/threads" }),
        })),
      },
      {
        id: "workspace",
        heading: "Workspace",
        items: [
          {
            id: "switch-workspace",
            label: "Switch workspace…",
            icon: ArrowLeftRightIcon,
            keys: ["⌘⌃1–9"],
            run: () => notBuiltYet("Switch workspace…"),
          },
          {
            id: "members",
            label: "Members",
            icon: UsersIcon,
            run: () => navigate({ to: "/settings/members" }),
          },
          {
            id: "copy-workspace-url",
            label: "Copy workspace URL",
            icon: LinkIcon,
            run: () => notBuiltYet("Copy workspace URL"),
          },
        ],
      },
      {
        id: "preferences",
        heading: "Preferences",
        items: [
          {
            id: "theme-system",
            label: "Theme: System",
            icon: MonitorIcon,
            run: () => setPreference("system"),
          },
          {
            id: "theme-light",
            label: "Theme: Light",
            icon: SunIcon,
            run: () => setPreference("light"),
          },
          {
            id: "theme-dark",
            label: "Theme: Dark",
            icon: MoonIcon,
            run: () => setPreference("dark"),
          },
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
            icon: PaletteIcon,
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
    [navigate, onNewThread, onOpenShortcuts, setPreference, toggleSidebar]
  );
};

/** Leading glyph for an entry: the thread status glyph or its icon. */
export const PaletteItemIcon = ({ item }: { item: PaletteItem }) => {
  if (item.status) {
    return <StatusIcon status={item.status} />;
  }
  if (item.icon) {
    return <item.icon />;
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
