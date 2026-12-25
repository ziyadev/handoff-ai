import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { onCallFor } from "./budgetModel";
import { notifyAssigned, resolveAssignmentRows } from "./inboxNotify";
import { availabilityValidator, profileBodyOf } from "./memberProfileModel";
import { hasCapability } from "./permissions";
import { getAvatarUrl } from "./profile";
import type { RankedOwner, RoutingWork } from "./routingModel";
import { rankOwners } from "./routingModel";
import { onlyTasks } from "./taskThreads";
import type { TeamMember } from "./teamWorkload";
import {
  availabilityOf,
  memberLoad,
  routingMembers,
  teamMembers,
} from "./teamWorkload";
import { requireThread, requireThreadWriter } from "./threadAccess";
import {
  addHumanUser,
  leadKey,
  postEvent,
  threadAgents,
  workspaceRepositories,
} from "./threadCore";
import type { ThreadPriority } from "./threadModel";
import {
  attentionValidator,
  clipLine,
  THREAD_STATUSES,
  threadError,
  threadKey,
  threadPriorityValidator,
  threadStatusValidator,
  userIdOfKey,
  userKey,
} from "./threadModel";
import { resolveActive } from "./workspaces";

// Human assignee on threads (docs/plans/team-launch.md 2.3 to 2.7).
// People with `thread:create` assign, reassign and unassign any thread of
// their workspace (`assign`, `unassign`); the assignee must be a non-guest
// member. The lead orchestrator assigns through `assignByAgent` (its
// `assign_thread` tool) only while the thread is unassigned or its current
// assignment was made by an agent: a person's assignment is never
// overridden by an agent. Assigning adds the assignee to the thread's
// people, posts a status line and notifies them (inboxNotify.notifyAssigned).
// `suggest` / `suggestForAgent` rank owners with routingModel.rankOwners.
// The thread header reads the assignee through `forThread`.

/** Characters of the reason kept in the status line and the inbox preview. */
export const ASSIGN_REASON_MAX = 160;
const DEFAULT_ASSIGNED_LIMIT = 50;
const MAX_ASSIGNED_LIMIT = 100;
/** Non-guest members listed in an "unknown member" refusal. */
const HANDLES_LISTED = 30;
const LEADING_AT = /^@+/u;

// ---- Members -------------------------------------------------------------------

/** A member by `@handle`, handle, user id, email or name (case-insensitive). */
export const resolveMember = (
  members: readonly TeamMember[],
  ref: string
): TeamMember | null => {
  const raw = ref.trim();
  const wanted = raw.replace(LEADING_AT, "").toLowerCase();
  if (wanted.length === 0) {
    return null;
  }
  return (
    members.find((member) => member.userId === raw) ??
    members.find((member) => member.handle === wanted) ??
    members.find((member) => member.email.toLowerCase() === wanted) ??
    members.find((member) => member.name.trim().toLowerCase() === wanted) ??
    null
  );
};

/** "@sara, @omar" for refusals (non-guests only). */
export const assignableHandles = (members: readonly TeamMember[]): string =>
  members
    .filter((member) => !member.isGuest)
    .slice(0, HANDLES_LISTED)
    .map((member) => `@${member.handle}`)
    .join(", ") || "none";

/** Members with the thread's agent keys reserved (handles as the thread shows them). */
const threadMembers = async (
  ctx: QueryCtx | MutationCtx,
  thread: Doc<"threads">
): Promise<TeamMember[]> => {
  const agents = await threadAgents(ctx, thread._id);
  return await teamMembers(
    ctx,
    thread.organizationId,
    agents.map((agent) => agent.key)
  );
};

// ---- Assigning -----------------------------------------------------------------

/** The thread's assignment was made by a person (agents must not change it). */
export const assignedByPerson = (
  thread: Pick<Doc<"threads">, "assignedBy" | "assigneeUserId">
): boolean =>
  thread.assigneeUserId !== undefined &&
  userIdOfKey(thread.assignedBy) !== null;

/**
 * Why an agent may not change this thread's assignee (null: it may). An
 * unassigned thread, or one an agent assigned, is fair game.
 */
