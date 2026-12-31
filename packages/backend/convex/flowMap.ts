import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { query } from "./_generated/server";
import type {
  FlowActivityInput,
  FlowAgentInput,
  FlowGraph,
  FlowHandoffInput,
  FlowSessionInput,
  PlanTeamInput,
} from "./flowMapModel";
import {
  buildPlanFlow,
  buildThreadFlow,
  FLOW_ACTIVITIES_MAX,
  FLOW_AGENTS_MAX,
  FLOW_HANDOFFS_MAX,
  FLOW_PLAN_ROLES_MAX,
  FLOW_PLAN_TEAMS_MAX,
  FLOW_SESSION_ITEMS_MAX,
  FLOW_TURNS_MAX,
  flowGraphValidator,
} from "./flowMapModel";
import { isDesktop } from "./harnessFallback";
import { describeSchedule } from "./routineSchedule";
import { MAX_ORCHESTRATORS } from "./teamModel";
import { ownsThread, threadReader } from "./threadAccess";
import { threadKey } from "./threadModel";
import { resolveActive } from "./workspaces";

// The flow map's queries (flowMapModel.ts): a task's flow from its real
// records, and the planned flow of a routine or a team from its setup.
// Every read is bounded and indexed. The live step of a turn running right
// now is merged in by the page from threads.liveFor (it changes ~1/s), so
// this query re-runs only when an agent, run, activity or turn changes.

const ACTIVITY_TYPES = [
  "delegation",
  "handoff",
  "report",
  "update",
  "approval",
] as const;

const flowActivity = (
  row: Doc<"threadActivities">
): FlowActivityInput | undefined => {
  switch (row.type) {
    case "delegation":
    case "handoff":
      return {
        type: row.type,
        at: row.at,
        fromId: row.fromId,
        toId: row.toId,
        task: row.task,
        ...(row.summary ? { summary: row.summary } : {}),
      };
    case "report":
    case "update":
      return {
        type: row.type,
        at: row.at,
        authorId: row.authorId,
        summary: row.summary,
      };
    case "approval":
      return {
        type: "approval",
        at: row.at,
        authorId: row.authorId,
        question: row.question,
        state: row.state,
      };
    case "message":
      return {
        type: "message",
        at: row.at,
        authorId: row.authorId,
        body: row.body,
        ...(row.ask ? { ask: { state: row.ask.state } } : {}),
      };
    default:
      return;
  }
};

const threadActivities = async (ctx: QueryCtx, threadId: Id<"threads">) => {
  const byType = await Promise.all(
    ACTIVITY_TYPES.map((type) =>
      ctx.db
        .query("threadActivities")
        .withIndex("by_threadId_and_type_and_at", (q) =>
          q.eq("threadId", threadId).eq("type", type)
        )
        .order("desc")
        .take(FLOW_ACTIVITIES_MAX)
    )
  );
  // Open asks are messages: only the newest few can still be open.
  const messages = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", threadId).eq("type", "message")
    )
    .order("desc")
    .take(FLOW_ACTIVITIES_MAX);
  const asks = messages.filter((row) => row.type === "message" && row.ask);
  return [...byType.flat(), ...asks].flatMap((row) => {
    const item = flowActivity(row);
    return item ? [item] : [];
  });
};

/** The person's first message: what they asked for. */
const firstRequest = async (ctx: QueryCtx, threadId: Id<"threads">) => {
  const first = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", threadId).eq("type", "message")
    )
    .first();
  if (first?.type === "message" && first.authorId.startsWith("user:")) {
    return { at: first.at, text: first.body };
  }
  // Handed off from New task: the ask is the task's title, not a message.
  const thread = await ctx.db.get("threads", threadId);
  if (thread) {
    return { at: thread._creationTime, text: thread.title };
  }
};

const helperSession = async (
  ctx: QueryCtx,
  sessionId: Id<"sessions">
): Promise<FlowSessionInput | undefined> => {
  const session = await ctx.db.get("sessions", sessionId);
  if (!session) {
    return;
  }
  const items = await ctx.db
    .query("sessionItems")
    .withIndex("by_sessionId_and_seq", (q) => q.eq("sessionId", sessionId))
    .order("desc")
    .take(FLOW_SESSION_ITEMS_MAX);
  return {
    _id: session._id,
    agentKey: session.agentKey,
    state: session.state,
    startedAt: session.startedAt,
    ...(session.endedAt === undefined ? {} : { endedAt: session.endedAt }),
    ...(session.queuedAt === undefined ? {} : { queuedAt: session.queuedAt }),
    ...(session.prUrl ? { prUrl: session.prUrl } : {}),
    ...(session.browserSites ? { browserSites: session.browserSites } : {}),
    toolCalls: items.flatMap((item) =>
      item.type === "tool-call" ? [item.tool] : []
    ),
  };
};

const teamName = async (ctx: QueryCtx, id: Id<"orchestrators">) =>
  (await ctx.db.get("orchestrators", id))?.name ?? "Another team";

