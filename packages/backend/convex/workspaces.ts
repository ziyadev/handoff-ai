import { ConvexError, v } from "convex/values";
import { components } from "./_generated/api";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { action, internalMutation, mutation, query } from "./_generated/server";
import { authComponent, ensureDefaultWorkspace } from "./auth";
import { deleteWorkspaceGithub } from "./githubCleanup";
import {
  deleteMemberHarnesses,
  deleteWorkspaceHarnesses,
} from "./harnessCleanup";
import { deleteWorkspaceIntegrations } from "./integrationCleanup";
import { profileBodyOf } from "./memberProfileModel";
import type { PermissionMap } from "./permissions";
import {
  CAPABILITIES,
  capabilitiesFromPermissions,
  DYNAMIC_ROLES,
  effectivePermissions,
  hasCapability,
  isValidSlug,
  OWNER_ROLE,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  roleAuthorizes,
} from "./permissions";
import {
  ALLOWED_AVATAR_TYPES,
  getAvatarUrl,
  MAX_AVATAR_BYTES,
} from "./profile";
import { deleteWorkspaceRoutines, pauseMemberRoutines } from "./routineCleanup";
import { deleteWorkspaceSignals } from "./signalCleanup";
import {
  deleteMemberTeamData,
  deleteWorkspaceTeam,
  unassignMember,
} from "./teamCleanup";
import {
  availabilityOf,
  isGuestRole,
  memberLoad,
  ownsOf,
  profileRows,
  repositoryNames,
  workloadOf,
} from "./teamWorkload";
import { deleteWorkspaceThreads } from "./threadCleanup";

// Workspaces (Better Auth organizations) for the web app.
// Reads are reactive Convex queries over the betterAuth component; writes
// that Better Auth owns (create, rename, invite, change role, leave, edit
// roles, ...) go through Better Auth's endpoints from the client, which
// enforce the same access control (permissions.ts). The workspace icon lives
// in Convex storage and is written here, behind `requirePermission`.

const MAX_ICON_ROWS = 10;

const workspaceFields = {
  id: v.string(),
  name: v.string(),
  slug: v.string(),
  logo: v.union(v.string(), v.null()),
  personal: v.boolean(),
  createdAt: v.number(),
};

const permissionMapValidator = v.record(v.string(), v.array(v.string()));

const findIconRows = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string
) =>
  await ctx.db
    .query("workspaceIcons")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_ICON_ROWS);

const iconUrl = async (
  ctx: QueryCtx | MutationCtx,
  organization: { id: string; logo: string | null }
) => {
  const [row] = await findIconRows(ctx, organization.id);
  const url = row ? await ctx.storage.getUrl(row.storageId) : null;
  return url ?? organization.logo;
};

const deleteIcons = async (ctx: MutationCtx, organizationId: string) => {
  const rows = await findIconRows(ctx, organizationId);
  await Promise.all(
    rows.map(async (row) => {
      await ctx.storage.delete(row.storageId);
      await ctx.db.delete("workspaceIcons", row._id);
    })
  );
};

/**
 * The signed-in user's current workspace: the session's active organization,
 * or (when unset or no longer a member) their default workspace with
 * `isFallback: true` so the client can make it active.
 */
export const resolveActive = async (ctx: QueryCtx | MutationCtx) => {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    return null;
  }
  const session = await ctx.runQuery(
    components.betterAuth.workspace.sessionContext,
    { sessionId: String(identity.sessionId) }
  );
  if (!session) {
    return null;
  }
  const { userId } = session;
  const accessFor = async (organizationId: string) =>
    await ctx.runQuery(components.betterAuth.workspace.memberAccess, {
      organizationId,
      userId,
    });
  let access = session.activeOrganizationId
    ? await accessFor(session.activeOrganizationId)
    : null;
  let isFallback = false;
  if (!access) {
    const fallback = await ctx.runQuery(
      components.betterAuth.workspace.defaultOrganization,
      { userId }
    );
    if (fallback.organizationId) {
      access = await accessFor(fallback.organizationId);
      isFallback = true;
    }
  }
  if (!access) {
    return { userId, access: null } as const;
  }
  const permissions = effectivePermissions(access.role, access.dynamicRoles);
  return { userId, access, permissions, isFallback } as const;
};