export const agentAssignRefusal = (
  thread: Pick<Doc<"threads">, "assignedBy" | "assigneeUserId">,
  members: readonly TeamMember[]
): string | null => {
  if (!assignedByPerson(thread)) {
    return null;
  }
  const assignee = members.find(
    (member) => member.userId === thread.assigneeUserId
  );
  const by = members.find(
    (member) => member.userId === userIdOfKey(thread.assignedBy)
  );
  return `${assignee ? `@${assignee.handle}` : "Someone"} was assigned by ${by?.name ?? "a person"}. Agents never change a person's assignment: suggest the change in a message instead.`;
};

const tidyReason = (reason: string): string =>
  clipLine(reason.trim(), ASSIGN_REASON_MAX);

/**
 * Makes `assignee` the thread's assignee: patch, add them to the thread's
 * people, post a status line ("assigned to @sara: owns src/payments") and
 * notify them. No-op when they already are. The caller checked who may
 * assign; guests are refused here.
 */
export const assignThread = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  input: { actorKey: string; assignee: TeamMember; reason: string }
): Promise<{ changed: boolean }> => {
  const { actorKey, assignee } = input;
  if (assignee.isGuest) {
    throw threadError("invalid", "Guests can't be assigned work.");
  }
  if (thread.assigneeUserId === assignee.userId) {
    return { changed: false };
  }
  await ctx.db.patch("threads", thread._id, {
    assigneeUserId: assignee.userId,
    assignedBy: actorKey,
    assignedAt: Date.now(),
  });
  await addHumanUser(ctx, thread, assignee.userId);
  const reason = tidyReason(input.reason);
  const self = userIdOfKey(actorKey) === assignee.userId;
  const what = self
    ? "took this thread"
    : `assigned this to @${assignee.handle}`;
  const fresh = (await ctx.db.get("threads", thread._id)) ?? thread;
  const activityId = await postEvent(ctx, fresh, {
    actorId: actorKey,
    kind: "status",
    text: reason ? `${what}: ${reason}` : what,
  });
  await notifyAssigned(ctx, fresh, {
    assigneeUserId: assignee.userId,
    actorKey,
    reason,
    activityId,
  });
  return { changed: true };
};

/** Clears the assignee (status line, open `assignment` inbox rows resolved). */
export const unassignThread = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  input: { actorKey: string; members: readonly TeamMember[] }
): Promise<{ changed: boolean }> => {
  if (thread.assigneeUserId === undefined) {
    return { changed: false };
  }
  const previous = input.members.find(
    (member) => member.userId === thread.assigneeUserId
  );
  await ctx.db.patch("threads", thread._id, {
    assigneeUserId: undefined,
    assignedBy: undefined,
    assignedAt: undefined,
  });
  const fresh = (await ctx.db.get("threads", thread._id)) ?? thread;
  await postEvent(ctx, fresh, {
    actorId: input.actorKey,
    kind: "status",
    text: previous ? `unassigned @${previous.handle}` : "cleared the assignee",
  });
  await resolveAssignmentRows(ctx, thread._id);
  return { changed: true };
};

/**
 * Assigns or unassigns for a person (`user:<id>`) or an agent key. Agents
 * are refused (`forbidden`) on a person's assignment.
 */
export const setAssignee = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  input: {
    actorKey: string;
    /** null unassigns. */
    assigneeRef: string | null;
    reason: string;
  }
): Promise<{ assignee: string | null; changed: boolean }> => {
  const members = await threadMembers(ctx, thread);
  if (userIdOfKey(input.actorKey) === null) {
    const refusal = agentAssignRefusal(thread, members);
    if (refusal) {
      throw threadError("forbidden", refusal);
    }
  }
  if (input.assigneeRef === null) {
    const result = await unassignThread(ctx, thread, {
      actorKey: input.actorKey,
      members,
    });
    return { assignee: null, ...result };
  }
  const assignee = resolveMember(members, input.assigneeRef);
  if (!assignee) {
    throw threadError(
      "not_found",
      `No member "${clipLine(input.assigneeRef, 60)}" in this workspace. Members: ${assignableHandles(members)}.`
    );
  }
  const result = await assignThread(ctx, thread, {
    actorKey: input.actorKey,
    assignee,
    reason: input.reason,
  });
  return { assignee: `@${assignee.handle}`, ...result };
};

/**
 * Assigns a thread to a member of its workspace (`thread:create`). Any
 * member with that capability may assign, reassign or assign themselves.
 */
