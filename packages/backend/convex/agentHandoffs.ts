import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, query } from "./_generated/server";
import type { AgentHandoffStatus } from "./agentHandoffModel";
import {
  AGENT_HANDOFF_CONTEXT_MAX,
  AGENT_HANDOFF_EXPECTED_MAX,
  AGENT_HANDOFF_LIST_MAX,
  AGENT_HANDOFF_TASK_MAX,
  agentHandoffProblem,
  agentHandoffStatusValidator,
  findTeam,
  handoffBrief,
  MAX_AGENT_HANDOFF_CHAIN,
  nextChain,
  settledHandoffCard,
  teammatesOf,
} from "./agentHandoffModel";
import { taskPath } from "./orchestratorChat";
import { isSpecialistAgent } from "./orchestratorWake";
import { findLead } from "./teamModel";
import { ownsThread, threadReader } from "./threadAccess";
import {
  attachLink,
  findAgent,
  leadKey,
  postEvent,
  threadAgents,
} from "./threadCore";
import type { ParsedLink } from "./threadLinkParse";
import {
  isChatThread,
  isParkedThread,
  threadError,
  threadKey,
} from "./threadModel";
import { createManualThread } from "./threads";

// handoff_to_agent (agentHandoffModel.ts): one team's agent hands work to
// another team. `start` checks the guards, opens a task for the target
// (its agent picks it up with its own roles and permissions, under the
// source task's permission mode), links both tasks and records the
// hand-off. The way back is agentHandoffFinish.ts. `chain` is the whole
// chain a task is part of, for the thread page; `cardStatus` is how the work
// behind a hand-off card in a conversation ended, live.

/** Teams of a workspace the guard reads (archived ones too, for a clear error). */
const MAX_TEAMS = 100;
/** Hand-offs a chain query walks at most. */
const MAX_CHAIN_HOPS = 30;

const clean = (label: string, text: string, max: number, required: boolean) => {
  const value = text.trim();
  if ((required && value.length === 0) || value.length > max) {
    throw threadError(
      "invalid",
      `handoff_to_agent: ${label} must be ${required ? "1" : "0"}-${max} characters.`
    );
  }
  return value;
};

const taskReference = (task: Doc<"threads">): ParsedLink => ({
  kind: "task",
  provider: "handoff",
  ref: threadKey(task.number),
  title: task.title,
  url: taskPath(task.number),
});

/** The source agent (a specialist's key, else the lead) and its team. */
const sourceOf = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  fromKey: string | undefined
): Promise<{
  key: string;
  name: string;
  orchestratorId: Id<"orchestrators">;
}> => {
  const from = fromKey ? await findAgent(ctx, thread._id, fromKey) : null;
  if (isSpecialistAgent(from, thread)) {
    const team = await ctx.db.get("orchestrators", from.orchestratorId);
    return {
      key: from.key,
      name: team?.name ?? from.name,
      orchestratorId: from.orchestratorId,
    };
  }
  const lead = await ctx.db.get("orchestrators", thread.leadOrchestratorId);
  return {
    key: await leadKey(ctx, thread),
    name: lead?.name ?? "Handoff",
    orchestratorId: thread.leadOrchestratorId,
  };
};

/** Hand-offs from `threadId`, oldest first. */
const handoffsFrom = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">
): Promise<Doc<"agentHandoffs">[]> =>
  await ctx.db
    .query("agentHandoffs")
    .withIndex("by_fromThreadId_and_createdAt", (q) =>
      q.eq("fromThreadId", threadId)
    )
    .take(AGENT_HANDOFF_LIST_MAX);

/** The hand-off that opened `threadId`, if one did. */
const handoffInto = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">
): Promise<Doc<"agentHandoffs"> | null> =>
  await ctx.db
    .query("agentHandoffs")
    .withIndex("by_toThreadId", (q) => q.eq("toThreadId", threadId))
    .first();