export const requireActive = async (ctx: QueryCtx | MutationCtx) => {
  const current = await resolveActive(ctx);
  if (!current?.access) {
    throw new ConvexError("No active workspace.");
  }
  return current;
};

/**
 * Mutation guard for the active workspace. Decides from the membership and
 * role rows `resolveActive` just read (same rules as Better Auth's
 * hasPermission, see permissions.roleAuthorizes) instead of building a Better
 * Auth instance per call.
 *
 * The Convex token outlives its session by up to its own lifetime, and
 * `resolveActive` only checks that the session row exists, so expiry is
 * enforced here: `safeGetAuthUser` returns a user only while that row's
 * `expiresAt` is in the future and the account still exists. Everything is
 * read in the calling mutation's transaction, so a revoked session, a removed
 * member or an edited role is refused by the very next call.
 */
export const requirePermission = async (
  ctx: MutationCtx,
  permissions: PermissionMap
) => {
  const [current, user] = await Promise.all([
    requireActive(ctx),
    authComponent.safeGetAuthUser(ctx),
  ]);
  if (user?._id !== current.userId) {
    throw new ConvexError("Your session has expired. Sign in again.");
  }
  const { role, dynamicRoles } = current.access;
  if (!roleAuthorizes(role, dynamicRoles, permissions)) {
    throw new ConvexError("You don't have permission to do that.");
  }
  return current;
};

/** The current workspace with the viewer's role and capabilities (null when signed out or workspace-less). */
export const active = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      ...workspaceFields,
      memberId: v.string(),
      role: v.string(),
      roleLabel: v.string(),
      capabilities: v.array(v.string()),
      permissions: permissionMapValidator,
      isFallback: v.boolean(),
    })
  ),
  handler: async (ctx) => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      return null;
    }
    const { access, permissions, isFallback } = current;
    const { organization } = access;
    return {
      ...organization,
      logo: await iconUrl(ctx, organization),
      memberId: access.memberId,
      role: access.role,
      roleLabel: ROLE_LABELS[access.role] ?? access.role,
      capabilities: capabilitiesFromPermissions(permissions),
      permissions,
      isFallback,
    };
  },
});

/** Every workspace the signed-in user belongs to (personal first). */
export const list = query({
  args: {},
  returns: v.array(
    v.object({ ...workspaceFields, role: v.string(), isActive: v.boolean() })
  ),
  handler: async (ctx) => {
    const current = await resolveActive(ctx);
    if (!current) {
      return [];
    }
    const rows = await ctx.runQuery(
      components.betterAuth.workspace.listUserOrganizations,
      { userId: current.userId }
    );
    const activeId = current.access?.organization.id;
    return await Promise.all(
      rows.map(async (row) => ({
        ...row.organization,
        logo: await iconUrl(ctx, row.organization),
        role: row.role,
        isActive: row.organization.id === activeId,
      }))
    );
  },
});

/** A member's ownership summary on the Members page (docs/plans/team-launch.md 2.8). */
const ownershipSummaryValidator = v.object({
  /** "billing", "acme/web", "acme/api: src/payments/**". */
  owns: v.array(v.string()),
  skills: v.array(v.string()),
  availability: v.union(
    v.literal("available"),
    v.literal("limited"),
    v.literal("away")
  ),
  /** Away right now (`awayUntil` ahead, or `away` with no end date). */
  away: v.boolean(),
  awayUntil: v.optional(v.number()),
  load: v.number(),
  /** Effective capacity (halved when limited, 0 when away). */
  capacity: v.number(),
  /** "6/10". */
  loadText: v.string(),
  overloaded: v.boolean(),
});

/**
 * Ownership chips, availability and load per member (guests: null). Away is
 * judged at `now`; without it `awayUntil` is ignored and only availability
 * `away` counts.
 */
