import { components } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Availability, ProfileBody } from "./memberProfileModel";
import { isAway, profileBodyOf } from "./memberProfileModel";
import { parseRoleList } from "./permissions";
import type { LoadSummary, RoutingMember } from "./routingModel";
import {
  LOAD_READ_LIMIT,
  LOAD_STATUSES,
  lastAssignedAtOf,
  loadOf,
  loadSummary,
  loadText,
} from "./routingModel";
import { onlyTasks } from "./taskThreads";
import { clipLine, memberHandles } from "./threadModel";

// Reads shared by member profiles, assignment, the board and the
// orchestrator context (docs/plans/team-launch.md 2.2 to 2.6): the
// workspace's members with their roles and handles, profile rows, and each
// member's load from their open assigned threads. Kept apart from
// memberProfiles.ts so workspaces.ts can use it without an import cycle.
// Queries never read the clock: `now` is always an argument.

type Ctx = QueryCtx | MutationCtx;

/** Profile rows read per workspace (one per member; Better Auth caps members at 500). */
export const MAX_PROFILES = 500;
const GUEST_ROLE = "guest";
/** Characters of one "owns" entry shown to people and the orchestrator. */
const OWNS_ENTRY_MAX = 80;

/** A role list that is only `guest` (guests have no profile and are never routed to). */
export const isGuestRole = (role: string): boolean => {
  const names = parseRoleList(role);
  return names.length > 0 && names.every((name) => name === GUEST_ROLE);
};

export interface TeamMember {
  createdAt: number;
  email: string;
  /** Mention handle (threadCore.workspaceMembers makes the same ones). */
  handle: string;
  image: string | null;
  isGuest: boolean;
  name: string;
  role: string;
  userId: string;
}

/**
 * Workspace members, oldest first, with their roles and mention handles.
 * `reservedHandles` (a thread's agent keys) shift clashing handles exactly
 * like threadCore.workspaceMembers.
 */
export const teamMembers = async (
  ctx: Ctx,
  organizationId: string,
  reservedHandles: Iterable<string> = []
): Promise<TeamMember[]> => {
  const rows = await ctx.runQuery(components.betterAuth.workspace.listMembers, {
    organizationId,
  });
  const sorted = [...rows].sort((a, b) => a.createdAt - b.createdAt);
  const handles = memberHandles(sorted, reservedHandles);
  return sorted.map((row) => ({
    userId: row.userId,
    name: row.name,
    email: row.email,
    image: row.image,
    role: row.role,
    createdAt: row.createdAt,
    isGuest: isGuestRole(row.role),
    handle: handles.get(row.userId) ?? row.userId,
  }));
};

export const profileRow = async (
  ctx: Ctx,
  organizationId: string,
  userId: string
): Promise<Doc<"memberProfiles"> | null> =>
  await ctx.db
    .query("memberProfiles")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", userId)
    )
    .unique();

/** The workspace's profile rows by user id. */
export const profileRows = async (
  ctx: Ctx,
  organizationId: string
): Promise<Map<string, Doc<"memberProfiles">>> => {
  const rows = await ctx.db
    .query("memberProfiles")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_PROFILES);
  return new Map(rows.map((row) => [row.userId, row]));
};

/** A member's open assigned threads (todo, progress, review), LOAD_READ_LIMIT per status. */
export const openAssignedThreads = async (
  ctx: Ctx,
  organizationId: string,
  userId: string
): Promise<Doc<"threads">[]> => {
  const perStatus = await Promise.all(
    LOAD_STATUSES.map((status) =>
      ctx.db
        .query("threads")
        .withIndex("by_organizationId_and_assigneeUserId_and_status", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("assigneeUserId", userId)
            .eq("status", status)
        )
        .take(LOAD_READ_LIMIT)
    )
  );
  return onlyTasks(perStatus.flat());
};

export interface Workload {
  lastAssignedAt?: number;
  load: number;
  /** Open assigned threads counted (capped per status). */
  openThreads: number;
}

export const workloadOf = async (
  ctx: Ctx,
  organizationId: string,
  userId: string
): Promise<Workload> => {
  const threads = await openAssignedThreads(ctx, organizationId, userId);
  const lastAssignedAt = lastAssignedAtOf(threads);
  return {
    load: loadOf(threads),
    openThreads: threads.length,
    ...(lastAssignedAt === undefined ? {} : { lastAssignedAt }),
  };
};

/** Routing input for every member (guests included; rankOwners drops them). */
export const routingMembers = async (
  ctx: Ctx,
  organizationId: string,
  members: readonly TeamMember[]
): Promise<RoutingMember[]> => {
  const profiles = await profileRows(ctx, organizationId);
  return await Promise.all(
    members.map(async (member) => {
      const row = profiles.get(member.userId) ?? null;
      const work = await workloadOf(ctx, organizationId, member.userId);
      return {
        userId: member.userId,
        handle: member.handle,
        isGuest: member.isGuest,
        load: work.load,
        profile: member.isGuest || !row ? null : profileBodyOf(row),
        ...(work.lastAssignedAt === undefined
          ? {}
          : { lastAssignedAt: work.lastAssignedAt }),
      };
    })
  );
};

// ---- Summaries --------------------------------------------------------------------

/** Repository full names by id (for "owns acme/api: src/payments/**"). */
export const repositoryNames = async (
  ctx: Ctx,
  ownership: readonly { repositoryId: Id<"repositories"> }[]
): Promise<Map<Id<"repositories">, string>> => {
  const ids = [...new Set(ownership.map((item) => item.repositoryId))];
  const docs = await Promise.all(
    ids.map((id) => ctx.db.get("repositories", id))
  );
  const names = new Map<Id<"repositories">, string>();
  for (const doc of docs) {
    if (doc) {
      names.set(doc._id, doc.fullName);
    }
  }
  return names;
};

/**
 * What a member owns, as short strings: areas (`billing`), whole repos
 * (`acme/web`) and path globs (`acme/api: src/payments/**`). Repositories no
 * longer in the workspace are left out.
 */
export const ownsOf = (
  profile: ProfileBody,
  repoNames: ReadonlyMap<string, string>
): string[] => {
  const repos = profile.ownership.flatMap((item) => {
    const name = repoNames.get(item.repositoryId);
    if (!name) {
      return [];
    }
    const text =
      item.paths.length === 0 ? name : `${name}: ${item.paths.join(", ")}`;
    return [clipLine(text, OWNS_ENTRY_MAX)];
  });
  return [...profile.areas, ...repos];
};

export interface AvailabilityState {
  availability: Availability;
  /** Away right now (availability `away`, or `awayUntil` still ahead). */
  away: boolean;
  awayUntil?: number;
}

/**
 * Availability as of `now`: an `away` whose `awayUntil` has passed is back
 * (shown as `available`); an `awayUntil` still ahead shows as `away`.
 */
export const availabilityOf = (
  profile: ProfileBody,
  now: number
): AvailabilityState => {
  const away = isAway(profile, now);
  let availability: Availability = profile.availability;
  if (away) {
    availability = "away";
  } else if (availability === "away") {
    availability = "available";
  }
  return {
    availability,
    away,
    ...(profile.awayUntil !== undefined && profile.awayUntil > now
      ? { awayUntil: profile.awayUntil }
      : {}),
  };
};

export interface MemberLoad extends LoadSummary {
  /** "6/10". */
  loadText: string;
}

export const memberLoad = (
  load: number,
  profile: ProfileBody | null,
  now: number
): MemberLoad => {
  const summary = loadSummary(load, profile, now);
  return { ...summary, loadText: loadText(summary.load, summary.capacity) };
};