export const start = internalMutation({
  args: {
    threadId: v.id("threads"),
    /** The specialist handing off; absent = the thread's lead. */
    fromKey: v.optional(v.string()),
    agent: v.string(),
    task: v.string(),
    context: v.string(),
    expectedResult: v.string(),
    wait: v.boolean(),
  },
  returns: v.object({
    threadId: v.id("threads"),
    threadKey: v.string(),
    path: v.string(),
    toName: v.string(),
  }),
  handler: async (ctx, args) => {
    const thread = await ctx.db.get("threads", args.threadId);
    if (!thread) {
      throw threadError("not_found", "handoff_to_agent: the thread is gone.");
    }
    if (isChatThread(thread)) {
      throw threadError(
        "invalid",
        "handoff_to_agent works in tasks; in a chat, start a task with create_task."
      );
    }
    if (isParkedThread(thread)) {
      throw threadError(
        "conflict",
        "handoff_to_agent refused, nothing was started: this task is parked in Backlog. Say one short line or wait."
      );
    }
    const task = clean("task", args.task, AGENT_HANDOFF_TASK_MAX, true);
    const context = clean(
      "context",
      args.context,
      AGENT_HANDOFF_CONTEXT_MAX,
      false
    );
    const expectedResult = clean(
      "expectedResult",
      args.expectedResult,
      AGENT_HANDOFF_EXPECTED_MAX,
      true
    );
    const source = await sourceOf(ctx, thread, args.fromKey);
    const teams = await ctx.db
      .query("orchestrators")
      .withIndex("by_organizationId_and_slug", (q) =>
        q.eq("organizationId", thread.organizationId)
      )
      .take(MAX_TEAMS);
    const target = findTeam(teams, args.agent);
    const incoming = await handoffInto(ctx, thread._id);
    const chain = nextChain(
      incoming?.chain ?? null,
      incoming?.toOrchestratorId ?? null,
      source.orchestratorId
    );
    const open = (await handoffsFrom(ctx, thread._id)).filter(
      (row) => row.status === "working"
    ).length;
    const problem = agentHandoffProblem({
      chain,
      names: new Map(teams.map((team) => [team._id, team.name])),
      openFromThread: open,
      sourceId: source.orchestratorId,
      target,
      teammates: teammatesOf(teams, source.orchestratorId),
      wanted: args.agent,
    });
    if (problem || !target) {
      throw threadError("invalid", `handoff_to_agent: ${problem}`);
    }
    const userId = thread.actingUserId ?? thread.createdBy;
    if (!userId) {
      throw threadError(
        "invalid",
        "handoff_to_agent: this task has no person to open a task for."
      );
    }
    const fromThreadKey = threadKey(thread.number);
    const lead = await findLead(ctx, thread.organizationId);
    const created = await createManualThread(
      ctx,
      { organizationId: thread.organizationId, userId },
      {
        title: task,
        brief: handoffBrief({
          context,
          expectedResult,
          fromName: source.name,
          fromThreadKey,
          task,
        }),
        // The same files, none when the source has none.
        repositoryId: thread.repositoryId ?? null,
        // Never more than a person allowed on the source task.
        ...(thread.permissionMode
          ? { permissionMode: thread.permissionMode }
          : {}),
        source: { kind: "manual", label: `Hand-off from ${source.name}` },
        kind: "task",
        orchestratorId: target._id,
      },
      {
        key: lead?.slug ?? "handoff",
        name: `${source.name} (from ${fromThreadKey})`,
      }
    );
    const opened = await ctx.db.get("threads", created.threadId);
    if (!opened) {
      throw threadError("unavailable", "handoff_to_agent: the task is gone.");
    }
    const toAgent = (await threadAgents(ctx, opened._id)).find(
      (agent) =>
        agent.kind === "orchestrator" && agent.orchestratorId === target._id
    );
    await ctx.db.insert("agentHandoffs", {
      organizationId: thread.organizationId,
      fromThreadId: thread._id,
      fromAgentKey: source.key,
      fromOrchestratorId: source.orchestratorId,
      toOrchestratorId: target._id,
      toThreadId: opened._id,
      toAgentKey: toAgent?.key ?? target.slug,
      task,
      context,
      expectedResult,
      wait: args.wait,
      chain,
      status: "working",
      createdAt: Date.now(),
    });
    await attachLink(ctx, opened, taskReference(thread), {
      how: `handed over by ${source.name}`,
      linkedByKey: lead?.slug,
      silent: true,
    });
    await attachLink(ctx, thread, taskReference(opened), {
      how: `handed to ${target.name}`,
      linkedByKey: source.key,
      silent: true,
    });
    const toThreadKey = threadKey(opened.number);
    await postEvent(ctx, thread, {
      actorId: source.key,
      kind: "routed",
      text: `handed "${task}" to ${target.name} ([${toThreadKey}](${taskPath(opened.number)}))`,
    });
    return {
      threadId: opened._id,
      threadKey: toThreadKey,
      path: taskPath(opened.number),
      toName: target.name,
    };
  },
});

// ---- The chain, for the thread page ----------------------------------------------------

const hopValidator = v.object({
  id: v.id("agentHandoffs"),
  from: v.object({ name: v.string(), threadKey: v.string(), path: v.string() }),
  to: v.object({ name: v.string(), threadKey: v.string(), path: v.string() }),
  task: v.string(),
  status: agentHandoffStatusValidator,
  result: v.optional(v.string()),
  wait: v.boolean(),
  /** How far down the chain (0 = the first hand-off). */
  depth: v.number(),
});

