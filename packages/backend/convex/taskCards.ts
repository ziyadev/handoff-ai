import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { query } from "./_generated/server";
import type { PresentedFile } from "./presentedFileModel";
import { presentedFileValidator } from "./presentedFileModel";
import type {
  CardMember,
  CardTeam,
  GateReport,
  OverviewView,
  TaskCardView,
} from "./taskCardModel";
import {
  buildOverview,
  buildTaskCard,
  openReviewIssues,
} from "./taskCardModel";
import { threadReader } from "./threadAccess";
import { threadAgents } from "./threadCore";
import {
  blockedSignIn,
  isChatThread,
  isLeadAgent,
  openAsks,
  threadKey,
} from "./threadModel";

// The Home chat's task cards (taskCardModel.ts): what each task a chat
// started looks like to the person right now, read from the task's own
// data (plan, open asks, approvals, presented files, agents, teams it
// created, report cards for the status gate). Reactive: the card updates
// in place as the task moves, instead of new messages in the chat.

/** Cards a chat shows at most (its newest tasks). */
const MAX_CARDS = 20;
const TODO_SCAN = 30;
const SCAN = 30;
const AUDIT_SCAN = 200;
const MAX_TEAM_LOOKUP = 100;
/** The Handoff tools that make a team or an agent for the person. */
/** Agents shown on a new team's card. */
const TEAM_AGENTS_MAX = 6;
const CREATES_TEAM = /^(?:orchestrators|teams?)_create/u;
const CREATES_ROLE = /^roles_create/u;

type Ctx = QueryCtx | MutationCtx;
type Activity = Doc<"threadActivities">;

const recent = async (
  ctx: Ctx,
  threadId: Id<"threads">,
  type: "approval" | "message" | "report" | "update"
): Promise<Activity[]> =>
  await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", threadId).eq("type", type)
    )
    .order("desc")
    .take(SCAN);

/** Files the task's messages, updates and reports present, newest first, once. */
const presentedFiles = (rows: readonly Activity[]): PresentedFile[] => {
  const seen = new Set<string>();
  const files: PresentedFile[] = [];
  const sorted = [...rows].sort((a, b) => b.at - a.at);
  for (const row of sorted) {
    const attachments =
      row.type === "message" || row.type === "update" || row.type === "report"
        ? (row.attachments ?? [])
        : [];
    for (const file of attachments) {
      if (!seen.has(file.path)) {
        seen.add(file.path);
        files.push(file);
      }
    }
  }
  return files;
};

/** Reports and turn updates, with what their agents stated (agentSays.ts). */
const gateReports = (rows: readonly Activity[]): GateReport[] =>
  rows.flatMap((row): GateReport[] => {
    if (row.type === "report") {
      return [
        {
          at: row.at,
          authorKey: row.authorKey ?? row.authorId,
          verdict: row.verdict,
          summary: row.summary,
          ...(row.says ? { says: row.says } : {}),
        },
      ];
    }
    if (row.type === "update") {
      return [
        {
          at: row.at,
          authorKey: row.authorKey ?? row.authorId,
          summary: row.summary,
          ...(row.says ? { says: row.says } : {}),
        },
      ];
    }
    return [];
  });

/** The task's agents: its lead, specialists and workers, by their role or team. */
const membersOf = async (
  ctx: Ctx,
  task: Doc<"threads">
): Promise<CardMember[]> => {
  const agents = await threadAgents(ctx, task._id);
  const members = await Promise.all(
    agents.map(async (agent): Promise<CardMember | null> => {
      const working = agent.status === "working";
      if (agent.kind === "orchestrator") {
        const team = await ctx.db.get("orchestrators", agent.orchestratorId);
        return {
          key: agent.key,
          kind: "team",
          name: team?.name ?? agent.name,
          working,
          ...(team ? { slug: team.slug, icon: team.icon } : {}),
          ...(isLeadAgent(agent, task) ? { isLead: true } : {}),
        };
      }
      const role = agent.roleId
        ? await ctx.db.get("agentRoles", agent.roleId)
        : null;
      return {
        key: agent.key,
        kind: "role",
        name: role?.name ?? agent.name,
        working,
        ...(role ? { slug: role.slug, roleId: role._id } : {}),
      };
    })
  );
  // One avatar per role: @writer and @writer-2 are the same agent to the person.
  const seen = new Set<string>();
  return members.filter((member): member is CardMember => {
    if (!member) {
      return false;
    }
    const id = `${member.kind}:${member.slug ?? member.key}`;
    if (seen.has(id)) {
      return false;
    }
    seen.add(id);
    return true;
  });
};