export const assign = mutation({
  args: {
    threadId: v.id("threads"),
    userId: v.string(),
    reason: v.optional(v.string()),
  },
  returns: v.object({ changed: v.boolean() }),
  handler: async (ctx, { threadId, userId, reason }) => {
    const actor = await requireThreadWriter(ctx);
    const thread = await requireThread(ctx, threadId, actor.organizationId);
    const members = await threadMembers(ctx, thread);
    const assignee = members.find((member) => member.userId === userId);
    if (!assignee) {
      throw threadError("not_found", "Member not found.");
    }
    return await assignThread(ctx, thread, {
      actorKey: userKey(actor.userId),
      assignee,
      reason: reason ?? "",
    });
  },
});

/** Clears the thread's assignee (`thread:create`). */
export const unassign = mutation({
  args: { threadId: v.id("threads") },
  returns: v.object({ changed: v.boolean() }),
  handler: async (ctx, { threadId }) => {
    const actor = await requireThreadWriter(ctx);
    const thread = await requireThread(ctx, threadId, actor.organizationId);
    return await unassignThread(ctx, thread, {
      actorKey: userKey(actor.userId),
      members: await threadMembers(ctx, thread),
    });
  },
});

// ---- Reads for people ------------------------------------------------------------

const personValidator = v.object({
  userId: v.string(),
  name: v.string(),
  handle: v.string(),
  image: v.union(v.string(), v.null()),
});

const personOf = async (ctx: QueryCtx, member: TeamMember) => ({
  userId: member.userId,
  name: member.name,
  handle: member.handle,
  image: (await getAvatarUrl(ctx, member.userId)) ?? member.image,
});

interface Reader {
  canAssign: boolean;
  organizationId: string;
  userId: string;
}

const readerOf = async (ctx: QueryCtx): Promise<Reader | null> => {
  const current = await resolveActive(ctx);
  if (!current?.access) {
    return null;
  }
  return {
    organizationId: current.access.organization.id,
    userId: current.userId,
    canAssign: hasCapability(current.permissions, "thread:create"),
  };
};

const readableThread = async (
  ctx: QueryCtx,
  reader: Reader,
  threadId: Id<"threads">
): Promise<Doc<"threads"> | null> => {
  const thread = await ctx.db.get("threads", threadId);
  return thread?.organizationId === reader.organizationId ? thread : null;
};

/** Who assigned it: a member, or an agent of the thread. */
const assignerOf = (
  thread: Doc<"threads">,
  members: readonly TeamMember[],
  agents: readonly Doc<"threadAgents">[]
) => {
  const key = thread.assignedBy;
  if (key === undefined || thread.assigneeUserId === undefined) {
    return null;
  }
  const userId = userIdOfKey(key);
  if (userId) {
    const member = members.find((item) => item.userId === userId);
    return { key, name: member?.name ?? "Someone", isAgent: false };
  }
  const agent = agents.find((item) => item.key === key);
  return { key, name: agent?.name ?? `@${key}`, isAgent: true };
};

/**
 * The thread header's assignee: who it is, who assigned it and when, the
 * priority, and whether the viewer may change it. null when the thread
 * isn't readable. A removed member shows as no assignee.
 */
export const forThread = query({
  args: { threadId: v.id("threads") },
  returns: v.union(
    v.null(),
    v.object({
      assignee: v.union(personValidator, v.null()),
      assignedBy: v.union(
        v.null(),
        v.object({ key: v.string(), name: v.string(), isAgent: v.boolean() })
      ),
      assignedAt: v.optional(v.number()),
      priority: threadPriorityValidator,
      canAssign: v.boolean(),
    })
  ),
  handler: async (ctx, { threadId }) => {
    const reader = await readerOf(ctx);
    const thread = reader ? await readableThread(ctx, reader, threadId) : null;
    if (!(reader && thread)) {
      return null;
    }
    const agents = await threadAgents(ctx, thread._id);
    const members = await teamMembers(
      ctx,
      thread.organizationId,
      agents.map((agent) => agent.key)
    );
    const member = members.find(
      (item) => item.userId === thread.assigneeUserId
    );
    return {
      assignee: member ? await personOf(ctx, member) : null,
      assignedBy: member ? assignerOf(thread, members, agents) : null,
      ...(member && thread.assignedAt !== undefined
        ? { assignedAt: thread.assignedAt }
        : {}),
      priority: thread.priority ?? ("none" as const),
      canAssign: reader.canAssign,
    };
  },
});

