import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import type { ProfileBody } from "./memberProfileModel";
import {
  availabilityValidator,
  DEFAULT_PROFILE,
  normalizeProfileInput,
  profileBodyOf,
  profileInputValidator,
} from "./memberProfileModel";
import type { PermissionMap } from "./permissions";
import { hasCapability } from "./permissions";
import { getAvatarUrl } from "./profile";
import { rateLimiter } from "./ratelimits";
import { isTimeZone } from "./routineSchedule";
import type { TeamMember } from "./teamWorkload";
import {
  availabilityOf,
  memberLoad,
  ownsOf,
  profileRow,
  profileRows,
  repositoryNames,
  teamMembers,
  workloadOf,
} from "./teamWorkload";
import { threadError } from "./threadModel";
import { resolveActive } from "./workspaces";

// Member profiles (docs/plans/team-launch.md 2.2): what each member owns,
// their skills, capacity and availability, plus their current load (2.4).
// Reads: any member of the active workspace, for members of that workspace
// only. Writes: a member edits their own profile; `member:manage` holders
// edit anyone's. Guests have no profile. Queries take `now` (they never
// read the clock). Cleanup lives in teamCleanup.ts.

const ownershipViewValidator = v.object({
  repositoryId: v.id("repositories"),
  /** null: the repository left the workspace (the entry is ignored by routing). */
  repoFullName: v.union(v.string(), v.null()),
  paths: v.array(v.string()),
});

export const memberProfileViewValidator = v.object({
  userId: v.string(),
  name: v.string(),
  handle: v.string(),
  image: v.union(v.string(), v.null()),
  role: v.string(),
  isGuest: v.boolean(),
  isViewer: v.boolean(),
  /** The viewer may edit it (their own, or `member:manage`; never a guest's). */
  canEdit: v.boolean(),
  /** A row exists (false = the default profile). */
  hasProfile: v.boolean(),
  areas: v.array(v.string()),
  ownership: v.array(ownershipViewValidator),
  skills: v.array(v.string()),
  /** Configured capacity (load points). */
  capacity: v.number(),
  availability: availabilityValidator,
  awayUntil: v.optional(v.number()),
  timezone: v.optional(v.string()),
  backupUserId: v.optional(v.string()),
  backupHandle: v.optional(v.string()),
  /** Short ownership chips: "billing", "acme/web", "acme/api: src/payments/**". */
  owns: v.array(v.string()),
  /** Away right now (availability `away` or `awayUntil` ahead). */
  away: v.boolean(),
  load: v.number(),
  /** Capacity routing counts: halved when limited, 0 when away. */
  effectiveCapacity: v.number(),
  loadRatio: v.number(),
  overloaded: v.boolean(),
  /** "6/10". */
  loadText: v.string(),
  /** Open assigned threads (todo, progress, review). */
  openThreads: v.number(),
  updatedAt: v.optional(v.number()),
  updatedBy: v.optional(v.string()),
});

const MEMBER_MANAGE = "member:manage";

interface Viewer {
  canManage: boolean;
  organizationId: string;
  userId: string;
}

const viewerOf = (current: {
  access: { organization: { id: string } };
  permissions: PermissionMap;
  userId: string;
}): Viewer => ({
  organizationId: current.access.organization.id,
  userId: current.userId,
  canManage: hasCapability(current.permissions, MEMBER_MANAGE),
});

const readViewer = async (ctx: QueryCtx): Promise<Viewer | null> => {
  const current = await resolveActive(ctx);
  return current?.access ? viewerOf(current) : null;
};

