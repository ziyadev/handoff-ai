import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  CheckIcon,
  ChevronDownIcon,
  CreditCardIcon,
  DownloadIcon,
  LogOutIcon,
  PlugIcon,
  PlusIcon,
  SettingsIcon,
  TerminalSquareIcon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react";
import { useCallback, useState } from "react";
import { notBuiltYet } from "#/components/nav-items.ts";
import { CreateWorkspaceDialog } from "#/components/settings/workspace/create-workspace-dialog.tsx";
import { WorkspaceIcon } from "#/components/settings/workspace/workspace-icon.tsx";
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
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { WorkspaceListItem } from "#/lib/workspace.ts";
import {
  setActiveWorkspace,
  useActiveWorkspace,
  useActiveWorkspaceSync,
  useCan,
  workspacesQuery,
} from "#/lib/workspace.ts";

// Hooks for the rest of the shell (sidebar, breadcrumbs, menus).
export { useActiveWorkspace, useCan } from "#/lib/workspace.ts";

interface WorkspaceSwitcherProps {
  email: string;
  onSignOut: () => void;
}

const openBilling = () => notBuiltYet("Billing & usage");
const openIntegrations = () => notBuiltYet("Integrations");
const downloadApp = () => notBuiltYet("Download desktop app");

const WorkspaceRow = ({ workspace }: { workspace: WorkspaceListItem }) => {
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
      />
      <span className="truncate">{workspace.name}</span>
      {workspace.personal ? <Badge variant="outline">Personal</Badge> : null}
      <DropdownMenuShortcut>
        {workspace.isActive ? (
          <CheckIcon aria-label="Current workspace" className="text-primary" />
        ) : null}
      </DropdownMenuShortcut>
    </DropdownMenuItem>
  );
};

// DESIGN.md 8.5: top-left trigger (22px tile + name + chevron) and 280px menu.
export const WorkspaceSwitcher = ({
  email,
  onSignOut,
}: WorkspaceSwitcherProps) => {
  useActiveWorkspaceSync();
  const { workspace } = useActiveWorkspace();
  const { data: workspaces } = useQuery(workspacesQuery);
  const canInvite = useCan("member:invite");
  const [createOpen, setCreateOpen] = useState(false);
  const openCreate = useCallback(() => setCreateOpen(true), []);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="Switch workspace"
          className="hover:bg-surface-3 data-[state=open]:bg-surface-3 flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-left transition-colors group-data-[collapsible=icon]:size-7.5 group-data-[collapsible=icon]:flex-none group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
        >
          {workspace ? (
            <WorkspaceIcon
              id={workspace.id}
              logo={workspace.logo}
              name={workspace.name}
            />
          ) : (
            <Skeleton className="size-[22px] shrink-0 rounded-md" />
          )}
          <span className="text-foreground min-w-0 flex-1 truncate text-base font-semibold group-data-[collapsible=icon]:hidden">
            {workspace?.name ?? ""}
          </span>
          <ChevronDownIcon className="text-fg-4 size-3 shrink-0 group-data-[collapsible=icon]:hidden" />
        </DropdownMenuTrigger>

        <DropdownMenuContent align="start" className="w-[280px]">
          <DropdownMenuLabel className="pt-1.5 font-normal tracking-normal normal-case">
            {email}
          </DropdownMenuLabel>
          <DropdownMenuGroup>
            {(workspaces ?? []).map((item) => (
              <WorkspaceRow key={item.id} workspace={item} />
            ))}
            <DropdownMenuItem className="text-fg-2" onSelect={openCreate}>
              <PlusIcon />
              Create workspace
            </DropdownMenuItem>
          </DropdownMenuGroup>

          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem asChild>
              <Link to="/settings/workspace">
                <SettingsIcon />
                Workspace settings
                <DropdownMenuShortcut>
                  <Kbd>G</Kbd>
                  <Kbd>S</Kbd>
                </DropdownMenuShortcut>
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link to="/settings/members">
                <UsersIcon />
                Members
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={openBilling}>
              <CreditCardIcon />
              Billing & usage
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
            {canInvite ? (
              <DropdownMenuItem asChild>
                <Link search={{ invite: true }} to="/settings/members">
                  <UserPlusIcon />
                  Invite people
                </Link>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onSelect={downloadApp}>
              <DownloadIcon />
              Download desktop app
            </DropdownMenuItem>
          </DropdownMenuGroup>

          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={onSignOut}>
              <LogOutIcon />
              Log out
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <CreateWorkspaceDialog onOpenChange={setCreateOpen} open={createOpen} />
    </>
  );
};
