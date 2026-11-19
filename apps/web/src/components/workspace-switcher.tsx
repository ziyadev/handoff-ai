import { Link } from "@tanstack/react-router";
import {
  ChevronDownIcon,
  CreditCardIcon,
  DownloadIcon,
  LinkIcon,
  LogOutIcon,
  PlugIcon,
  PlusIcon,
  SettingsIcon,
  TerminalSquareIcon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react";
import { useCallback } from "react";
import { toast } from "sonner";
import { WorkspaceTile } from "#/components/entity-avatars.tsx";
import { notBuiltYet } from "#/components/nav-items.ts";
import { Badge } from "#/components/ui/badge.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import type { Workspace } from "#/lib/mock-data.ts";
import {
  counts,
  currentWorkspace,
  usage,
  workspaces,
} from "#/lib/mock-data.ts";

interface WorkspaceSwitcherProps {
  email: string;
  onSignOut: () => void;
}

const createWorkspace = () => notBuiltYet("Create or join workspace");
const openMembers = () => notBuiltYet("Members");
const openBilling = () => notBuiltYet("Billing & usage");
const openIntegrations = () => notBuiltYet("Integrations");
const openInvite = () => notBuiltYet("Invite people");
const downloadApp = () => notBuiltYet("Download desktop app");
const switchWorkspace = (name: string) => notBuiltYet(`Switch to ${name}`);
const copyWorkspaceUrl = () => {
  toast("Workspace URL copied");
};

const WorkspaceRow = ({
  workspace,
  index,
}: {
  index: number;
  workspace: Workspace;
}) => {
  const select = useCallback(
    () => switchWorkspace(workspace.name),
    [workspace.name]
  );
  return (
    <DropdownMenuItem onSelect={select}>
      <WorkspaceTile color={workspace.color} name={workspace.name} />
      <span className="truncate">{workspace.name}</span>
      <Badge variant="outline">{workspace.plan}</Badge>
      <DropdownMenuShortcut>
        {workspace.unread ? (
          <span className="bg-primary size-1.5 rounded-full" />
        ) : null}
        {workspace.id === currentWorkspace.id ? (
          <span className="text-primary">✓</span>
        ) : null}
        <Kbd>⌘⌃{index + 1}</Kbd>
      </DropdownMenuShortcut>
    </DropdownMenuItem>
  );
};

// DESIGN.md 8.5: top-left trigger (22px tile + name + chevron) and 280px menu.
export const WorkspaceSwitcher = ({
  email,
  onSignOut,
}: WorkspaceSwitcherProps) => (
  <DropdownMenu>
    <DropdownMenuTrigger
      aria-label="Switch workspace"
      className="hover:bg-surface-3 data-[state=open]:bg-surface-3 flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-left transition-colors group-data-[collapsible=icon]:size-7.5 group-data-[collapsible=icon]:flex-none group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
    >
      <WorkspaceTile
        color={currentWorkspace.color}
        name={currentWorkspace.name}
      />
      <span className="text-foreground min-w-0 flex-1 truncate text-base font-semibold group-data-[collapsible=icon]:hidden">
        {currentWorkspace.name}
      </span>
      <ChevronDownIcon className="text-fg-4 size-3 shrink-0 group-data-[collapsible=icon]:hidden" />
    </DropdownMenuTrigger>

    <DropdownMenuContent align="start" className="w-[280px]">
      <DropdownMenuLabel className="pt-1.5 font-normal tracking-normal normal-case">
        {email}
      </DropdownMenuLabel>
      <DropdownMenuGroup>
        {workspaces.map((workspace, index) => (
          <WorkspaceRow
            index={index}
            key={workspace.id}
            workspace={workspace}
          />
        ))}
        <DropdownMenuItem className="text-fg-2" onSelect={createWorkspace}>
          <PlusIcon />
          Create or join workspace
        </DropdownMenuItem>
      </DropdownMenuGroup>

      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem asChild>
          <Link to="/settings">
            <SettingsIcon />
            Workspace settings
            <DropdownMenuShortcut>
              <Kbd>G</Kbd>
              <Kbd>S</Kbd>
            </DropdownMenuShortcut>
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={openMembers}>
          <UsersIcon />
          Members
          <DropdownMenuShortcut className="tabular-nums">
            {counts.members}
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={openBilling}>
          <CreditCardIcon />
          Billing & usage
          <DropdownMenuShortcut className="tabular-nums">
            {usage.minutesUsed.toLocaleString()}/
            {usage.minutesTotal.toLocaleString()} min
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/harnesses">
            <TerminalSquareIcon />
            Harnesses & runners
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={openIntegrations}>
          <PlugIcon />
          Integrations
        </DropdownMenuItem>
      </DropdownMenuGroup>

      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem onSelect={openInvite}>
          <UserPlusIcon />
          Invite people
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={copyWorkspaceUrl}>
          <LinkIcon />
          Copy workspace URL
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={downloadApp}>
          <DownloadIcon />
          Download desktop app
        </DropdownMenuItem>
      </DropdownMenuGroup>

      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem onSelect={onSignOut}>
          <LogOutIcon />
          Log out of {currentWorkspace.name}
        </DropdownMenuItem>
      </DropdownMenuGroup>
    </DropdownMenuContent>
  </DropdownMenu>
);