const toView = async (
  ctx: QueryCtx,
  input: {
    member: TeamMember;
    members: readonly TeamMember[];
    now: number;
    row: Doc<"memberProfiles"> | null;
    viewer: Viewer;
  }
) => {
  const { member, members, now, row, viewer } = input;
  const profile: ProfileBody = profileBodyOf(row);
  const [names, work, avatar] = await Promise.all([
    repositoryNames(ctx, profile.ownership),
    workloadOf(ctx, viewer.organizationId, member.userId),
    getAvatarUrl(ctx, member.userId),
  ]);
  const load = memberLoad(work.load, member.isGuest ? null : profile, now);
  const state = availabilityOf(profile, now);
  const backupHandle = members.find(
    (item) => item.userId === profile.backupUserId
  )?.handle;
  const isViewer = member.userId === viewer.userId;
  return {
    userId: member.userId,
    name: member.name,
    handle: member.handle,
    image: avatar ?? member.image,
    role: member.role,
    isGuest: member.isGuest,
    isViewer,
    canEdit: !member.isGuest && (isViewer || viewer.canManage),
    hasProfile: row !== null,
    areas: profile.areas,
    ownership: profile.ownership.map((item) => ({
      repositoryId: item.repositoryId,
      repoFullName: names.get(item.repositoryId) ?? null,
      paths: item.paths,
    })),
    skills: profile.skills,
    capacity: profile.capacity,
    availability: state.availability,
    ...(state.awayUntil === undefined ? {} : { awayUntil: state.awayUntil }),
    ...(profile.timezone === undefined ? {} : { timezone: profile.timezone }),
    ...(profile.backupUserId === undefined
      ? {}
      : { backupUserId: profile.backupUserId }),
    ...(backupHandle === undefined ? {} : { backupHandle }),
    owns: ownsOf(profile, names),
    away: state.away,
    load: load.load,
    effectiveCapacity: load.capacity,
    loadRatio: load.loadRatio,
    overloaded: load.overloaded,
    loadText: load.loadText,
    openThreads: work.openThreads,
    ...(row ? { updatedAt: row.updatedAt, updatedBy: row.updatedBy } : {}),
  };
};

/**
 * One member's profile with their load (default: the viewer). null when
 * signed out or when `userId` isn't a member of the active workspace.
 */
export const get = query({
  args: { userId: v.optional(v.string()), now: v.number() },
  returns: v.union(v.null(), memberProfileViewValidator),
  handler: async (ctx, { userId, now }) => {
    const viewer = await readViewer(ctx);
    if (!viewer) {
      return null;
    }
    const members = await teamMembers(ctx, viewer.organizationId);
    const member = members.find(
      (item) => item.userId === (userId ?? viewer.userId)
    );
    if (!member) {
      return null;
    }
    const row = await profileRow(ctx, viewer.organizationId, member.userId);
    return await toView(ctx, { member, members, now, row, viewer });
  },
});

/**
 * Every member of the active workspace with their profile and load, by
 * name (Settings > Members, the assignee picker). Guests are listed with
 * `isGuest` and an empty profile.
 */
export const list = query({
  args: { now: v.number() },
  returns: v.union(
    v.null(),
    v.object({
      canManage: v.boolean(),
      members: v.array(memberProfileViewValidator),
    })
  ),
  handler: async (ctx, { now }) => {
    const viewer = await readViewer(ctx);
    if (!viewer) {
      return null;
    }
    const [members, rows] = await Promise.all([
      teamMembers(ctx, viewer.organizationId),
      profileRows(ctx, viewer.organizationId),
    ]);
    const views = await Promise.all(
      members.map((member) =>
        toView(ctx, {
          member,
          members,
          now,
          row: member.isGuest ? null : (rows.get(member.userId) ?? null),
          viewer,
        })
      )
    );
    views.sort((a, b) => a.name.localeCompare(b.name));
    return { canManage: viewer.canManage, members: views };
  },
});

const enforceTeamWrite = async (ctx: MutationCtx, viewer: Viewer) => {
  const status = await rateLimiter.limit(ctx, "teamWrite", {
    key: `${viewer.organizationId}:${viewer.userId}`,
  });
  if (!status.ok) {
    const seconds = Math.max(1, Math.ceil(status.retryAfter / 1000));
    throw threadError(
      "rate_limited",
      `Too many changes. Try again in ${seconds} seconds.`
    );
  }
};