const taskKey = async (ctx: QueryCtx, id: Id<"threads">) => {
  const thread = await ctx.db.get("threads", id);
  return thread ? threadKey(thread.number) : undefined;
};

const handoffsOf = async (ctx: QueryCtx, threadId: Id<"threads">) => {
  const [outgoingRows, incomingRow] = await Promise.all([
    ctx.db
      .query("agentHandoffs")
      .withIndex("by_fromThreadId_and_createdAt", (q) =>
        q.eq("fromThreadId", threadId)
      )
      .order("desc")
      .take(FLOW_HANDOFFS_MAX),
    ctx.db
      .query("agentHandoffs")
      .withIndex("by_toThreadId", (q) => q.eq("toThreadId", threadId))
      .first(),
  ]);
  const outgoing: FlowHandoffInput[] = await Promise.all(
    outgoingRows.reverse().map(async (row) => {
      const key = await taskKey(ctx, row.toThreadId);
      return {
        id: row._id,
        fromAgentKey: row.fromAgentKey,
        teamName: await teamName(ctx, row.toOrchestratorId),
        task: row.task,
        status: row.status,
        createdAt: row.createdAt,
        ...(row.finishedAt === undefined ? {} : { finishedAt: row.finishedAt }),
        ...(row.result ? { result: row.result.summary } : {}),
        ...(key ? { threadKey: key } : {}),
      };
    })
  );
  if (!incomingRow) {
    return { outgoing };
  }
  const key = await taskKey(ctx, incomingRow.fromThreadId);
  return {
    outgoing,
    incoming: {
      id: incomingRow._id,
      teamName: await teamName(ctx, incomingRow.fromOrchestratorId),
      task: incomingRow.task,
      createdAt: incomingRow.createdAt,
      ...(key ? { threadKey: key } : {}),
    },
  };
};

/** A task's flow, from its real records; null when it isn't readable. */
export const forThread = query({
  args: { threadId: v.id("threads") },
  returns: v.union(flowGraphValidator, v.null()),
  handler: async (ctx, { threadId }): Promise<FlowGraph | null> => {
    if (!(await ownsThread(ctx, await threadReader(ctx), threadId))) {
      return null;
    }
    const agentRows = await ctx.db
      .query("threadAgents")
      .withIndex("by_threadId_and_key", (q) => q.eq("threadId", threadId))
      .take(FLOW_AGENTS_MAX);
    const [activities, request, turns, browserRows, handoffs] =
      await Promise.all([
        threadActivities(ctx, threadId),
        firstRequest(ctx, threadId),
        ctx.db
          .query("turnWork")
          .withIndex("by_threadId_and_endedAt", (q) =>
            q.eq("threadId", threadId)
          )
          .order("desc")
          .take(FLOW_TURNS_MAX),
        ctx.db
          .query("browserSessions")
          .withIndex("by_threadId_and_agentKey", (q) =>
            q.eq("threadId", threadId)
          )
          .take(FLOW_AGENTS_MAX),
        handoffsOf(ctx, threadId),
      ]);
    const sessions = await Promise.all(
      agentRows.flatMap((agent) =>
        agent.kind === "worker" && agent.sessionId
          ? [helperSession(ctx, agent.sessionId)]
          : []
      )
    );
    const charters = await Promise.all(
      agentRows.map(async (agent) =>
        agent.kind === "orchestrator" && agent.delegatedByKey
          ? (await ctx.db.get("orchestrators", agent.orchestratorId))?.charter
          : undefined
      )
    );
    const agents: FlowAgentInput[] = agentRows.map((agent, at) => {
      const charter = charters[at];
      return {
        key: agent.key,
        kind: agent.kind,
        name: agent.name,
        roleLabel: agent.roleLabel,
        status: agent.status,
        ...(charter ? { charter } : {}),
        ...(agent.activity ? { activity: agent.activity } : {}),
        ...(agent.delegatedByKey
          ? { delegatedByKey: agent.delegatedByKey }
          : {}),
        ...(agent.harnessId ? { harnessId: agent.harnessId } : {}),
        ...(agent.sessionId ? { sessionId: agent.sessionId } : {}),
        ...(agent.lastActiveAt === undefined
          ? {}
          : { lastActiveAt: agent.lastActiveAt }),
        ...(agent.pendingAsk
          ? { pendingAsk: { question: agent.pendingAsk.question } }
          : {}),
      };
    });
    return buildThreadFlow({
      agents,
      activities,
      ...(request ? { request } : {}),
      sessions: sessions.flatMap((row) => (row ? [row] : [])),
      turns: turns.map((turn) => ({
        agentKey: turn.agentKey,
        tools: turn.steps.flatMap((step) => (step.tool ? [step.tool] : [])),
      })),
      browserAgents: browserRows.map((row) => row.agentKey),
      outgoing: handoffs.outgoing,
      ...(handoffs.incoming ? { incoming: handoffs.incoming } : {}),
    });
  },
});

// ---- Plans --------------------------------------------------------------------

