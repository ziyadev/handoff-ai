import {
  Add01Icon,
  ArrowDown01Icon,
  Logout01Icon,
  Plug01Icon,
  Settings01Icon,
  Tick02Icon,
  UserAdd01Icon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { lazy, Suspense, useCallback, useState } from "react";
import { CONNECTIONS_PATH } from "#/components/nav-items.ts";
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
import { Icon } from "#/components/ui/icon.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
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

const CreateWorkspaceDialog = lazy(() =>
  import("#/components/settings/workspace/create-workspace-dialog.tsx").then(
    (module) => ({ default: module.CreateWorkspaceDialog })
  )
);

interface WorkspaceSwitcherProps {
  email: string;
  onSignOut: () => void;
}

const RECORD_PATH = /^\/(?:agents|orchestrators|routines|sessions|threads)\/./u;

const WorkspaceRow = ({ workspace }: { workspace: WorkspaceListItem }) => {
  const navigate = useNavigate();
  const router = useRouter();
  const select = useCallback(async () => {
    if (workspace.isActive) {
      return;
    }
    // HND-1 here is another thread there: leave pages about one record.
    if (RECORD_PATH.test(router.state.location.pathname)) {
      await navigate({ to: "/dashboard" });
    }
    await setActiveWorkspace(workspace.id);
  }, [navigate, router, workspace.id, workspace.isActive]);
  return (
    <DropdownMenuItem onSelect={select}>
      <WorkspaceIcon logo={workspace.logo} name={workspace.name} />
      <span className="truncate">{workspace.name}</span>
      {workspace.personal ? <Badge variant="outline">Personal</Badge> : null}
      <DropdownMenuShortcut>
        {workspace.isActive ? (
          <Icon
            aria-label="Current workspace"
            className="text-primary"
            icon={Tick02Icon}
          />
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
  // Stays mounted once opened, so closing can animate out.
  const [createLoaded, setCreateLoaded] = useState(false);
  const openCreate = useCallback(() => {
    setCreateLoaded(true);
    setCreateOpen(true);
  }, []);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="Switch workspace"
          className="hover:bg-surface-3 data-[state=open]:bg-surface-3 flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-left transition-colors group-data-[collapsible=icon]:size-7.5 group-data-[collapsible=icon]:flex-none group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
        >
          {workspace ? (
            <WorkspaceIcon logo={workspace.logo} name={workspace.name} />
          ) : (
            <Skeleton className="size-[24px] shrink-0 rounded-md" />
          )}
          <span className="text-foreground min-w-0 flex-1 truncate text-base font-semibold group-data-[collapsible=icon]:hidden">
            {workspace?.name ?? ""}
          </span>
          <Icon
            className="text-fg-4 size-3 shrink-0 group-data-[collapsible=icon]:hidden"
            icon={ArrowDown01Icon}
          />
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
              <Icon icon={Add01Icon} />
              Create workspace
            </DropdownMenuItem>
          </DropdownMenuGroup>

          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem asChild>
              <Link to="/settings/workspace">
                <Icon icon={Settings01Icon} />
                Workspace settings
                <DropdownMenuShortcut>
                  <Kbd>G</Kbd>
                  <Kbd>S</Kbd>
                </DropdownMenuShortcut>
              </Link>
            </DropdownMenuItem>
            {/* The desktop app has one person: no team to manage. */}
            {IS_DESKTOP ? null : (
              <DropdownMenuItem asChild>
                <Link to="/settings/members">
                  <Icon icon={UserMultipleIcon} />
                  Members
                </Link>
              </DropdownMenuItem>
            )}
            {canInvite && !IS_DESKTOP ? (
              <DropdownMenuItem asChild>
                <Link search={{ invite: true }} to="/settings/members">
                  <Icon icon={UserAdd01Icon} />
                  Invite people
                </Link>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem asChild>
              <Link to={CONNECTIONS_PATH}>
                <Icon icon={Plug01Icon} />
                Connections
              </Link>
            </DropdownMenuItem>
          </DropdownMenuGroup>

          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={onSignOut}>
              <Icon icon={Logout01Icon} />
              Log out
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Suspense>
        {createLoaded ? (
          <CreateWorkspaceDialog
            onOpenChange={setCreateOpen}
            open={createOpen}
          />
        ) : null}
      </Suspense>
    </>
  );
};