const ownershipSummaries = async (
  ctx: QueryCtx,
  organizationId: string,
  rows: readonly { role: string; userId: string }[],
  now: number | undefined
) => {
  const profiles = await profileRows(ctx, organizationId);
  return await Promise.all(
    rows.map(async (row) => {
      if (isGuestRole(row.role)) {
        return null;
      }
      const stored = profileBodyOf(profiles.get(row.userId) ?? null);
      const { awayUntil: _ignored, ...timeless } = stored;
      const profile = now === undefined ? timeless : stored;
      const at = now ?? 0;
      const [names, work] = await Promise.all([
        repositoryNames(ctx, profile.ownership),
        workloadOf(ctx, organizationId, row.userId),
      ]);
      const state = availabilityOf(profile, at);
      const load = memberLoad(work.load, profile, at);
      return {
        owns: ownsOf(profile, names),
        skills: profile.skills,
        availability: state.availability,
        away: state.away,
        ...(state.awayUntil === undefined
          ? {}
          : { awayUntil: state.awayUntil }),
        load: load.load,
        capacity: load.capacity,
        loadText: load.loadText,
        overloaded: load.overloaded,
      };
    })
  );
};

/**
 * Members of the current workspace, each with an ownership summary (pass
 * `now` so "away until" is judged), and (for members who can invite) its
 * pending invitations.
 */
export const members = query({
  args: { now: v.optional(v.number()) },
  returns: v.union(
    v.null(),
    v.object({
      members: v.array(
        v.object({
          memberId: v.string(),
          userId: v.string(),
          role: v.string(),
          createdAt: v.number(),
          name: v.string(),
          email: v.string(),
          image: v.union(v.string(), v.null()),
          isViewer: v.boolean(),
          /** null for guests (no profile). */
          ownership: v.union(v.null(), ownershipSummaryValidator),
        })
      ),
      invitations: v.union(
        v.null(),
        v.array(
          v.object({
            id: v.string(),
            email: v.string(),
            role: v.string(),
            expiresAt: v.number(),
            createdAt: v.number(),
            inviterName: v.string(),
          })
        )
      ),
    })
  ),
  handler: async (ctx, { now }) => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      return null;
    }
    const organizationId = current.access.organization.id;
    const rows = await ctx.runQuery(
      components.betterAuth.workspace.listMembers,
      { organizationId }
    );
    const summaries = await ownershipSummaries(ctx, organizationId, rows, now);
    const memberRows = await Promise.all(
      rows.map(async (row, index) => ({
        ...row,
        image: (await getAvatarUrl(ctx, row.userId)) ?? row.image,
        isViewer: row.userId === current.userId,
        ownership: summaries[index] ?? null,
      }))
    );
    // Owners first, then by join date.
    memberRows.sort(
      (a, b) =>
        Number(b.role.includes(OWNER_ROLE)) -
          Number(a.role.includes(OWNER_ROLE)) || a.createdAt - b.createdAt
    );
    const canInvite = hasCapability(current.permissions, "member:invite");
    const invitations = canInvite
      ? await ctx.runQuery(
          components.betterAuth.workspace.listPendingInvitations,
          { organizationId }
        )
      : null;
    return { members: memberRows, invitations };
  },
});

