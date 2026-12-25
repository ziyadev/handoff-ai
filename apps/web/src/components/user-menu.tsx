import {
  ArrowLeftRightIcon,
  ComputerIcon,
  FilterHorizontalIcon,
  KeyboardIcon,
  Logout01Icon,
  Moon02Icon,
  Notification01Icon,
  Sun03Icon,
  SunMoonIcon,
  UnfoldMoreIcon,
  UserAdd01Icon,
  UserIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useCallback, useState } from "react";
import type { Presence } from "#/components/entity-avatars.tsx";
import { UserAvatar } from "#/components/entity-avatars.tsx";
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
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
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
  id: string;
  image?: string | null;
  name: string;
}

export interface UserMenuProps {
  onSignOut: () => void;
  user: UserMenuUser;
}

interface UserMenuTriggerProps {
  /** Desktop app: one short row (avatar and name), no account card. */
  compact?: boolean;
}

/** The app shell owns the shortcuts dialog (app-shell.tsx) and listens for this. */
const openShortcuts = () => {
  window.dispatchEvent(new Event("handoff:open-shortcuts"));
};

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
  icon: AppIcon;
  label: string;
  value: ThemePreference;
}[] = [
  { value: "system", label: "System", icon: ComputerIcon },
  { value: "light", label: "Light", icon: Sun03Icon },
  { value: "dark", label: "Dark", icon: Moon02Icon },
];

const WorkspaceItem = ({ workspace }: { workspace: WorkspaceListItem }) => {
  const select = useCallback(() => {
    if (!workspace.isActive) {
      setActiveWorkspace(workspace.id);
    }
  }, [workspace.id, workspace.isActive]);
  return (
    <DropdownMenuItem onSelect={select}>
      <WorkspaceIcon logo={workspace.logo} name={workspace.name} size={18} />
      <span className="truncate">{workspace.name}</span>
      {workspace.isActive ? (
        <DropdownMenuShortcut>Current</DropdownMenuShortcut>
      ) : null}
    </DropdownMenuItem>
  );
};

// DESIGN.md 8.4: footer trigger row + 260px menu opening upward.
const FullTrigger = ({
  presence,
  user,
}: {
  presence: Presence;
  user: UserMenuUser;
}) => (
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
      userId={user.id}
    />
    <span className="flex min-w-0 flex-1 flex-col group-data-[collapsible=icon]:hidden">
      <span className="text-foreground truncate text-base font-[450]">
        {user.name}
      </span>
      <span className="text-2xs text-fg-3 truncate">{user.email}</span>
    </span>
    <Icon
      className="text-fg-4 size-3.5 shrink-0 group-data-[collapsible=icon]:hidden"
      icon={UnfoldMoreIcon}
    />
  </DropdownMenuTrigger>
);

const CompactTrigger = ({ user }: { user: UserMenuUser }) => (
  <DropdownMenuTrigger
    aria-label="Open user menu"
    className="hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent text-sidebar-foreground flex h-7.5 w-full items-center gap-2 rounded-md px-1.5 text-left transition-colors group-data-[collapsible=icon]:size-7.5 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
  >
    <UserAvatar
      image={user.image}
      name={user.name}
      size={20}
      userId={user.id}
    />
    <span className="min-w-0 flex-1 truncate text-base font-[450] group-data-[collapsible=icon]:hidden">
      {user.name}
    </span>
  </DropdownMenuTrigger>
);

export const UserMenu = ({
  compact = false,
  user,
  onSignOut,
}: UserMenuProps & UserMenuTriggerProps) => {
  const { preference, setPreference } = useThemePreference();
  const { data: workspaces } = useQuery(workspacesQuery);
  const canInvite = useCan("member:invite");
  const [presence, setPresence] = useState<Presence>("online");

  const handleTheme = useCallback(
    (value: string) => setPreference(value as ThemePreference),
    [setPreference]
  );
  const handlePresence = useCallback(
    (value: string) => setPresence(value as Presence),
    []
  );

  return (
    <DropdownMenu>
      {compact ? (
        <CompactTrigger user={user} />
      ) : (
        <FullTrigger presence={presence} user={user} />
      )}

      <DropdownMenuContent align="start" className="w-[260px]" side="top">
        <div className="flex items-center gap-2.5 px-2 pt-2 pb-2">
          <UserAvatar
            image={user.image}
            name={user.name}
            presence={IS_DESKTOP ? undefined : presence}
            size={36}
            userId={user.id}
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-base font-semibold">{user.name}</div>
            <div className="text-fg-3 truncate text-xs">{user.email}</div>
          </div>
        </div>
        {IS_DESKTOP ? null : (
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
          </div>
        )}

        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem asChild>
            <Link to="/settings/profile">
              <Icon icon={UserIcon} />
              Profile
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to="/settings/preferences">
              <Icon icon={FilterHorizontalIcon} />
              Preferences
              <DropdownMenuShortcut>
                <Kbd>⌘</Kbd>
                <Kbd>,</Kbd>
              </DropdownMenuShortcut>
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to="/settings/preferences">
              <Icon icon={Notification01Icon} />
              Notifications
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Icon icon={SunMoonIcon} />
              Mode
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
                    <Icon icon={option.icon} />
                    {option.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem onSelect={openShortcuts}>
            <Icon icon={KeyboardIcon} />
            Keyboard shortcuts
            <DropdownMenuShortcut>
              <Kbd>?</Kbd>
            </DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuGroup>

        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Icon icon={ArrowLeftRightIcon} />
              Switch workspace
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-[220px]">
              {(workspaces ?? []).map((workspace) => (
                <WorkspaceItem key={workspace.id} workspace={workspace} />
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {canInvite && !IS_DESKTOP ? (
            <DropdownMenuItem asChild>
              <Link search={{ invite: true }} to="/settings/members">
                <Icon icon={UserAdd01Icon} />
                Invite people
              </Link>
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuGroup>

        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onSelect={onSignOut}>
            <Icon icon={Logout01Icon} />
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
  );
};
