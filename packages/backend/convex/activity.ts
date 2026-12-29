import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import {
  action,
  internalMutation,
  internalQuery,
  query,
} from "./_generated/server";
import type { ActivityEntry, ActivityInverse, FileUndo } from "./activityModel";
import {
  ACTIVITY_RETENTION_MS,
  activityInverseValidator,
  activityKindValidator,
  clipDetail,
  clipSummary,
  dayRangeValidator,
  isUndoable,
} from "./activityModel";
import { insertRecord, patchRecord, removeRecord } from "./artifacts";
import { isDesktop } from "./harnessFallback";
import { undoFileActionRequest, workerConfigured } from "./harnessWorker";
import { hasCapability } from "./permissions";
import { threadKey } from "./threadModel";
import { resolveActive } from "./workspaces";

// The Activity timeline (activityModel.ts): records what agents did, lists
// it for the Activity page (by agent and day), and runs Undo. Rows come
// from the acting tools themselves (actingTool.ts: an entry is part of the
// tool's result type), written in the same mutation as the change where
// the change is a Convex write (app records), or right after the desktop
// host made it (files). Undo checks first that nothing changed since: the
// host for files (file-actions.ts), here for app records.

const SWEEP_BATCH = 500;
/** Rows read to list the agents the filter offers. */
const AGENTS_SCAN = 500;
/** The lead's key in every thread. */
const LEAD_KEY = "handoff";
const LEAD_NAME = "Handoff";

/** The agent's name in its thread, for the timeline. */
export const agentNameOf = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads"> | undefined,
  agentKey: string
): Promise<string> => {
  if (!threadId) {
    return agentKey === LEAD_KEY ? LEAD_NAME : agentKey;
  }
  const agent = await ctx.db
    .query("threadAgents")
    .withIndex("by_threadId_and_key", (q) =>
      q.eq("threadId", threadId).eq("key", agentKey)
    )
    .unique();
  if (agent) {
    return agent.name;
  }
  return agentKey === LEAD_KEY ? LEAD_NAME : agentKey;
};

export interface ActivityActor {
  agentKey?: string;
  organizationId: string;
  threadId?: Id<"threads">;
}

/**
 * Adds one row to the timeline. Call it inside the mutation that made the
 * change (app records, approvals), or through `record` from an action.
 */
export const recordActivity = async (
  ctx: MutationCtx,
  actor: ActivityActor,
  tool: string,
  entry: ActivityEntry
): Promise<Id<"agentActions">> => {
  const agentKey = actor.agentKey ?? LEAD_KEY;
  return await ctx.db.insert("agentActions", {
    organizationId: actor.organizationId,
    at: Date.now(),
    ...(actor.threadId ? { threadId: actor.threadId } : {}),
    agentKey,
    agentName: await agentNameOf(ctx, actor.threadId, agentKey),
    tool,
    kind: entry.kind,
    summary: clipSummary(entry.summary),
    ...(entry.detail ? { detail: clipDetail(entry.detail) } : {}),
    inverse: entry.inverse,
    ...(entry.approvalId ? { approvalId: entry.approvalId } : {}),
  });
};

/** `recordActivity` for actions (an acting tool's change already made). */
export const record = internalMutation({
  args: {
    threadId: v.id("threads"),
    agentKey: v.optional(v.string()),
    tool: v.string(),
    kind: activityKindValidator,
    summary: v.string(),
    detail: v.optional(v.string()),
    inverse: activityInverseValidator,
  },
  returns: v.union(v.id("agentActions"), v.null()),
  handler: async (ctx, args) => {
    const thread = await ctx.db.get("threads", args.threadId);
    if (!thread) {
      return null;
    }
    return await recordActivity(
      ctx,
      {
        organizationId: thread.organizationId,
        threadId: thread._id,
        ...(args.agentKey ? { agentKey: args.agentKey } : {}),
      },
      args.tool,
      {
        kind: args.kind,
        summary: args.summary,
        ...(args.detail ? { detail: args.detail } : {}),
        inverse: args.inverse,
      }
    );
  },
});

/** Deletes rows past retention, a batch per run (cron). */
export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const cutoff = Date.now() - ACTIVITY_RETENTION_MS;
    const rows = await ctx.db
      .query("agentActions")
      .withIndex("by_at", (q) => q.lt("at", cutoff))
      .take(SWEEP_BATCH);
    await Promise.all(
      rows.map((row) => ctx.db.delete("agentActions", row._id))
    );
    if (rows.length === SWEEP_BATCH) {
      await ctx.scheduler.runAfter(0, internal.activity.sweep, {});
    }
    return null;
  },
});

// ---- Reading ---------------------------------------------------------------------------

type Viewer = NonNullable<Awaited<ReturnType<typeof resolveActive>>>;

/** May this viewer undo what agents did in this thread? */
const mayUndo = (viewer: Viewer, thread: Doc<"threads"> | null): boolean =>
  (viewer.permissions !== undefined &&
    hasCapability(viewer.permissions, "agent:manage")) ||
  (thread?.createdBy !== undefined && thread.createdBy === viewer.userId);

