import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Capability } from "@handoff/backend/convex/permissions";
import { useQuery } from "@tanstack/react-query";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";

// Workspaces (Better Auth organizations) for the UI. Reads are reactive Convex
// queries (api.workspaces.*), so a rename, a role change or a permissions edit
// shows up everywhere immediately; writes go through authClient.organization.

/** The active workspace + the viewer's role and capabilities, or null. */
export const activeWorkspaceQuery = convexQuery(api.workspaces.active, {});
/** Every workspace the viewer belongs to (personal first). */
export const workspacesQuery = convexQuery(api.workspaces.list, {});
export const membersQuery = convexQuery(api.workspaces.members, {});
export const rolesQuery = convexQuery(api.workspaces.roles, {});

export type ActiveWorkspace = NonNullable<
  FunctionReturnType<typeof api.workspaces.active>
>;
export type WorkspaceListItem = FunctionReturnType<
  typeof api.workspaces.list
>[number];

/**
 * The active workspace (null while loading or when there is none). Use it for
 * the workspace name / icon in the shell and for permission gating.
 */
export const useActiveWorkspace = () => {
  const { data, isPending } = useQuery(activeWorkspaceQuery);
  return { workspace: data ?? null, isPending };
};

/** Whether the viewer's role in the active workspace grants `capability`. */
export const useCan = (capability: Capability): boolean => {
  const { workspace } = useActiveWorkspace();
  return workspace?.capabilities.includes(capability) ?? false;
};

/** Makes a workspace active for this session. Returns true on success. */
export const setActiveWorkspace = async (
  organizationId: string
): Promise<boolean> => {
  const { error } = await authClient.organization.setActive({
    organizationId,
  });
  if (error) {
    toast.error(authErrorMessage(error));
    return false;
  }
  return true;
};

/**
 * When the session has no (valid) active workspace, the server falls back to
 * the default one (`isFallback`); persist that choice on the session so Better
 * Auth's own endpoints agree. Mount once in the shell (WorkspaceSwitcher).
 */
export const useActiveWorkspaceSync = () => {
  const { data } = useQuery(activeWorkspaceQuery);
  const workspace = data ?? null;
  const ensureDefault = useAction(api.workspaces.ensureDefault);
  const ensured = useRef(false);
  const synced = useRef<string | null>(null);
  const fallbackId = workspace?.isFallback ? workspace.id : null;
  // `undefined` while loading; `null` = signed in but no workspace at all.
  const missing = data === null;
  // Sessions from before workspaces existed: create the personal workspace.
  useEffect(() => {
    if (missing && !ensured.current) {
      ensured.current = true;
      ensureDefault({});
    }
  }, [missing, ensureDefault]);
  useEffect(() => {
    if (!fallbackId || synced.current === fallbackId) {
      return;
    }
    synced.current = fallbackId;
    authClient.organization.setActive({ organizationId: fallbackId });
  }, [fallbackId]);
};
