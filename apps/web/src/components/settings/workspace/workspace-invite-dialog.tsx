import { OWNER_ROLE, parseRoleList } from "@handoff/backend/convex/permissions";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { RoleOption } from "#/components/settings/workspace/invite-dialog.tsx";
import { InviteDialog } from "#/components/settings/workspace/invite-dialog.tsx";
import type { ActiveWorkspace } from "#/lib/workspace.ts";
import { rolesQuery, useActiveWorkspace } from "#/lib/workspace.ts";

/** Roles the viewer may hand out when inviting. */
export const useRoleOptions = (
  workspace: ActiveWorkspace | null
): RoleOption[] => {
  const { data } = useQuery(rolesQuery);
  return useMemo(() => {
    const viewerIsOwner = workspace
      ? parseRoleList(workspace.role).includes(OWNER_ROLE)
      : false;
    return (
      (data?.roles ?? [])
        // Only owners hand out ownership, and never in a personal workspace.
        .filter(
          (role) =>
            role.role !== OWNER_ROLE || (viewerIsOwner && !workspace?.personal)
        )
        .map((role) => ({ value: role.role, label: role.label }))
    );
  }, [data, workspace]);
};

interface WorkspaceInviteDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/** The workspace invite dialog, wired to the active workspace. */
export const WorkspaceInviteDialog = ({
  onOpenChange,
  open,
}: WorkspaceInviteDialogProps) => {
  const { workspace } = useActiveWorkspace();
  const roleOptions = useRoleOptions(workspace);
  if (!workspace) {
    return null;
  }
  return (
    <InviteDialog
      onOpenChange={onOpenChange}
      open={open}
      organizationId={workspace.id}
      roleOptions={roleOptions}
      workspaceName={workspace.name}
    />
  );
};