const planTeam = async (
  ctx: QueryCtx,
  team: Doc<"orchestrators">
): Promise<PlanTeamInput> => {
  const roles = await ctx.db
    .query("agentRoles")
    .withIndex("by_orchestratorId_and_archivedAt", (q) =>
      q.eq("orchestratorId", team._id).eq("archivedAt", undefined)
    )
    .take(FLOW_PLAN_ROLES_MAX);
  return {
    id: team._id,
    name: team.name,
    charter: team.charter,
    isLead: team.isLead,
    acceptsHandoffs: team.acceptsHandoffs,
    roles: roles.map((role) => ({
      id: role._id,
      name: role.name,
      purpose: role.purpose,
      harnessId: role.harnessId,
      integrationIds: role.integrationIds,
      permission: role.permission,
      ...(role.desktopApps ? { desktopApps: true } : {}),
    })),
  };
};

/** The teams `team` can hand work to: its own sub-teams, else (the lead) the teams that take hand-offs. */
const handTargets = async (
  ctx: QueryCtx,
  team: Doc<"orchestrators">
): Promise<Doc<"orchestrators">[]> => {
  const children = await ctx.db
    .query("orchestrators")
    .withIndex("by_parentOrchestratorId", (q) =>
      q.eq("parentOrchestratorId", team._id)
    )
    .take(FLOW_PLAN_TEAMS_MAX * 2);
  const active = children.filter((row) => row.archivedAt === undefined);
  if (active.length > 0 || !team.isLead) {
    return active.slice(0, FLOW_PLAN_TEAMS_MAX);
  }
  const all = await ctx.db
    .query("orchestrators")
    .withIndex("by_organizationId_and_archivedAt_and_position", (q) =>
      q.eq("organizationId", team.organizationId).eq("archivedAt", undefined)
    )
    .take(MAX_ORCHESTRATORS);
  return all
    .filter(
      (row) =>
        !row.isLead &&
        row.acceptsHandoffs &&
        row.parentOrchestratorId === undefined &&
        row.status === "online"
    )
    .slice(0, FLOW_PLAN_TEAMS_MAX);
};

const leadOf = async (ctx: QueryCtx, organizationId: string) =>
  await ctx.db
    .query("orchestrators")
    .withIndex("by_organizationId_and_isLead", (q) =>
      q.eq("organizationId", organizationId).eq("isLead", true)
    )
    .first();

const planFor = async (
  ctx: QueryCtx,
  team: Doc<"orchestrators">,
  start?: { job: string; name: string }
): Promise<FlowGraph> => {
  const targets = await handTargets(ctx, team);
  const [own, handsTo] = await Promise.all([
    planTeam(ctx, team),
    Promise.all(targets.map((row) => planTeam(ctx, row))),
  ]);
  return buildPlanFlow({
    desktop: isDesktop(),
    team: own,
    handsTo,
    ...(start ? { start } : {}),
  });
};

const TRIGGER_NAME: Record<string, string> = {
  schedule: "On a schedule",
  folder: "When a file arrives",
  form_entry: "When a form is filled in",
  task_finished: "When a task finishes",
  inbox_message: "When a message comes in",
  manual: "When you start it",
  script: "When a check sees a change",
};

/** What starts a routine, in plain words. */
const routineStart = (routine: Doc<"routines">) => {
  const kind = routine.trigger?.kind ?? "schedule";
  const job =
    routine.when ??
    routine.whenPreview ??
    (kind === "schedule"
      ? describeSchedule(routine.schedule, routine.timezone)
      : TRIGGER_NAME[kind]);
  return { name: TRIGGER_NAME[kind] ?? "When it starts", job: job ?? "" };
};

/** A routine's planned flow: its trigger → its team → helpers and teams. */
export const forRoutine = query({
  args: { routineId: v.id("routines") },
  returns: v.union(flowGraphValidator, v.null()),
  handler: async (ctx, { routineId }): Promise<FlowGraph | null> => {
    const current = await resolveActive(ctx);
    const organizationId = current?.access?.organization.id;
    const routine = await ctx.db.get("routines", routineId);
    if (!(organizationId && routine?.organizationId === organizationId)) {
      return null;
    }
    const picked = routine.orchestratorId
      ? await ctx.db.get("orchestrators", routine.orchestratorId)
      : null;
    const team =
      picked && picked.archivedAt === undefined
        ? picked
        : await leadOf(ctx, organizationId);
    if (!team) {
      return null;
    }
    return await planFor(ctx, team, routineStart(routine));
  },
});

/** A team's planned flow: you → the team → its helpers and the teams it hands to. */
export const forTeam = query({
  args: { orchestratorId: v.id("orchestrators") },
  returns: v.union(flowGraphValidator, v.null()),
  handler: async (ctx, { orchestratorId }): Promise<FlowGraph | null> => {
    const current = await resolveActive(ctx);
    const organizationId = current?.access?.organization.id;
    const team = await ctx.db.get("orchestrators", orchestratorId);
    if (
      !(organizationId && team?.organizationId === organizationId) ||
      team.archivedAt !== undefined
    ) {
      return null;
    }
    return await planFor(ctx, team);
  },
});