/** Repositories named in `ownership` must belong to the workspace. */
const checkRepositories = async (
  ctx: MutationCtx,
  organizationId: string,
  ownership: readonly { repositoryId: Id<"repositories"> }[]
) => {
  const ids = [...new Set(ownership.map((item) => item.repositoryId))];
  const docs = await Promise.all(
    ids.map((id) => ctx.db.get("repositories", id))
  );
  if (docs.some((doc) => doc?.organizationId !== organizationId)) {
    throw threadError("not_found", "Repository not found.");
  }
};

/**
 * Creates or updates a member's profile (default: the viewer's own). Fields
 * left out keep their value; `null` clears an optional one. Editing someone
 * else's needs `member:manage`. Guests have no profile. Repositories must be
 * the workspace's, the backup a non-guest member other than the owner.
 */
export const upsert = mutation({
  args: {
    userId: v.optional(v.string()),
    ...profileInputValidator.fields,
  },
  returns: v.null(),
  handler: async (ctx, { userId, ...input }) => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      throw threadError("forbidden", "No active workspace.");
    }
    const viewer = viewerOf(current);
    const targetId = userId ?? viewer.userId;
    if (targetId !== viewer.userId && !viewer.canManage) {
      throw threadError(
        "forbidden",
        "Only members who can manage members edit someone else's profile."
      );
    }
    await enforceTeamWrite(ctx, viewer);
    const members = await teamMembers(ctx, viewer.organizationId);
    const target = members.find((member) => member.userId === targetId);
    if (!target) {
      throw threadError("not_found", "Member not found.");
    }
    if (target.isGuest) {
      throw threadError(
        "invalid",
        "Guests don't have an ownership profile and are never assigned work."
      );
    }
    const row = await profileRow(ctx, viewer.organizationId, targetId);
    const next = normalizeProfileInput(input, profileBodyOf(row), targetId);
    if (input.ownership) {
      await checkRepositories(ctx, viewer.organizationId, next.ownership);
    }
    if (input.backupUserId) {
      const backup = members.find(
        (member) => member.userId === next.backupUserId
      );
      if (!backup || backup.isGuest) {
        throw threadError(
          "invalid",
          "Pick a backup who is a member of this workspace (not a guest)."
        );
      }
    }
    const fields = {
      ...next,
      // Cleared optional fields are written as undefined (removed by patch).
      awayUntil: next.awayUntil,
      timezone: next.timezone,
      backupUserId: next.backupUserId,
      updatedAt: Date.now(),
      updatedBy: viewer.userId,
    };
    if (row) {
      await ctx.db.patch("memberProfiles", row._id, fields);
    } else {
      await ctx.db.insert("memberProfiles", {
        ...fields,
        organizationId: viewer.organizationId,
        userId: targetId,
      });
    }
    return null;
  },
});

/**
 * The zone the viewer's browser or desktop app runs in, kept on their own
 * profile when it has none yet (a zone they typed is never replaced). It is
 * what clock times they say to an agent are read in ("every morning at 7"),
 * so a newcomer who never opened their profile isn't put on UTC. No write
 * when nothing changes; guests have no profile.
 */
export const noteTimezone = mutation({
  args: { timezone: v.string() },
  returns: v.null(),
  handler: async (ctx, { timezone }) => {
    const current = await resolveActive(ctx);
    if (!(current?.access && isTimeZone(timezone))) {
      return null;
    }
    const viewer = viewerOf(current);
    const row = await profileRow(ctx, viewer.organizationId, viewer.userId);
    if (row?.timezone) {
      return null;
    }
    const members = await teamMembers(ctx, viewer.organizationId);
    const self = members.find((member) => member.userId === viewer.userId);
    if (!self || self.isGuest) {
      return null;
    }
    const now = Date.now();
    if (row) {
      await ctx.db.patch("memberProfiles", row._id, {
        timezone,
        updatedAt: now,
      });
      return null;
    }
    await ctx.db.insert("memberProfiles", {
      ...DEFAULT_PROFILE,
      timezone,
      organizationId: viewer.organizationId,
      userId: viewer.userId,
      updatedAt: now,
      updatedBy: viewer.userId,
    });
    return null;
  },
});
