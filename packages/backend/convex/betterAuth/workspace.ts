import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";

// Reactive reads (and a few bulk writes) over Better Auth's organization
// tables. Component functions are never exposed to the internet; the app
// wraps them in convex/workspaces.ts, which authorizes every call.
// Writes that Better Auth owns (create/update/delete workspace, invite,
// change role, ...) go through Better Auth's endpoints instead.

const MAX_MEMBERSHIPS = 100;
const MAX_MEMBERS = 500;
const MAX_INVITATIONS = 100;
const MAX_ROLES = 50;

const organizationSummary = v.object({
  id: v.string(),
  name: v.string(),
  slug: v.string(),
  logo: v.union(v.string(), v.null()),
  personal: v.boolean(),
  createdAt: v.number(),
});

const isPersonal = (metadata: string | null | undefined) => {
  if (!metadata) {
    return false;
  }
  try {
    const parsed: unknown = JSON.parse(metadata);
    return (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { personal?: unknown }).personal === true
    );
  } catch {
    return false;
  }
};

const isOwner = (role: string) =>
  role
    .split(",")
    .map((name) => name.trim())
    .includes("owner");

const summarize = (org: Doc<"organization">) => ({
  id: org._id as string,
  name: org.name,
  slug: org.slug,
  logo: org.logo ?? null,
  personal: isPersonal(org.metadata),
  createdAt: org.createdAt,
});

const getOrganization = async (ctx: QueryCtx, organizationId: string) => {
  const id = ctx.db.normalizeId("organization", organizationId);
  return id ? await ctx.db.get(id) : null;
};

const membershipsOf = async (ctx: QueryCtx, userId: string) =>
  await ctx.db
    .query("member")
    .withIndex("userId", (q) => q.eq("userId", userId))
    .take(MAX_MEMBERSHIPS);

/** The user's memberships joined with their organizations (oldest first). */
const membershipsWithOrgs = async (ctx: QueryCtx, userId: string) => {
  const memberships = await membershipsOf(ctx, userId);
  const orgs = await Promise.all(
    memberships.map((membership) =>
      getOrganization(ctx, membership.organizationId)
    )
  );
  return memberships.flatMap((membership, index) => {
    const org = orgs[index];
    return org ? [{ membership, org }] : [];
  });
};

/** The user's default workspace: their personal one, else the oldest membership. */
export const defaultOrganization = query({
  args: { userId: v.string() },
  returns: v.object({
    organizationId: v.union(v.string(), v.null()),
    user: v.union(v.null(), v.object({ name: v.string(), email: v.string() })),
  }),
  handler: async (ctx, { userId }) => {
    const id = ctx.db.normalizeId("user", userId);
    const user = id ? await ctx.db.get(id) : null;
    const rows = await membershipsWithOrgs(ctx, userId);
    const personal = rows.find(
      ({ membership, org }) =>
        isPersonal(org.metadata) && isOwner(membership.role)
    );
    const chosen = personal ?? rows[0];
    return {
      organizationId: chosen ? (chosen.org._id as string) : null,
      user: user ? { name: user.name, email: user.email } : null,
    };
  },
});

export const isSlugTaken = query({
  args: { slug: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { slug }) =>
    (await ctx.db
      .query("organization")
      .withIndex("slug", (q) => q.eq("slug", slug))
      .first()) !== null,
});

/** Session fields the app needs (never the token). */
export const sessionContext = query({
  args: { sessionId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      userId: v.string(),
      activeOrganizationId: v.union(v.string(), v.null()),
    })
  ),
  handler: async (ctx, { sessionId }) => {
    const id = ctx.db.normalizeId("session", sessionId);
    const session = id ? await ctx.db.get(id) : null;
    if (!session) {
      return null;
    }
    return {
      userId: session.userId,
      activeOrganizationId: session.activeOrganizationId ?? null,
    };
  },
});

/** The account behind an unexpired session (convex/authUser.ts). */
export const sessionUser = query({
  args: { sessionId: v.string(), userId: v.string() },
  returns: v.union(v.null(), v.object({ _id: v.string(), email: v.string() })),
  handler: async (ctx, { sessionId, userId }) => {
    const id = ctx.db.normalizeId("session", sessionId);
    const session = id ? await ctx.db.get(id) : null;
    if (!session || session.expiresAt <= Date.now()) {
      return null;
    }
    const accountId = ctx.db.normalizeId("user", userId);
    const user = accountId ? await ctx.db.get(accountId) : null;
    return user ? { _id: user._id as string, email: user.email } : null;
  },
});