/** Teams and agents the task made (its approved workspace changes). */
const teamsMadeBy = async (
  ctx: Ctx,
  task: Doc<"threads">
): Promise<CardTeam[]> => {
  const rows = await ctx.db
    .query("auditLog")
    .withIndex("by_organizationId_and_at", (q) =>
      q.eq("organizationId", task.organizationId).gte("at", task._creationTime)
    )
    .take(AUDIT_SCAN);
  const made = rows.filter(
    (row) =>
      row.actor.threadId === task._id &&
      row.outcome === "ok" &&
      row.target &&
      (CREATES_TEAM.test(row.tool) || CREATES_ROLE.test(row.tool))
  );
  if (made.length === 0) {
    return [];
  }
  const [teams, roles] = await Promise.all([
    ctx.db
      .query("orchestrators")
      .withIndex("by_organizationId_and_slug", (q) =>
        q.eq("organizationId", task.organizationId)
      )
      .take(MAX_TEAM_LOOKUP),
    ctx.db
      .query("agentRoles")
      .withIndex("by_organizationId_and_slug", (q) =>
        q.eq("organizationId", task.organizationId)
      )
      .take(MAX_TEAM_LOOKUP),
  ]);
  const found: (CardTeam & { orchestratorId?: string })[] = [];
  for (const row of made) {
    const name = row.target?.label.trim().toLowerCase() ?? "";
    const isTeam = CREATES_TEAM.test(row.tool);
    const match = (isTeam ? teams : roles).find(
      (item) =>
        !item.archivedAt &&
        (item.name.toLowerCase() === name || item.slug === name)
    );
    if (match && !found.some((item) => item.slug === match.slug)) {
      found.push({
        kind: isTeam ? "team" : "role",
        name: match.name,
        slug: match.slug,
        ...(isTeam ? { orchestratorId: match._id } : {}),
      });
    }
  }
  return await Promise.all(
    found.map(async ({ orchestratorId, ...team }) => {
      if (!orchestratorId) {
        return team;
      }
      const agents = await ctx.db
        .query("agentRoles")
        .withIndex("by_orchestratorId_and_archivedAt", (q) =>
          q
            .eq("orchestratorId", orchestratorId as Id<"orchestrators">)
            .eq("archivedAt", undefined)
        )
        .take(TEAM_AGENTS_MAX);
      return {
        ...team,
        agents: agents.map((role) => ({
          name: role.name,
          purpose: role.purpose,
          ...(role.firstJob ? { firstJob: role.firstJob } : {}),
          roleId: role._id,
          slug: role.slug,
        })),
      };
    })
  );
};

/** The card of one task (taskCardModel.buildTaskCard over its data). */
export const loadTaskCard = async (
  ctx: Ctx,
  task: Doc<"threads">
): Promise<TaskCardView> => {
  const [todos, messages, updates, reports, approvals, members, teams] =
    await Promise.all([
      ctx.db
        .query("threadTodos")
        .withIndex("by_threadId_and_position", (q) =>
          q.eq("threadId", task._id)
        )
        .take(TODO_SCAN),
      recent(ctx, task._id, "message"),
      recent(ctx, task._id, "update"),
      recent(ctx, task._id, "report"),
      recent(ctx, task._id, "approval"),
      membersOf(ctx, task),
      teamsMadeBy(ctx, task),
    ]);
  const [ask] = await openAsks(ctx, task._id);
  const signIn = await blockedSignIn(ctx, task._id);
  const approval = approvals.find(
    (row) => row.type === "approval" && row.state === "pending"
  );
  return buildTaskCard({
    key: threadKey(task.number),
    title: task.title,
    status: task.status,
    attention: task.attention,
    todos: todos.map((todo) => ({ title: todo.title, status: todo.status })),
    ask: ask
      ? { question: ask.body, ...(ask.says ? { says: ask.says } : {}) }
      : null,
    signIn,
    approval:
      approval?.type === "approval" ? { question: approval.question } : null,
    files: presentedFiles([...messages, ...updates, ...reports]),
    reports: gateReports([...reports, ...updates]),
    members,
    teams,
  });
};