/** Roles x capabilities matrix of the current workspace. */
export const roles = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      canManage: v.boolean(),
      capabilities: v.array(
        v.object({ id: v.string(), label: v.string(), description: v.string() })
      ),
      roles: v.array(
        v.object({
          role: v.string(),
          label: v.string(),
          description: v.string(),
          locked: v.boolean(),
          capabilities: v.array(v.string()),
          permission: permissionMapValidator,
        })
      ),
    })
  ),
  handler: async (ctx) => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      return null;
    }
    const rows = await ctx.runQuery(components.betterAuth.workspace.listRoles, {
      organizationId: current.access.organization.id,
    });
    const order = (role: string) => {
      const index = (DYNAMIC_ROLES as readonly string[]).indexOf(role);
      return index === -1 ? DYNAMIC_ROLES.length : index;
    };
    const dynamic = rows
      .map((row) => {
        const permission = effectivePermissions(row.role, [row]);
        return {
          role: row.role,
          label: ROLE_LABELS[row.role] ?? row.role,
          description: ROLE_DESCRIPTIONS[row.role] ?? "",
          locked: false,
          capabilities: capabilitiesFromPermissions(permission),
          permission,
        };
      })
      .sort((a, b) => order(a.role) - order(b.role));
    const ownerPermissions = effectivePermissions(OWNER_ROLE, []);
    return {
      canManage: hasCapability(current.permissions, "role:manage"),
      capabilities: CAPABILITIES.map(({ id, label, description }) => ({
        id,
        label,
        description,
      })),
      roles: [
        {
          role: OWNER_ROLE,
          label: ROLE_LABELS.owner,
          description: ROLE_DESCRIPTIONS.owner,
          locked: true,
          capabilities: capabilitiesFromPermissions(ownerPermissions),
          permission: ownerPermissions,
        },
        ...dynamic,
      ],
    };
  },
});

/** Whether a workspace URL slug is free (and well-formed). */
export const isSlugAvailable = query({
  args: { slug: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { slug }) => {
    const user = await authComponent.safeGetAuthUser(ctx);
    if (!(user && isValidSlug(slug))) {
      return false;
    }
    return !(await ctx.runQuery(components.betterAuth.workspace.isSlugTaken, {
      slug,
    }));
  },
});

const maskEmail = (email: string) => {
  const [local = "", domain = ""] = email.split("@");
  return `${local.slice(0, 1)}***@${domain}`;
};

/** Invitation details for /invite/$invitationId (signed-in users only). */
export const invitation = query({
  args: { invitationId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      id: v.string(),
      email: v.string(),
      role: v.string(),
      roleLabel: v.string(),
      status: v.string(),
      expiresAt: v.number(),
      workspace: v.object(workspaceFields),
      inviterName: v.string(),
      isRecipient: v.boolean(),
      isMember: v.boolean(),
    })
  ),
  handler: async (ctx, { invitationId }) => {
    const user = await authComponent.safeGetAuthUser(ctx);
    if (!user) {
      return null;
    }
    const preview = await ctx.runQuery(
      components.betterAuth.workspace.invitationPreview,
      { invitationId }
    );
    if (!preview) {
      return null;
    }
    const isRecipient =
      preview.email.toLowerCase() === user.email.toLowerCase();
    const membership = await ctx.runQuery(
      components.betterAuth.workspace.memberAccess,
      { organizationId: preview.organization.id, userId: user._id }
    );
    return {
      id: preview.id,
      email: isRecipient ? preview.email : maskEmail(preview.email),
      role: preview.role,
      roleLabel: ROLE_LABELS[preview.role] ?? preview.role,
      status: preview.status,
      expiresAt: preview.expiresAt,
      workspace: {
        ...preview.organization,
        logo: await iconUrl(ctx, preview.organization),
      },
      inviterName: preview.inviterName,
      isRecipient,
      isMember: membership !== null,
    };
  },
});

const WORKSPACE_UPDATE: PermissionMap = { workspace: ["update"] };

/** Short-lived upload URL for a new workspace icon. */
export const generateIconUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    await requirePermission(ctx, WORKSPACE_UPDATE);
    return await ctx.storage.generateUploadUrl();
  },
});