export interface ChainHop {
  depth: number;
  from: { name: string; path: string; threadKey: string };
  id: Id<"agentHandoffs">;
  result?: string;
  status: AgentHandoffStatus;
  task: string;
  to: { name: string; path: string; threadKey: string };
  wait: boolean;
}

const threadPlace = async (ctx: QueryCtx, threadId: Id<"threads">) => {
  const row = await ctx.db.get("threads", threadId);
  return row
    ? { threadKey: threadKey(row.number), path: taskPath(row.number) }
    : { threadKey: "a deleted task", path: "" };
};

const teamName = async (ctx: QueryCtx, id: Id<"orchestrators">) =>
  (await ctx.db.get("orchestrators", id))?.name ?? "A removed team";

const toHop = async (
  ctx: QueryCtx,
  row: Doc<"agentHandoffs">,
  depth: number
): Promise<ChainHop> => ({
  id: row._id,
  from: {
    name: await teamName(ctx, row.fromOrchestratorId),
    ...(await threadPlace(ctx, row.fromThreadId)),
  },
  to: {
    name: await teamName(ctx, row.toOrchestratorId),
    ...(await threadPlace(ctx, row.toThreadId)),
  },
  task: row.task,
  status: row.status,
  ...(row.result ? { result: row.result.summary } : {}),
  wait: row.wait,
  depth,
});

/**
 * Every hand-off the task is part of, top first: the ones that led to it
 * (up to the first source), then what it and the tasks it opened handed
 * on. Live: a status change shows at once. Empty when none.
 */
export const chain = query({
  args: { threadId: v.id("threads") },
  returns: v.array(hopValidator),
  handler: async (ctx, { threadId }) => {
    const actor = await threadReader(ctx);
    if (!(await ownsThread(ctx, actor, threadId))) {
      return [];
    }
    const above: Doc<"agentHandoffs">[] = [];
    const seen = new Set<Id<"threads">>([threadId]);
    let current = threadId;
    while (above.length < MAX_AGENT_HANDOFF_CHAIN) {
      // biome-ignore lint/performance/noAwaitInLoops: one step up at a time.
      const incoming = await handoffInto(ctx, current);
      if (!incoming || seen.has(incoming.fromThreadId)) {
        break;
      }
      above.unshift(incoming);
      seen.add(incoming.fromThreadId);
      current = incoming.fromThreadId;
    }
    const rows: { depth: number; row: Doc<"agentHandoffs"> }[] = above.map(
      (row, index) => ({ depth: index, row })
    );
    // Down from this task, breadth first.
    let level: Id<"threads">[] = [threadId];
    let depth = above.length;
    while (level.length > 0 && rows.length < MAX_CHAIN_HOPS) {
      const next: Id<"threads">[] = [];
      for (const from of level) {
        for (const row of await handoffsFrom(ctx, from)) {
          if (seen.has(row.toThreadId) || rows.length >= MAX_CHAIN_HOPS) {
            continue;
          }
          seen.add(row.toThreadId);
          rows.push({ depth, row });
          next.push(row.toThreadId);
        }
      }
      level = next;
      depth += 1;
    }
    return await Promise.all(
      rows.map(({ depth: at, row }) => toHop(ctx, row, at))
    );
  },
});

// ---- A hand-off card's live outcome ---------------------------------------------------

const settledCardValidator = v.union(
  v.null(),
  v.object({
    status: v.union(
      v.literal("done"),
      v.literal("blocked"),
      v.literal("failed"),
      v.literal("cancelled")
    ),
    detail: v.optional(v.string()),
  })
);

/**
 * How the work a hand-off card in a conversation stands for ended, read
 * live from the sources of truth (settledHandoffCard): the card itself is
 * posted once and never edited, so without this it kept saying "Working"
 * after the hand-off was cancelled, failed or done. Null while the work is
 * open (the card shows its agent's live state), or for a card the reader
 * can't see.
 */
export const cardStatus = query({
  args: { activityId: v.id("threadActivities") },
  returns: settledCardValidator,
  handler: async (ctx, { activityId }) => {
    const card = await ctx.db.get("threadActivities", activityId);
    if (card?.type !== "handoff") {
      return null;
    }
    const actor = await threadReader(ctx);
    if (!(await ownsThread(ctx, actor, card.threadId))) {
      return null;
    }
    const task = await ctx.db.get("threads", card.threadId);
    const handoff = (
      await ctx.db
        .query("agentHandoffs")
        .withIndex("by_toThreadId", (q) => q.eq("toThreadId", card.threadId))
        .take(AGENT_HANDOFF_LIST_MAX)
    ).find((row) => row.toAgentKey === card.toId);
    return settledHandoffCard({
      ...(handoff ? { handoff } : {}),
      taskStatus: task?.status,
    });
  },
});