const rankedValidator = v.object({
  userId: v.string(),
  name: v.string(),
  handle: v.string(),
  image: v.union(v.string(), v.null()),
  score: v.number(),
  reason: v.string(),
  load: v.number(),
  capacity: v.number(),
  loadRatio: v.number(),
  overloaded: v.boolean(),
  coversForUserId: v.optional(v.string()),
});

const pickerMemberValidator = v.object({
  userId: v.string(),
  name: v.string(),
  handle: v.string(),
  image: v.union(v.string(), v.null()),
  load: v.number(),
  capacity: v.number(),
  loadRatio: v.number(),
  overloaded: v.boolean(),
  loadText: v.string(),
  availability: availabilityValidator,
  away: v.boolean(),
  awayUntil: v.optional(v.number()),
  isAssignee: v.boolean(),
});

const workOf = (
  thread: Doc<"threads">,
  hints: { areas?: string[]; paths?: string[]; skills?: string[] },
  repository: { _id: Id<"repositories">; fullName: string } | null
): RoutingWork => ({
  priority: thread.priority ?? "none",
  ...(repository
    ? { repositoryId: repository._id, repositoryName: repository.fullName }
    : {}),
  ...(hints.paths ? { paths: hints.paths } : {}),
  ...(hints.areas ? { areas: hints.areas } : {}),
  ...(hints.skills ? { skills: hints.skills } : {}),
});

const threadRepository = async (
  ctx: QueryCtx,
  thread: Doc<"threads">
): Promise<Doc<"repositories"> | null> => {
  if (!thread.repositoryId) {
    return null;
  }
  const doc = await ctx.db.get("repositories", thread.repositoryId);
  return doc?.organizationId === thread.organizationId ? doc : null;
};

/**
 * The assignee picker: a "Suggested" group (rankOwners for the thread's
 * repository and priority, plus optional paths / areas / skills) and every
 * non-guest member with their load. Never lists another workspace's members.
 */
export const suggest = query({
  args: {
    threadId: v.id("threads"),
    now: v.number(),
    paths: v.optional(v.array(v.string())),
    areas: v.optional(v.array(v.string())),
    skills: v.optional(v.array(v.string())),
  },
  returns: v.union(
    v.null(),
    v.object({
      suggested: v.array(rankedValidator),
      members: v.array(pickerMemberValidator),
    })
  ),
  handler: async (ctx, { threadId, now, ...hints }) => {
    const reader = await readerOf(ctx);
    const thread = reader ? await readableThread(ctx, reader, threadId) : null;
    if (!(reader && thread)) {
      return null;
    }
    const members = await threadMembers(ctx, thread);
    const routing = await routingMembers(ctx, thread.organizationId, members);
    const repository = await threadRepository(ctx, thread);
    const ranked = rankOwners(workOf(thread, hints, repository), routing, now);
    const byId = new Map(members.map((member) => [member.userId, member]));
    const suggested = await Promise.all(
      ranked.flatMap((owner) => {
        const member = byId.get(owner.userId);
        return member
          ? [
              personOf(ctx, member).then((person) => ({
                ...person,
                score: owner.score,
                reason: owner.reason,
                load: owner.load,
                capacity: owner.capacity,
                loadRatio: owner.loadRatio,
                overloaded: owner.overloaded,
                ...(owner.coversForUserId
                  ? { coversForUserId: owner.coversForUserId }
                  : {}),
              })),
            ]
          : [];
      })
    );
    const picker = await Promise.all(
      routing
        .filter((item) => !item.isGuest)
        .map(async (item) => {
          const member = byId.get(item.userId) as TeamMember;
          const profile = item.profile ?? profileBodyOf(null);
          const load = memberLoad(item.load, profile, now);
          const state = availabilityOf(profile, now);
          return {
            ...(await personOf(ctx, member)),
            load: load.load,
            capacity: load.capacity,
            loadRatio: load.loadRatio,
            overloaded: load.overloaded,
            loadText: load.loadText,
            availability: state.availability,
            away: state.away,
            ...(state.awayUntil === undefined
              ? {}
              : { awayUntil: state.awayUntil }),
            isAssignee: item.userId === thread.assigneeUserId,
          };
        })
    );
    picker.sort((a, b) => a.name.localeCompare(b.name));
    return { suggested, members: picker };
  },
});