/** Makes an uploaded file the current workspace's icon. */
export const saveIcon = mutation({
  args: { storageId: v.id("_storage") },
  returns: v.null(),
  handler: async (ctx, { storageId }) => {
    const current = await requirePermission(ctx, WORKSPACE_UPDATE).catch(
      async (error: unknown) => {
        await ctx.storage.delete(storageId);
        throw error;
      }
    );
    const file = await ctx.db.system.get("_storage", storageId);
    if (!file) {
      throw new ConvexError("Upload not found. Try again.");
    }
    const isAllowedType = ALLOWED_AVATAR_TYPES.includes(file.contentType ?? "");
    if (!isAllowedType || file.size > MAX_AVATAR_BYTES) {
      await ctx.storage.delete(storageId);
      throw new ConvexError("Use a PNG, JPEG, WebP or GIF image up to 2 MB.");
    }
    const organizationId = current.access.organization.id;
    await deleteIcons(ctx, organizationId);
    await ctx.db.insert("workspaceIcons", { organizationId, storageId });
    return null;
  },
});

/** Removes the current workspace's icon (the letter tile shows again). */
export const removeIcon = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const current = await requirePermission(ctx, WORKSPACE_UPDATE);
    await deleteIcons(ctx, current.access.organization.id);
    return null;
  },
});

/**
 * Creates the signed-in user's personal workspace when they have none (live
 * sessions from before workspaces existed; new sessions get it on sign-in).
 * Returns the default workspace id.
 */
export const ensureDefault = action({
  args: {},
  returns: v.union(v.string(), v.null()),
  handler: async (ctx) => {
    const user = await authComponent.safeGetAuthUser(ctx);
    if (!user) {
      return null;
    }
    return await ensureDefaultWorkspace(ctx, user._id);
  },
});

/** Cleanup after Better Auth deletes a workspace (afterDeleteOrganization). */
export const deleteWorkspaceData = internalMutation({
  args: { organizationId: v.string() },
  returns: v.null(),
  handler: async (ctx, { organizationId }) => {
    await deleteIcons(ctx, organizationId);
    await deleteWorkspaceIntegrations(ctx, organizationId);
    await deleteWorkspaceHarnesses(ctx, organizationId);
    await deleteWorkspaceGithub(ctx, organizationId);
    await deleteWorkspaceTeam(ctx, organizationId);
    await deleteWorkspaceSignals(ctx, organizationId);
    await deleteWorkspaceRoutines(ctx, organizationId);
    await deleteWorkspaceThreads(ctx, organizationId);
    await ctx.runMutation(
      components.betterAuth.workspace.deleteOrganizationData,
      { organizationId }
    );
    return null;
  },
});

/**
 * Cleanup after a member leaves or is removed (Better Auth
 * afterRemoveMember / leave): their profile, backups naming them and their
 * thread assignments (teamCleanup.deleteMemberTeamData), and their harness
 * connections there: rows, runtime credentials, and the open sessions
 * running on their account (harnessCleanup.deleteMemberHarnesses); the
 * routines they own pause (routineCleanup.pauseMemberRoutines).
 */
export const memberRemoved = internalMutation({
  args: { organizationId: v.string(), userId: v.string() },
  returns: v.null(),
  handler: async (ctx, { organizationId, userId }) => {
    await deleteMemberTeamData(ctx, organizationId, userId);
    await deleteMemberHarnesses(ctx, organizationId, userId);
    await pauseMemberRoutines(ctx, organizationId, userId);
    return null;
  },
});

/** Continues unassigning a removed member's threads (batches). */
export const unassignRemovedMember = internalMutation({
  args: { organizationId: v.string(), userId: v.string() },
  returns: v.null(),
  handler: async (ctx, { organizationId, userId }) => {
    await unassignMember(ctx, organizationId, userId);
    return null;
  },
});

/** Account deletion cleanup (user.onDelete trigger). */
export const deleteForUser = internalMutation({
  args: { userId: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    const memberships = await ctx.runQuery(
      components.betterAuth.workspace.listUserOrganizations,
      { userId }
    );
    for (const row of memberships) {
      // biome-ignore lint/performance/noAwaitInLoops: one pass per workspace of the user.
      await deleteMemberTeamData(ctx, row.organization.id, userId);
    }
    const deleted = await ctx.runMutation(
      components.betterAuth.workspace.removeUser,
      { userId }
    );
    await Promise.all(
      deleted.map((organizationId) => deleteIcons(ctx, organizationId))
    );
    return null;
  },
});
