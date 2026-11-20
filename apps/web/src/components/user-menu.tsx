import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeftRightIcon,
  ArrowUpRightIcon,
  BellIcon,
  BookOpenIcon,
  ChevronsUpDownIcon,
  KeyboardIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  Settings2Icon,
  SparklesIcon,
  SunIcon,
  SunMoonIcon,
  UserIcon,
  UserPlusIcon,
} from "lucide-react";
import { useCallback, useState } from "react";
import type { Presence } from "#/components/entity-avatars.tsx";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import { KeyboardShortcutsDialog } from "#/components/keyboard-shortcuts-dialog.tsx";
import { notBuiltYet } from "#/components/nav-items.ts";
import { WorkspaceIcon } from "#/components/settings/workspace/workspace-icon.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import type { ThemePreference } from "#/lib/theme.ts";
import { useThemePreference } from "#/lib/theme.ts";
import type { WorkspaceListItem } from "#/lib/workspace.ts";
import {
  setActiveWorkspace,
  useCan,
  workspacesQuery,
} from "#/lib/workspace.ts";

export interface UserMenuUser {
  email: string;
  image?: string | null;
  name: string;
}

export interface UserMenuProps {
  onSignOut: () => void;
  user: UserMenuUser;
}

const presenceLabel: Record<Presence, string> = {
  online: "Online",
  away: "Away",
  dnd: "Do not disturb",
  offline: "Offline",
};

const presenceDot: Record<Presence, string> = {
  online: "bg-green",
  away: "bg-amber",
  dnd: "bg-red",
  offline: "bg-gray",
};

const presenceOptions: Presence[] = ["online", "away", "dnd"];

const themeOptions: {
  icon: typeof SunIcon;
  label: string;
  value: ThemePreference;
}[] = [
  { value: "system", label: "System", icon: MonitorIcon },
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
];

const openDocs = () => notBuiltYet("Docs");
const openChangelog = () => notBuiltYet("Changelog");
const openStatus = () => notBuiltYet("Set status");

const WorkspaceItem = ({ workspace }: { workspace: WorkspaceListItem }) => {
  const select = useCallback(() => {
    if (!workspace.isActive) {
      setActiveWorkspace(workspace.id);
    }
  }, [workspace.id, workspace.isActive]);
  return (
    <DropdownMenuItem onSelect={select}>
      <WorkspaceIcon
        id={workspace.id}
        logo={workspace.logo}
        name={workspace.name}
        size={18}
      />
      <span className="truncate">{workspace.name}</span>
      {workspace.isActive ? (
        <DropdownMenuShortcut>Current</DropdownMenuShortcut>
      ) : null}
    </DropdownMenuItem>
  );
};

// DESIGN.md 8.4: footer trigger row + 260px menu opening upward.
export const UserMenu = ({ user, onSignOut }: UserMenuProps) => {
  const { preference, setPreference } = useThemePreference();
  const { data: workspaces } = useQuery(workspacesQuery);
  const canInvite = useCan("member:invite");
  const [presence, setPresence] = useState<Presence>("online");
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const openShortcuts = useCallback(() => setShortcutsOpen(true), []);
  const handleTheme = useCallback(
    (value: string) => setPreference(value as ThemePreference),
    [setPreference]
  );
  const handlePresence = useCallback(
    (value: string) => setPresence(value as Presence),
    []
  );

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="Open user menu"
          className="hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent flex h-10 w-full items-center gap-2 rounded-md px-1.5 text-left transition-colors group-data-[collapsible=icon]:size-7.5 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
        >
          <UserAvatar
            image={user.image}
            name={user.name}
            presence={presence}
            ringClassName="ring-sidebar"
            size={26}
          />
          <span className="flex min-w-0 flex-1 flex-col group-data-[collapsible=icon]:hidden">
            <span className="text-foreground truncate text-base font-[450]">
              {user.name}
            </span>
            <span className="text-2xs text-fg-3 truncate">{user.email}</span>
          </span>
          <ChevronsUpDownIcon className="text-fg-4 size-3.5 shrink-0 group-data-[collapsible=icon]:hidden" />
        </DropdownMenuTrigger>

        <DropdownMenuContent align="start" className="w-[260px]" side="top">
          <div className="flex items-center gap-2.5 px-2 pt-2 pb-2">
            <UserAvatar
              image={user.image}
              name={user.name}
              presence={presence}
              size={36}
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-base font-semibold">
                {user.name}
              </div>
              <div className="text-fg-3 truncate text-xs">{user.email}</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 px-2 pb-1.5">
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="bg-background h-6.5 min-h-0 gap-1.5 rounded-md border px-2 text-xs">
                <span
                  className={`size-1.5 rounded-full ${presenceDot[presence]}`}
                />
                {presenceLabel[presence]}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuRadioGroup
                  onValueChange={handlePresence}
                  value={presence}
                >
                  {presenceOptions.map((option) => (
                    <DropdownMenuRadioItem key={option} value={option}>
                      <span
                        className={`size-1.5 rounded-full ${presenceDot[option]}`}
                      />
                      {presenceLabel[option]}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem
              className="bg-background h-6.5 min-h-0 rounded-md border px-2 text-xs"
              onSelect={openStatus}
            >
              Set status…
            </DropdownMenuItem>
          </div>

          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem asChild>
              <Link to="/settings/profile">
                <UserIcon />
                Profile
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link to="/settings/preferences">
                <Settings2Icon />
                Preferences
                <DropdownMenuShortcut>
                  <Kbd>⌘</Kbd>
                  <Kbd>,</Kbd>
                </DropdownMenuShortcut>
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link to="/settings/preferences">
                <BellIcon />
                Notifications
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <SunMoonIcon />
                Theme
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuRadioGroup
                  onValueChange={handleTheme}
                  value={preference}
                >
                  {themeOptions.map((option) => (
                    <DropdownMenuRadioItem
                      key={option.value}
                      value={option.value}
                    >
                      <option.icon />
                      {option.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem onSelect={openShortcuts}>
              <KeyboardIcon />
              Keyboard shortcuts
              <DropdownMenuShortcut>
                <Kbd>?</Kbd>
              </DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuGroup>

          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={openDocs}>
              <BookOpenIcon />
              Docs
              <DropdownMenuShortcut>
                <ArrowUpRightIcon className="size-3" />
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={openChangelog}>
              <SparklesIcon />
              Changelog
              <DropdownMenuShortcut>
                <span className="bg-primary size-1.5 rounded-full" />
                New
                <ArrowUpRightIcon className="size-3" />
              </DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuGroup>

          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <ArrowLeftRightIcon />
                Switch workspace
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-[220px]">
                {(workspaces ?? []).map((workspace) => (
                  <WorkspaceItem key={workspace.id} workspace={workspace} />
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            {canInvite ? (
              <DropdownMenuItem asChild>
                <Link search={{ invite: true }} to="/settings/members">
                  <UserPlusIcon />
                  Invite people
                </Link>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>

          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={onSignOut}>
              <LogOutIcon />
              Log out
              <DropdownMenuShortcut>
                <Kbd>⌥</Kbd>
                <Kbd>⇧</Kbd>
                <Kbd>Q</Kbd>
              </DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <KeyboardShortcutsDialog
        onOpenChange={setShortcutsOpen}
        open={shortcutsOpen}
      />
    </>
  );
};
