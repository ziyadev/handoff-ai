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
import { useCallback } from "react";
import type { AppPath, NavItem } from "#/components/nav-items.ts";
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
import { recentThreads } from "#/lib/mock-data.ts";
import type { ThemePreference } from "#/lib/theme.ts";
import { useThemePreference } from "#/lib/theme.ts";

interface CommandPaletteProps {
  onNewThread: () => void;
  onOpenChange: (open: boolean) => void;
  onOpenShortcuts: () => void;
  open: boolean;
}

interface SimpleCommand {
  icon: LucideIcon;
  keys?: string[];
  label: string;
  to?: AppPath;
}

const Keys = ({ keys }: { keys?: string[] }) =>
  keys ? (
    <CommandShortcut>
      {keys.map((key) => (
        <Kbd key={key}>{key}</Kbd>
      ))}
    </CommandShortcut>
  ) : null;

const NavCommand = ({
  item,
  onDone,
}: {
  item: NavItem;
  onDone: () => void;
}) => {
  const navigate = useNavigate();
  const handleSelect = useCallback(() => {
    onDone();
    navigate({ to: item.to });
  }, [item.to, navigate, onDone]);

  return (
    <CommandItem onSelect={handleSelect} value={`go to ${item.label}`}>
      <item.icon />
      Go to {item.label}
      <Keys keys={["G", item.goKey?.toUpperCase() ?? ""]} />
    </CommandItem>
  );
};

const PlaceholderCommand = ({
  command,
  onDone,
}: {
  command: SimpleCommand;
  onDone: () => void;
}) => {
  const navigate = useNavigate();
  const handleSelect = useCallback(() => {
    onDone();
    if (command.to) {
      navigate({ to: command.to });
    } else {
      notBuiltYet(command.label);
    }
  }, [command, navigate, onDone]);

  return (
    <CommandItem onSelect={handleSelect}>
      <command.icon />
      {command.label}
      <Keys keys={command.keys} />
    </CommandItem>
  );
};

const agentCommands: SimpleCommand[] = [
  { label: "Pause all my agents", icon: PauseIcon },
  { label: "Create agent", icon: PlusIcon, to: "/agents" },
  { label: "Connect harness…", icon: PlugZapIcon, to: "/harnesses" },
];

const workspaceCommands: SimpleCommand[] = [
  { label: "Switch workspace…", icon: ArrowLeftRightIcon, keys: ["⌘⌃1–9"] },
  { label: "Members", icon: UsersIcon, to: "/settings/members" },
  { label: "Copy workspace URL", icon: LinkIcon },
];

const themeCommands: {
  icon: LucideIcon;
  label: string;
  value: ThemePreference;
}[] = [
  { value: "system", label: "Theme: System", icon: MonitorIcon },
  { value: "light", label: "Theme: Light", icon: SunIcon },
  { value: "dark", label: "Theme: Dark", icon: MoonIcon },
];

// DESIGN.md 5.14 + 8.7. Opened from the top bar trigger, `/` or Cmd/Ctrl+K.
export const CommandPalette = ({
  open,
  onOpenChange,
  onOpenShortcuts,
  onNewThread,
}: CommandPaletteProps) => {
  const navigate = useNavigate();
  const { setPreference } = useThemePreference();
  const { toggleSidebar } = useSidebar();
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);

  const run = useCallback(
    (action: () => void) => () => {
      close();
      action();
    },
    [close]
  );

  return (
    <CommandDialog onOpenChange={onOpenChange} open={open}>
      <CommandInput placeholder="Type a command or search…" />
      <CommandList>
        <CommandEmpty>No results.</CommandEmpty>

        <CommandGroup heading="Suggestions">
          <CommandItem onSelect={run(onNewThread)}>
            <SquarePenIcon />
            New thread
            <Keys keys={["C"]} />
          </CommandItem>
          <CommandItem onSelect={run(() => notBuiltYet("Hand off thread"))}>
            <HandIcon />
            Hand off selected thread to…
            <Keys keys={["H"]} />
          </CommandItem>
          <CommandItem onSelect={run(() => notBuiltYet("Resume last run"))}>
            <PlayIcon />
            Resume last run
          </CommandItem>
          <CommandItem onSelect={run(() => navigate({ to: "/review" }))}>
            <GitPullRequestIcon />
            Review next in queue
            <Keys keys={["R"]} />
          </CommandItem>
        </CommandGroup>

        <CommandGroup heading="Navigation">
          {goTargets.map((item) => (
            <NavCommand item={item} key={item.to} onDone={close} />
          ))}
        </CommandGroup>

        <CommandGroup heading="Agents">
          {agentCommands.map((command) => (
            <PlaceholderCommand
              command={command}
              key={command.label}
              onDone={close}
            />
          ))}
        </CommandGroup>

        <CommandGroup heading="Recent threads">
          {recentThreads.map((thread) => (
            <CommandItem
              key={thread.key}
              onSelect={run(() => navigate({ to: "/threads" }))}
              value={`${thread.key} ${thread.title}`}
            >
              <StatusIcon status={thread.status} />
              <span className="truncate">{thread.title}</span>
              <CommandShortcut className="font-mono">
                {thread.key}
              </CommandShortcut>
            </CommandItem>
          ))}
        </CommandGroup>

        <CommandGroup heading="Workspace">
          {workspaceCommands.map((command) => (
            <PlaceholderCommand
              command={command}
              key={command.label}
              onDone={close}
            />
          ))}
        </CommandGroup>

        <CommandGroup heading="Preferences">
          {themeCommands.map((command) => (
            <CommandItem
              key={command.value}
              onSelect={run(() => setPreference(command.value))}
            >
              <command.icon />
              {command.label}
            </CommandItem>
          ))}
          <CommandItem onSelect={run(toggleSidebar)}>
            <PanelLeftIcon />
            Toggle sidebar
            <Keys keys={["["]} />
          </CommandItem>
          <CommandItem
            onSelect={run(() => navigate({ to: "/settings/appearance" }))}
          >
            <PaletteIcon />
            Appearance settings
          </CommandItem>
        </CommandGroup>

        <CommandGroup heading="Help">
          <CommandItem onSelect={run(onOpenShortcuts)}>
            <KeyboardIcon />
            Keyboard shortcuts
            <Keys keys={["?"]} />
          </CommandItem>
        </CommandGroup>
      </CommandList>
      <CommandFooter>
        <span>↑↓ navigate</span>
        <span>↵ select</span>
        <span>Esc close</span>
      </CommandFooter>
    </CommandDialog>
  );
};