export const listUserOrganizations = query({
  args: { userId: v.string() },
  returns: v.array(
    v.object({
      organization: organizationSummary,
      memberId: v.string(),
      role: v.string(),
    })
  ),
  handler: async (ctx, { userId }) => {
    const rows = (await membershipsWithOrgs(ctx, userId)).map(
      ({ membership, org }) => ({
        organization: summarize(org),
        memberId: membership._id as string,
        role: membership.role,
      })
    );
    // Personal workspace first, then oldest first.
    return rows.sort(
      (a, b) =>
        Number(b.organization.personal) - Number(a.organization.personal) ||
        a.organization.createdAt - b.organization.createdAt
    );
  },
});

const findMember = async (
  ctx: QueryCtx,
  organizationId: string,
  userId: string
) =>
  await ctx.db
    .query("member")
    .withIndex("organizationId_userId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", userId)
    )
    .first();

/** A member's role in a workspace plus the dynamic role rows it needs. */
export const memberAccess = query({
  args: { organizationId: v.string(), userId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      memberId: v.string(),
      role: v.string(),
      organization: organizationSummary,
      dynamicRoles: v.array(
        v.object({ role: v.string(), permission: v.string() })
      ),
    })
  ),
  handler: async (ctx, { organizationId, userId }) => {
    const org = await getOrganization(ctx, organizationId);
    if (!org) {
      return null;
    }
    const member = await findMember(ctx, organizationId, userId);
    if (!member) {
      return null;
    }
    const names = member.role
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);
    const rows = await Promise.all(
      names.map((role) =>
        ctx.db
          .query("organizationRole")
          .withIndex("organizationId_role", (q) =>
            q.eq("organizationId", organizationId).eq("role", role)
          )
          .first()
      )
    );
    const dynamicRoles = rows.flatMap((row) =>
      row ? [{ role: row.role, permission: row.permission }] : []
    );
    return {
      memberId: member._id,
      role: member.role,
      organization: summarize(org),
      dynamicRoles,
    };
  },
});

const userInfo = async (ctx: QueryCtx, userId: string) => {
  const id = ctx.db.normalizeId("user", userId);
  return id ? await ctx.db.get(id) : null;
};

export const listMembers = query({
  args: { organizationId: v.string() },
  returns: v.array(
    v.object({
      memberId: v.string(),
      userId: v.string(),
      role: v.string(),
      createdAt: v.number(),
      name: v.string(),
      email: v.string(),
      image: v.union(v.string(), v.null()),
    })
  ),
  handler: async (ctx, { organizationId }) => {
    const members = await ctx.db
      .query("member")
      .withIndex("organizationId", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(MAX_MEMBERS);
    const users = await Promise.all(
      members.map((member) => userInfo(ctx, member.userId))
    );
    return members.flatMap((member, index) => {
      const user = users[index];
      return user
        ? [
            {
              memberId: member._id as string,
              userId: member.userId,
              role: member.role,
              createdAt: member.createdAt,
              name: user.name,
              email: user.email,
              image: user.image ?? null,
            },
          ]
        : [];
    });
  },
});

export const listPendingInvitations = query({
  args: { organizationId: v.string() },
  returns: v.array(
    v.object({
      id: v.string(),
      email: v.string(),
      role: v.string(),
      expiresAt: v.number(),
      createdAt: v.number(),
      inviterName: v.string(),
    })
  ),
  handler: async (ctx, { organizationId }) => {
    const invitations = await ctx.db
      .query("invitation")
      .withIndex("organizationId_status", (q) =>
        q.eq("organizationId", organizationId).eq("status", "pending")
      )
      .order("desc")
      .take(MAX_INVITATIONS);
    const inviters = await Promise.all(
      invitations.map((invitation) => userInfo(ctx, invitation.inviterId))
    );
    return invitations.map((invitation, index) => {
      const inviter = inviters[index];
      return {
        id: invitation._id as string,
        email: invitation.email,
        role: invitation.role ?? "member",
        expiresAt: invitation.expiresAt,
        createdAt: invitation.createdAt,
        inviterName: inviter?.name || inviter?.email || "Someone",
      };
    });
  },
});

export const listRoles = query({
  args: { organizationId: v.string() },
  returns: v.array(
    v.object({ id: v.string(), role: v.string(), permission: v.string() })
  ),
  handler: async (ctx, { organizationId }) => {
    const rows = await ctx.db
      .query("organizationRole")
      .withIndex("organizationId", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(MAX_ROLES);
    return rows.map((row) => ({
      id: row._id as string,
      role: row.role,
      permission: row.permission,
    }));
  },
});

export const invitationPreview = query({
  args: { invitationId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      id: v.string(),
      email: v.string(),
      role: v.string(),
      status: v.string(),
      expiresAt: v.number(),
      organization: organizationSummary,
      inviterName: v.string(),
    })
  ),
  handler: async (ctx, { invitationId }) => {
    const id = ctx.db.normalizeId("invitation", invitationId);
    const invitation = id ? await ctx.db.get(id) : null;
    if (!invitation) {
      return null;
    }
    const org = await getOrganization(ctx, invitation.organizationId);
    if (!org) {
      return null;
    }
    const inviter = await userInfo(ctx, invitation.inviterId);
    return {
      id: invitation._id as string,
      email: invitation.email,
      role: invitation.role ?? "member",
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      organization: summarize(org),
      inviterName: inviter?.name || inviter?.email || "Someone",
    };
  },
});