/** Open review issues on a task (the status gate, threadOps.setStatus). */
export const taskReviewIssues = async (
  ctx: Ctx,
  threadId: Id<"threads">
): Promise<string[]> => {
  const [reports, updates] = await Promise.all([
    recent(ctx, threadId, "report"),
    recent(ctx, threadId, "update"),
  ]);
  return openReviewIssues(gateReports([...reports, ...updates]));
};

const statusValidator = v.union(
  v.literal("working"),
  v.literal("needs-you"),
  v.literal("ready"),
  v.literal("done"),
  v.literal("stopped")
);

export const taskCardValidator = v.object({
  taskId: v.id("threads"),
  key: v.string(),
  title: v.string(),
  status: statusValidator,
  statusLabel: v.string(),
  done: v.array(v.string()),
  files: v.array(presentedFileValidator),
  teams: v.array(
    v.object({
      kind: v.union(v.literal("role"), v.literal("team")),
      name: v.string(),
      slug: v.string(),
      agents: v.optional(
        v.array(
          v.object({
            name: v.string(),
            purpose: v.string(),
            firstJob: v.optional(v.string()),
            roleId: v.optional(v.string()),
            slug: v.string(),
          })
        )
      ),
    })
  ),
  starters: v.array(v.string()),
  steps: v.array(v.object({ text: v.string(), href: v.optional(v.string()) })),
  members: v.array(
    v.object({
      key: v.string(),
      kind: v.union(v.literal("role"), v.literal("team")),
      name: v.string(),
      working: v.boolean(),
      slug: v.optional(v.string()),
      roleId: v.optional(v.string()),
      icon: v.optional(v.string()),
      isLead: v.optional(v.boolean()),
    })
  ),
  next: v.string(),
  line: v.string(),
  openReview: v.array(v.string()),
  action: v.optional(
    v.union(
      v.object({ kind: v.literal("answer"), label: v.string() }),
      v.object({
        kind: v.literal("open-file"),
        label: v.string(),
        path: v.string(),
      }),
      v.object({ kind: v.literal("open-task"), label: v.string() }),
      v.object({
        kind: v.literal("peek"),
        label: v.string(),
        peek: v.string(),
      }),
      v.object({ kind: v.literal("fix"), label: v.string(), href: v.string() })
    )
  ),
});

const overviewValidator = v.object({
  headline: v.string(),
  lines: v.array(
    v.object({ key: v.string(), status: statusValidator, text: v.string() })
  ),
});

/**
 * The viewer's chat's task cards (newest MAX_CARDS, oldest first) and its
 * "Where are we?" overview; null when the chat isn't theirs.
 */
export const forChat = query({
  args: { chatId: v.id("threads") },
  returns: v.union(
    v.null(),
    v.object({
      cards: v.array(taskCardValidator),
      overview: overviewValidator,
    })
  ),
  handler: async (ctx, { chatId }) => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return null;
    }
    const chat = await ctx.db.get("threads", chatId);
    if (
      !(chat && isChatThread(chat)) ||
      chat.organizationId !== actor.organizationId ||
      chat.createdBy !== actor.userId
    ) {
      return null;
    }
    const tasks = await ctx.db
      .query("threads")
      .withIndex("by_parentChatId", (q) => q.eq("parentChatId", chat._id))
      .order("desc")
      .take(MAX_CARDS);
    const views = await Promise.all(
      tasks
        .filter((task) => task.organizationId === actor.organizationId)
        .reverse()
        .map(async (task) => ({
          taskId: task._id,
          ...(await loadTaskCard(ctx, task)),
        }))
    );
    const overview: OverviewView = buildOverview(views);
    return { cards: views, overview };
  },
});