/**
 * Threads assigned to the viewer ("My threads > Assigned to me"), most
 * recently updated first, every status, at most `limit` (default 50, max 100).
 */
export const assignedToMe = query({
  args: { limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      _id: v.id("threads"),
      key: v.string(),
      number: v.number(),
      title: v.string(),
      status: threadStatusValidator,
      priority: threadPriorityValidator,
      attention: attentionValidator,
      repoFullName: v.optional(v.string()),
      updatedAt: v.number(),
      assignedAt: v.optional(v.number()),
      assignedBy: v.optional(v.string()),
    })
  ),
  handler: async (ctx, { limit }) => {
    const reader = await readerOf(ctx);
    if (!reader) {
      return [];
    }
    const want = Math.min(
      Math.max(Math.floor(limit ?? DEFAULT_ASSIGNED_LIMIT), 1),
      MAX_ASSIGNED_LIMIT
    );
    const perStatus = await Promise.all(
      THREAD_STATUSES.map((status) =>
        ctx.db
          .query("threads")
          .withIndex("by_organizationId_and_assigneeUserId_and_status", (q) =>
            q
              .eq("organizationId", reader.organizationId)
              .eq("assigneeUserId", reader.userId)
              .eq("status", status)
          )
          .take(want)
      )
    );
    return onlyTasks(perStatus.flat())
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, want)
      .map((thread) => ({
        _id: thread._id,
        key: threadKey(thread.number),
        number: thread.number,
        title: thread.title,
        status: thread.status,
        priority: thread.priority ?? ("none" as const),
        attention: thread.attention,
        repoFullName: thread.repoFullName,
        updatedAt: thread.updatedAt,
        assignedAt: thread.assignedAt,
        assignedBy: thread.assignedBy,
      }));
  },
});

// ---- The orchestrator (suggest_owner, assign_thread) ------------------------------

export interface AgentOwner {
  /** "@omar" when ranked as an away owner's backup. */
  coversFor?: string;
  name: string;
  overloaded: boolean;
  reason: string;
  score: number;
  user: string;
}

export type AgentSuggestion =
  | {
      ok: true;
      /** What to do with the list (the routing rules in words). */
      next: string;
      owners: AgentOwner[];
      priority: ThreadPriority;
    }
  | { error: string; ok: false };

const agentSuggestionValidator = v.union(
  v.object({
    ok: v.literal(true),
    next: v.string(),
    owners: v.array(
      v.object({
        user: v.string(),
        name: v.string(),
        score: v.number(),
        reason: v.string(),
        overloaded: v.boolean(),
        coversFor: v.optional(v.string()),
      })
    ),
    priority: threadPriorityValidator,
  }),
  v.object({ ok: v.literal(false), error: v.string() })
);

const isCritical = (priority: ThreadPriority) =>
  priority === "urgent" || priority === "high";

/** The lead orchestrator's on-call (escalation target) as a member, if any. */
const escalationTarget = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  members: readonly TeamMember[]
): Promise<TeamMember | null> => {
  const lead = await ctx.db.get("orchestrators", thread.leadOrchestratorId);
  const userId = lead ? onCallFor(lead, lead) : null;
  return members.find((member) => member.userId === userId) ?? null;
};

const suggestionNext = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  input: {
    members: readonly TeamMember[];
    priority: ThreadPriority;
    ranked: readonly RankedOwner[];
  }
): Promise<string> => {
  const { members, priority, ranked } = input;
  const handleOf = (userId: string) =>
    `@${members.find((member) => member.userId === userId)?.handle ?? userId}`;
  if (assignedByPerson(thread)) {
    return `A person assigned this thread to ${handleOf(thread.assigneeUserId as string)}; don't reassign it. If someone else fits better, suggest it in a message.`;
  }
  const [top, second] = ranked;
  if (!top) {
    const base =
      "Nobody owns this. Leave it unassigned and ask the requester who should own it.";
    if (priority !== "urgent") {
      return base;
    }
    const target = await escalationTarget(ctx, thread, members);
    return target
      ? `${base} It's urgent: @mention @${target.handle} (on call) in that message too.`
      : base;
  }
  if (isCritical(priority) && top.overloaded) {
    const backup = second
      ? ` and @mention ${handleOf(second.userId)} as backup`
      : "";
    return `${handleOf(top.userId)} owns it but is over capacity; critical work still goes to the owner. Assign them with assign_thread, say they're overloaded in your message${backup}.`;
  }
  return `Assign ${handleOf(top.userId)} with assign_thread, passing their reason.`;
};