/** Creates the default dynamic roles of a new workspace (idempotent). */
export const seedRoles = mutation({
  args: {
    organizationId: v.string(),
    roles: v.array(v.object({ role: v.string(), permission: v.string() })),
  },
  returns: v.null(),
  handler: async (ctx, { organizationId, roles }) => {
    await Promise.all(
      roles.map(async ({ role, permission }) => {
        const existing = await ctx.db
          .query("organizationRole")
          .withIndex("organizationId_role", (q) =>
            q.eq("organizationId", organizationId).eq("role", role)
          )
          .first();
        if (!existing) {
          await ctx.db.insert("organizationRole", {
            organizationId,
            role,
            permission,
            createdAt: Date.now(),
          });
        }
      })
    );
    return null;
  },
});

const GRANT_BATCH = 100;

const mergeGrants = (
  json: string,
  grants: Record<string, string[]>
): string | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }
  const current = parsed as Record<string, unknown>;
  let changed = false;
  const next: Record<string, unknown> = { ...current };
  for (const [resource, actions] of Object.entries(grants)) {
    const existing = Array.isArray(current[resource])
      ? (current[resource] as unknown[]).filter(
          (item): item is string => typeof item === "string"
        )
      : [];
    const missing = actions.filter((action) => !existing.includes(action));
    if (missing.length > 0) {
      next[resource] = [...existing, ...missing];
      changed = true;
    }
  }
  return changed ? JSON.stringify(next) : null;
};

/**
 * Adds statements to every workspace's dynamic role named in `roles` (a new
 * capability for existing workspaces). One page per call; idempotent.
 */
export const grantToRoles = mutation({
  args: {
    roles: v.array(v.string()),
    grants: v.record(v.string(), v.array(v.string())),
    cursor: v.union(v.string(), v.null()),
  },
  returns: v.object({
    updated: v.number(),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, { roles, grants, cursor }) => {
    const page = await ctx.db
      .query("organizationRole")
      .paginate({ cursor, numItems: GRANT_BATCH });
    let updated = 0;
    for (const row of page.page) {
      const permission = roles.includes(row.role)
        ? mergeGrants(row.permission, grants)
        : null;
      if (permission !== null) {
        // biome-ignore lint/performance/noAwaitInLoops: one small page.
        await ctx.db.patch(row._id, { permission, updatedAt: Date.now() });
        updated += 1;
      }
    }
    return {
      updated,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

const deleteByOrganization = async (
  ctx: MutationCtx,
  organizationId: string
) => {
  const [roles, invitations, members] = await Promise.all([
    ctx.db
      .query("organizationRole")
      .withIndex("organizationId", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(MAX_ROLES),
    ctx.db
      .query("invitation")
      .withIndex("organizationId", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(MAX_INVITATIONS),
    ctx.db
      .query("member")
      .withIndex("organizationId", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(MAX_MEMBERS),
  ]);
  await Promise.all([
    ...roles.map((row) => ctx.db.delete(row._id)),
    ...invitations.map((row) => ctx.db.delete(row._id)),
    ...members.map((row) => ctx.db.delete(row._id)),
  ]);
};

/**
 * Leftovers of a workspace Better Auth just deleted (it removes the
 * organization, members and invitations itself; roles are ours to clean).
 */
export const deleteOrganizationData = mutation({
  args: { organizationId: v.string() },
  returns: v.null(),
  handler: async (ctx, { organizationId }) => {
    await deleteByOrganization(ctx, organizationId);
    return null;
  },
});

/**
 * Account deletion: drops the user's memberships and deletes the personal
 * workspace they own. Returns the ids of deleted workspaces.
 */
export const removeUser = mutation({
  args: { userId: v.string() },
  returns: v.array(v.string()),
  handler: async (ctx, { userId }) => {
    const rows = await membershipsWithOrgs(ctx, userId);
    const personal = rows.filter(
      ({ membership, org }) =>
        isPersonal(org.metadata) && isOwner(membership.role)
    );
    const others = rows.filter((row) => !personal.includes(row));
    await Promise.all([
      ...personal.map(async ({ org }) => {
        await deleteByOrganization(ctx, org._id);
        await ctx.db.delete(org._id);
      }),
      ...others.map(({ membership }) => ctx.db.delete(membership._id)),
    ]);
    return personal.map(({ org }) => org._id as string);
  },
});