const rowView = async (
  ctx: QueryCtx,
  viewer: Viewer,
  row: Doc<"agentActions">
) => {
  const thread = row.threadId
    ? await ctx.db.get("threads", row.threadId)
    : null;
  const undoable = isUndoable(row.inverse);
  return {
    _id: row._id,
    at: row.at,
    agentKey: row.agentKey,
    agentName: row.agentName,
    kind: row.kind,
    tool: row.tool,
    summary: row.summary,
    detail: row.detail ?? null,
    undoable,
    /** Why it can't be undone, in plain words (null: it can). */
    noUndoReason: row.inverse.kind === "none" ? row.inverse.reason : null,
    undoneAt: row.undoneAt ?? null,
    canUndo: undoable && row.undoneAt === undefined && mayUndo(viewer, thread),
    thread: thread
      ? {
          _id: thread._id,
          key: threadKey(thread.number),
          title: thread.title,
          kind: thread.kind,
        }
      : null,
  };
};

export type ActivityRow = Awaited<ReturnType<typeof rowView>>;

/**
 * The workspace's timeline, newest first: every agent or one (`agent`, its
 * name), all days or one (`day`, local bounds from the client).
 */
export const timeline = query({
  args: {
    paginationOpts: paginationOptsValidator,
    agent: v.optional(v.string()),
    day: v.optional(dayRangeValidator),
  },
  handler: async (ctx, { paginationOpts, agent, day }) => {
    const viewer = await resolveActive(ctx);
    if (!viewer?.access) {
      return { page: [], isDone: true, continueCursor: "" };
    }
    const organizationId = viewer.access.organization.id;
    const start = day?.start ?? 0;
    const end = day?.end ?? Number.MAX_SAFE_INTEGER;
    const rows = agent
      ? ctx.db
          .query("agentActions")
          .withIndex("by_organizationId_and_agentName_and_at", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("agentName", agent)
              .gte("at", start)
              .lt("at", end)
          )
      : ctx.db
          .query("agentActions")
          .withIndex("by_organizationId_and_at", (q) =>
            q
              .eq("organizationId", organizationId)
              .gte("at", start)
              .lt("at", end)
          );
    const page = await rows.order("desc").paginate(paginationOpts);
    return {
      ...page,
      page: await Promise.all(
        page.page.map((row) => rowView(ctx, viewer, row))
      ),
    };
  },
});

/** The agents that did something lately (the filter's choices), A–Z. */
export const agents = query({
  args: {},
  returns: v.array(v.string()),
  handler: async (ctx) => {
    const viewer = await resolveActive(ctx);
    if (!viewer?.access) {
      return [];
    }
    const organizationId = viewer.access.organization.id;
    const rows = await ctx.db
      .query("agentActions")
      .withIndex("by_organizationId_and_at", (q) =>
        q.eq("organizationId", organizationId)
      )
      .order("desc")
      .take(AGENTS_SCAN);
    return [...new Set(rows.map((row) => row.agentName))].sort((a, b) =>
      a.localeCompare(b)
    );
  },
});

// ---- Undo ------------------------------------------------------------------------------

const undoTargetValidator = v.union(
  v.object({ ok: v.literal(false), message: v.string() }),
  v.object({
    ok: v.literal(true),
    userId: v.string(),
    inverse: activityInverseValidator,
  })
);
type UndoTarget = typeof undoTargetValidator.type;

/** What Undo would put back, if this viewer may. */
export const undoTarget = internalQuery({
  args: { actionId: v.id("agentActions") },
  returns: undoTargetValidator,
  handler: async (ctx, { actionId }): Promise<UndoTarget> => {
    const viewer = await resolveActive(ctx);
    const row = await ctx.db.get("agentActions", actionId);
    if (
      !(viewer?.access && row) ||
      row.organizationId !== viewer.access.organization.id
    ) {
      return { ok: false, message: "That isn't in your activity any more." };
    }
    if (row.undoneAt !== undefined) {
      return { ok: false, message: "It was already undone." };
    }
    if (row.inverse.kind === "none") {
      return { ok: false, message: row.inverse.reason };
    }
    const thread = row.threadId
      ? await ctx.db.get("threads", row.threadId)
      : null;
    if (!mayUndo(viewer, thread)) {
      return {
        ok: false,
        message:
          "Only the person who started this task or an agent manager can undo it.",
      };
    }
    return { ok: true, userId: viewer.userId, inverse: row.inverse };
  },
});

export const markUndone = internalMutation({
  args: { actionId: v.id("agentActions"), userId: v.string() },
  returns: v.null(),
  handler: async (ctx, { actionId, userId }) => {
    await ctx.db.patch("agentActions", actionId, {
      undoneAt: Date.now(),
      undoneBy: userId,
    });
    return null;
  },
});