const findRepository = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  ref: string | undefined
): Promise<Doc<"repositories"> | null | "unknown"> => {
  if (!ref?.trim()) {
    return await threadRepository(ctx, thread);
  }
  const wanted = ref.trim().toLowerCase();
  const repos = await workspaceRepositories(ctx, thread.organizationId);
  return (
    repos.find((repo) => repo.fullName.toLowerCase() === wanted) ??
    repos.find((repo) => repo.name.toLowerCase() === wanted) ??
    "unknown"
  );
};

/**
 * suggest_owner: owners ranked for the work the orchestrator describes, at
 * the thread's priority (rankOwners), with what to do next.
 */
export const suggestForAgent = internalQuery({
  args: {
    threadId: v.id("threads"),
    now: v.number(),
    repository: v.optional(v.string()),
    paths: v.optional(v.array(v.string())),
    areas: v.optional(v.array(v.string())),
    skills: v.optional(v.array(v.string())),
  },
  returns: agentSuggestionValidator,
  handler: async (
    ctx,
    { threadId, now, repository, ...hints }
  ): Promise<AgentSuggestion> => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return { ok: false, error: "The thread is gone." };
    }
    const repo = await findRepository(ctx, thread, repository);
    if (repo === "unknown") {
      return {
        ok: false,
        error: `No repository "${clipLine(repository ?? "", 80)}" in this workspace. Use a full name from your context.`,
      };
    }
    const members = await threadMembers(ctx, thread);
    const routing = await routingMembers(ctx, thread.organizationId, members);
    const priority = thread.priority ?? "none";
    const ranked = rankOwners(workOf(thread, hints, repo), routing, now);
    const byId = new Map(members.map((member) => [member.userId, member]));
    const owners = ranked.map((owner) => {
      const member = byId.get(owner.userId);
      const coversFor = owner.coversForUserId
        ? byId.get(owner.coversForUserId)
        : undefined;
      return {
        user: `@${owner.handle}`,
        name: member?.name ?? owner.handle,
        score: owner.score,
        reason: owner.reason,
        overloaded: owner.overloaded,
        ...(coversFor ? { coversFor: `@${coversFor.handle}` } : {}),
      };
    });
    return {
      ok: true,
      priority,
      owners,
      next: await suggestionNext(ctx, thread, { members, priority, ranked }),
    };
  },
});

/**
 * assign_thread: the lead orchestrator assigns the thread to a member. Refused
 * (never thrown) when a person made the current assignment, the member is
 * unknown or a guest.
 */
export const assignByAgent = internalMutation({
  args: {
    threadId: v.id("threads"),
    user: v.string(),
    reason: v.string(),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      assignee: v.string(),
      changed: v.boolean(),
    }),
    v.object({ ok: v.literal(false), error: v.string() })
  ),
  handler: async (ctx, { threadId, user, reason }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return { ok: false as const, error: "The thread is gone." };
    }
    const members = await threadMembers(ctx, thread);
    const refusal = agentAssignRefusal(thread, members);
    if (refusal) {
      return { ok: false as const, error: refusal };
    }
    const assignee = resolveMember(members, user);
    if (!assignee) {
      return {
        ok: false as const,
        error: `No member "${clipLine(user, 60)}". Members: ${assignableHandles(members)}.`,
      };
    }
    if (assignee.isGuest) {
      return {
        ok: false as const,
        error: `@${assignee.handle} is a guest; guests can't be assigned work.`,
      };
    }
    const result = await assignThread(ctx, thread, {
      actorKey: await leadKey(ctx, thread),
      assignee,
      reason,
    });
    return {
      ok: true as const,
      assignee: `@${assignee.handle}`,
      changed: result.changed,
    };
  },
});