const sameValue = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Fields of `after` someone changed since (the record's values now). */
export const changedSince = (
  now: Record<string, unknown>,
  after: Record<string, unknown>
): string[] =>
  Object.keys(after).filter((key) => !sameValue(now[key], after[key]));

/**
 * Puts an agent's record writes back, checked first: a record someone
 * changed or removed since is a conflict (nothing is put back), unless
 * `force`. Returns null when done, else what's in the way.
 */
export const undoAppRecords = internalMutation({
  args: {
    actionId: v.id("agentActions"),
    force: v.boolean(),
  },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { actionId, force }): Promise<string | null> => {
    const row = await ctx.db.get("agentActions", actionId);
    if (row?.inverse.kind !== "app_records") {
      return "There's nothing to put back.";
    }
    const { artifactId, added, changed, removed } = row.inverse;
    const artifact = await ctx.db.get("artifacts", artifactId);
    if (!artifact) {
      return "The app is gone, so its records can't be put back.";
    }
    const problems: string[] = [];
    const addedRows = await Promise.all(
      added.map((id) => ctx.db.get("artifactRows", id))
    );
    const changedRows = await Promise.all(
      changed.map((each) => ctx.db.get("artifactRows", each.id))
    );
    changed.forEach((each, index) => {
      const now = changedRows[index];
      if (!now) {
        problems.push("a record it changed was removed since");
        return;
      }
      if (changedSince(now.values, each.after).length > 0) {
        problems.push("a record it changed was changed again since");
      }
    });
    if (problems.length > 0 && !force) {
      return `Someone else touched these records after the agent did: ${[...new Set(problems)].join("; ")}.`;
    }
    for (const existing of addedRows) {
      if (existing) {
        // biome-ignore lint/performance/noAwaitInLoops: each removal recounts the app.
        const fresh = (await ctx.db.get("artifacts", artifactId)) ?? artifact;
        await removeRecord(ctx, fresh, existing);
      }
    }
    for (const [index, each] of changed.entries()) {
      const now = changedRows[index];
      if (now) {
        // biome-ignore lint/performance/noAwaitInLoops: one record at a time, checked.
        await patchRecord(ctx, artifact, now, each.before);
      }
    }
    for (const gone of removed) {
      // biome-ignore lint/performance/noAwaitInLoops: each insert recounts the app.
      const fresh = (await ctx.db.get("artifacts", artifactId)) ?? artifact;
      await insertRecord(ctx, {
        artifact: fresh,
        collection: gone.collection,
        createdBy: gone.createdBy,
        values: gone.values,
      });
    }
    return null;
  },
});

const undoResultValidator = v.union(
  v.object({ ok: v.literal(true) }),
  v.object({
    ok: v.literal(false),
    message: v.string(),
    /** Something changed since; `force` puts it back anyway. */
    conflict: v.boolean(),
    forceable: v.boolean(),
  })
);
type UndoResult = typeof undoResultValidator.type;

const refused = (
  message: string,
  conflict = false,
  forceable = false
): UndoResult => ({ ok: false, message, conflict, forceable });

const undoFile = async (
  fileUndo: FileUndo,
  roots: string[],
  force: boolean
): Promise<UndoResult> => {
  if (!(isDesktop() && workerConfigured())) {
    throw new ConvexError("Undo for files works in the Handoff desktop app.");
  }
  const result = await undoFileActionRequest({
    undo: fileUndo,
    roots,
    force,
  });
  if (result.ok) {
    return { ok: true };
  }
  return refused(
    result.message,
    result.code === "conflict",
    result.forceable === true
  );
};

/**
 * Undo on the Activity page: puts one change back, after checking nothing
 * changed since. A conflict says what changed; `force` (after the person
 * confirmed) puts it back anyway, keeping a copy of what's there now.
 */
const runInverse = async (
  ctx: ActionCtx,
  actionId: Id<"agentActions">,
  inverse: ActivityInverse,
  force: boolean
): Promise<UndoResult> => {
  if (inverse.kind === "file") {
    return await undoFile(inverse.undo, inverse.roots, force);
  }
  if (inverse.kind === "app_records") {
    const problem: string | null = await ctx.runMutation(
      internal.activity.undoAppRecords,
      { actionId, force }
    );
    return problem ? refused(problem, true, true) : { ok: true };
  }
  return refused(inverse.reason);
};

export const undo = action({
  args: { actionId: v.id("agentActions"), force: v.optional(v.boolean()) },
  returns: undoResultValidator,
  handler: async (ctx, { actionId, force }): Promise<UndoResult> => {
    const target: UndoTarget = await ctx.runQuery(
      internal.activity.undoTarget,
      {
        actionId,
      }
    );
    if (!target.ok) {
      return refused(target.message);
    }
    const result = await runInverse(
      ctx,
      actionId,
      target.inverse,
      force === true
    );
    if (result.ok) {
      await ctx.runMutation(internal.activity.markUndone, {
        actionId,
        userId: target.userId,
      });
    }
    return result;
  },
});
