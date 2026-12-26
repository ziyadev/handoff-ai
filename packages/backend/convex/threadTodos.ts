import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, query } from "./_generated/server";
import { ownsThread, threadReader } from "./threadAccess";
import { insertActivity } from "./threadCore";
import type { PlanCounts, ThreadStatus } from "./threadModel";
import { threadError } from "./threadModel";
import type { ThreadTodo, TodoStatus } from "./threadTodoModel";
import {
  MAX_THREAD_TODOS,
  parseTodoId,
  TODO_TITLE_MAX,
  threadTodoValidator,
  todoId,
  todoStatusValidator,
} from "./threadTodoModel";

// The thread plan (threadTodoModel.ts): the lead orchestrator writes it with
// `update_todos` (write) and `delegate` links items to the worker
// (linkTodos); people read it above the composer (list). Kept off the thread
// doc and out of the timeline so plan edits don't re-run threads.get or add
// activity rows; the done / total counts for board cards and the id counter
// live on the thread's `threadPlans` row (syncPlanRow), never on the thread
// doc, so a plan edit doesn't conflict with the thread's other writes. Must not import threadOps.ts (threadOps
// imports this).

const WHITESPACE_RUN = /\s+/gu;
/** Role slugs named in the unknown-assignee error. */
const MAX_ROLES_LISTED = 12;
const LEADING_AT_SIGN = /^@+/u;

/** The thread's plan rows, in display order. */
export const listTodoRows = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">
): Promise<Doc<"threadTodos">[]> =>
  await ctx.db
    .query("threadTodos")
    .withIndex("by_threadId_and_position", (q) => q.eq("threadId", threadId))
    .take(MAX_THREAD_TODOS);

const OPEN_STATUSES = new Set<TodoStatus>(["pending", "in_progress"]);
const CLOSING_STATUSES = new Set<ThreadStatus>(["done", "failed", "cancelled"]);

const hasOpenItems = (rows: Doc<"threadTodos">[]) =>
  rows.some((row) => OPEN_STATUSES.has(row.status));

const planCounts = (rows: Doc<"threadTodos">[]): PlanCounts => ({
  done: rows.filter((row) => row.status === "done").length,
  cancelled: rows.filter((row) => row.status === "cancelled").length,
  total: rows.length,
});

/** The thread's card counts for these plan rows (syncPlanRow). */
export const planCountFields = (
  rows: Doc<"threadTodos">[]
): { planDone: number; planTotal: number } => {
  const plan = planCounts(rows);
  return { planDone: plan.done, planTotal: plan.total - plan.cancelled };
};

/** The thread's plan bookkeeping row (threadPlanFields), if it has one. */
const planRow = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">
): Promise<Doc<"threadPlans"> | null> =>
  await ctx.db
    .query("threadPlans")
    .withIndex("by_threadId", (q) => q.eq("threadId", threadId))
    .unique();

/**
 * A board card's plan counts: the plan row, else what older versions kept on
 * the thread doc (0 / 0 without a plan).
 */
export const cardPlanCounts = async (
  ctx: QueryCtx,
  thread: Doc<"threads">
): Promise<{ planDone: number; planTotal: number }> => {
  const row = await planRow(ctx, thread._id);
  return {
    planDone: row?.planDone ?? thread.planDone ?? 0,
    planTotal: row?.planTotal ?? thread.planTotal ?? 0,
  };
};

/**
 * Keeps the card counts (`planDone` / `planTotal`: done items and items not
 * cancelled) and the id counter in step with the plan, on the thread's plan
 * row: never on the thread doc, so a plan edit doesn't conflict with the
 * thread's other writes (a lead updating its plan while workers report).
 * Writes only when something changed.
 */
const syncPlanRow = async (
  ctx: MutationCtx,
  thread: Pick<Doc<"threads">, "_id" | "organizationId" | "todoSeq">,
  rows: Doc<"threadTodos">[],
  issuedSeq?: number
): Promise<void> => {
  const { planDone, planTotal } = planCountFields(rows);
  const row = await planRow(ctx, thread._id);
  const todoSeq = Math.max(
    row?.todoSeq ?? 0,
    thread.todoSeq ?? 0,
    issuedSeq ?? 0,
    ...rows.map((each) => each.seq)
  );
  if (!row) {
    await ctx.db.insert("threadPlans", {
      threadId: thread._id,
      organizationId: thread.organizationId,
      todoSeq,
      planDone,
      planTotal,
      updatedAt: Date.now(),
    });
    return;
  }
  if (
    row.todoSeq === todoSeq &&
    row.planDone === planDone &&
    row.planTotal === planTotal
  ) {
    return;
  }
  await ctx.db.patch("threadPlans", row._id, {
    todoSeq,
    planDone,
    planTotal,
    updatedAt: Date.now(),
  });
};

/**
 * Timeline anchors for the plan: "plan-started" when it goes from no open
 * items to some (or a re-plan leaves open items: the card moves down to
 * the new plan), "plan-finished" when the last open item settles. Plain
 * events: no lastUpdate, no inbox notification, no orchestrator wake.
 */
const announcePlanChange = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  before: Doc<"threadTodos">[],
  after: Doc<"threadTodos">[],
  replanned = false
): Promise<void> => {
  const wasOpen = hasOpenItems(before);
  const isOpen = hasOpenItems(after);
  if (wasOpen === isOpen && !(replanned && isOpen)) {
    return;
  }
  const plan = planCounts(after);
  await insertActivity(ctx, thread, {
    type: "event",
    kind: isOpen ? "plan-started" : "plan-finished",
    text: isOpen
      ? "Plan started"
      : `Plan finished: ${plan.done} done, ${plan.cancelled} cancelled`,
    plan,
  });
};

const toThreadTodo = (row: Doc<"threadTodos">): ThreadTodo => ({
  id: todoId(row.seq),
  title: row.title,
  status: row.status,
  assigneeKey: row.assigneeKey,
  roleId: row.roleId,
  sessionId: row.sessionId,
  updatedAt: row.updatedAt,
});

/** The plan of a thread in the viewer's workspace ([] otherwise). */
export const list = query({
  args: { threadId: v.id("threads") },
  returns: v.array(threadTodoValidator),
  handler: async (ctx, { threadId }) => {
    const actor = await threadReader(ctx);
    if (!(await ownsThread(ctx, actor, threadId))) {
      return [];
    }
    const rows = await listTodoRows(ctx, threadId);
    return rows.map(toThreadTodo);
  },
});

// ---- update_todos -------------------------------------------------------------------

const todoItemValidator = v.object({
  id: v.optional(v.string()),
  title: v.optional(v.string()),
  status: v.optional(todoStatusValidator),
  assignee: v.optional(v.string()),
});

const writtenTodoValidator = v.object({
  id: v.string(),
  title: v.string(),
  status: todoStatusValidator,
  assignee: v.optional(v.string()),
});

interface TodoItemInput {
  assignee?: string;
  id?: string;
  status?: TodoStatus;
  title?: string;
}

/** Who an item is assigned to; null clears it. */
interface Assignment {
  assigneeKey?: string;
  roleId?: Id<"agentRoles">;
  sessionId?: Id<"sessions">;
}

/** One validated change: a patch of an existing row or a new row. */
type PlannedChange =
  | {
      assignment?: Assignment;
      kind: "patch";
      row: Doc<"threadTodos">;
      status?: TodoStatus;
      title?: string;
    }
  | {
      assignment?: Assignment;
      kind: "insert";
      status: TodoStatus;
      title: string;
    };

const invalid = (message: string) =>
  threadError("invalid", `update_todos: ${message}`);

/** Trimmed, whitespace-collapsed title (undefined when not given or blank). */
const cleanTitle = (title: string | undefined): string | undefined => {
  const clean = title?.trim().replace(WHITESPACE_RUN, " ");
  if (!clean) {
    return;
  }
  if (clean.length > TODO_TITLE_MAX) {
    throw invalid(`titles are 1-${TODO_TITLE_MAX} characters.`);
  }
  return clean;
};

const findThreadAgent = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  key: string
) =>
  await ctx.db
    .query("threadAgents")
    .withIndex("by_threadId_and_key", (q) =>
      q.eq("threadId", threadId).eq("key", key)
    )
    .unique();

/** Active role slugs of the workspace, for the unknown-assignee error. */
const roleSlugsOf = async (
  ctx: MutationCtx,
  organizationId: string
): Promise<string[]> =>
  (
    await ctx.db
      .query("agentRoles")
      .withIndex("by_organizationId_and_archivedAt", (q) =>
        q.eq("organizationId", organizationId).eq("archivedAt", undefined)
      )
      .take(MAX_ROLES_LISTED)
  ).map((role) => role.slug);

/**
 * Who `assignee` names ("" = clear): an agent on the thread (actual owner)
 * wins; else an active role of the workspace (planned owner: roleId only,
 * delegate swaps in the worker). Otherwise a model-readable error.
 */
const resolveAssignee = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  assignee: string | undefined
): Promise<Assignment | undefined> => {
  if (assignee === undefined) {
    return;
  }
  const key = assignee.trim().replace(LEADING_AT_SIGN, "");
  if (key.length === 0) {
    return {};
  }
  const lower = key.toLowerCase();
  const agent =
    (await findThreadAgent(ctx, thread._id, key)) ??
    (lower === key ? null : await findThreadAgent(ctx, thread._id, lower));
  if (agent) {
    return {
      assigneeKey: agent.key,
      roleId: agent.roleId,
      sessionId: agent.sessionId,
    };
  }
  const role = await ctx.db
    .query("agentRoles")
    .withIndex("by_organizationId_and_slug", (q) =>
      q.eq("organizationId", thread.organizationId).eq("slug", lower)
    )
    .first();
  if (role && role.archivedAt === undefined) {
    return { roleId: role._id };
  }
  const roles = await roleSlugsOf(ctx, thread.organizationId);
  throw invalid(
    `no agent @${key} on this thread and no role "${key}" (roles: ${roles.join(", ") || "none"}).`
  );
};

const existingRow = (
  rows: Doc<"threadTodos">[],
  id: string
): Doc<"threadTodos"> => {
  const seq = parseTodoId(id);
  const row = rows.find((item) => item.seq === seq);
  if (!row) {
    const ids = rows.map((item) => todoId(item.seq)).join(", ") || "none";
    throw invalid(`no item "${id.trim()}" (ids: ${ids}).`);
  }
  return row;
};

const planChange = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  rows: Doc<"threadTodos">[],
  item: TodoItemInput
): Promise<PlannedChange> => {
  const title = cleanTitle(item.title);
  const assignment = await resolveAssignee(ctx, thread, item.assignee);
  // A blank id is a new item, like a missing one.
  const id = item.id?.trim();
  if (id) {
    return {
      kind: "patch",
      row: existingRow(rows, id),
      title,
      status: item.status,
      assignment,
    };
  }
  if (title === undefined) {
    throw invalid("a new item needs a title.");
  }
  return {
    kind: "insert",
    title,
    status: item.status ?? "pending",
    assignment,
  };
};

/** Validates every item before anything is written. */
const planChanges = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  rows: Doc<"threadTodos">[],
  items: TodoItemInput[],
  replace: boolean
): Promise<PlannedChange[]> => {
  if (items.length === 0) {
    throw invalid("pass at least one item.");
  }
  const changes: PlannedChange[] = [];
  for (const item of items) {
    // biome-ignore lint/performance/noAwaitInLoops: at most MAX_THREAD_TODOS items, validated in order.
    changes.push(await planChange(ctx, thread, rows, item));
  }
  const inserts = changes.filter((change) => change.kind === "insert").length;
  const kept = replace
    ? new Set(
        changes.flatMap((change) =>
          change.kind === "patch" ? [change.row._id] : []
        )
      ).size
    : rows.length;
  if (kept + inserts > MAX_THREAD_TODOS) {
    throw invalid(
      `at most ${MAX_THREAD_TODOS} items; re-plan with replace: true to drop finished ones.`
    );
  }
  return changes;
};

const assignmentFields = (assignment: Assignment | undefined) =>
  assignment
    ? {
        assigneeKey: assignment.assigneeKey,
        roleId: assignment.roleId,
        sessionId: assignment.sessionId,
      }
    : {};

/**
 * Applies validated changes; returns the row ids in listed order and the
 * highest item seq issued (syncPlanRow stores it).
 */
const applyChanges = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  rows: Doc<"threadTodos">[],
  changes: PlannedChange[]
): Promise<{ listed: Id<"threadTodos">[]; seq: number }> => {
  const now = Date.now();
  // Never below an id already issued, even one a re-plan deleted.
  const plan = await planRow(ctx, thread._id);
  let seq = Math.max(
    plan?.todoSeq ?? 0,
    thread.todoSeq ?? 0,
    ...rows.map((row) => row.seq)
  );
  let position = Math.max(-1, ...rows.map((row) => row.position));
  const listed: Id<"threadTodos">[] = [];
  for (const change of changes) {
    if (change.kind === "patch") {
      // biome-ignore lint/performance/noAwaitInLoops: bounded, in listed order.
      await ctx.db.patch("threadTodos", change.row._id, {
        ...(change.title === undefined ? {} : { title: change.title }),
        ...(change.status === undefined ? {} : { status: change.status }),
        ...assignmentFields(change.assignment),
        updatedAt: now,
      });
      listed.push(change.row._id);
      continue;
    }
    seq += 1;
    position += 1;
    listed.push(
      await ctx.db.insert("threadTodos", {
        threadId: thread._id,
        organizationId: thread.organizationId,
        seq,
        position,
        title: change.title,
        status: change.status,
        ...assignmentFields(change.assignment),
        updatedAt: now,
      })
    );
  }
  return { listed, seq };
};

/** replace: true: drops unlisted rows and numbers the rest 0..n in listed order. */
const replacePlan = async (
  ctx: MutationCtx,
  rows: Doc<"threadTodos">[],
  listed: Id<"threadTodos">[]
) => {
  const order = [...new Set(listed)];
  const keep = new Set(order);
  await Promise.all(
    rows
      .filter((row) => !keep.has(row._id))
      .map((row) => ctx.db.delete("threadTodos", row._id))
  );
  await Promise.all(
    order.map((id, index) =>
      ctx.db.patch("threadTodos", id, { position: index })
    )
  );
};

/**
 * update_todos: merge-upserts plan items (an id patches only the fields
 * given; no id adds an item at the end). replace: true makes the listed
 * items the whole plan. Returns the full plan after the write.
 */
export const write = internalMutation({
  args: {
    threadId: v.id("threads"),
    items: v.array(todoItemValidator),
    replace: v.optional(v.boolean()),
  },
  returns: v.object({ todos: v.array(writtenTodoValidator) }),
  handler: async (ctx, { threadId, items, replace }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      throw threadError("not_found", "Thread not found.");
    }
    const rows = await listTodoRows(ctx, threadId);
    const changes = await planChanges(
      ctx,
      thread,
      rows,
      items,
      replace === true
    );
    const { listed, seq } = await applyChanges(ctx, thread, rows, changes);
    if (replace) {
      await replacePlan(ctx, rows, listed);
    }
    const after = await listTodoRows(ctx, threadId);
    await syncPlanRow(ctx, thread, after, seq);
    await announcePlanChange(ctx, thread, rows, after, replace === true);
    return {
      todos: after.map((row) => ({
        id: todoId(row.seq),
        title: row.title,
        status: row.status,
        assignee: row.assigneeKey,
      })),
    };
  },
});

// ---- delegate -----------------------------------------------------------------------

/**
 * Ties plan items to a delegation: known ids go in progress, assigned to the
 * worker and its session. Unknown ids are reported back, never thrown;
 * `stillOpen` lists the worker's other in-progress items (a reused worker
 * whose earlier item was never closed).
 */
export const linkTodos = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  ids: string[],
  worker: { agentKey: string; sessionId: Id<"sessions"> }
): Promise<{ linked: string[]; stillOpen: string[]; unknown: string[] }> => {
  if (ids.length === 0) {
    return { linked: [], stillOpen: [], unknown: [] };
  }
  const rows = await listTodoRows(ctx, threadId);
  const agent = await ctx.db
    .query("threadAgents")
    .withIndex("by_threadId_and_key", (q) =>
      q.eq("threadId", threadId).eq("key", worker.agentKey)
    )
    .unique();
  const now = Date.now();
  const linked: Doc<"threadTodos">[] = [];
  const unknown: string[] = [];
  for (const id of ids) {
    const seq = parseTodoId(id);
    const row = rows.find((item) => item.seq === seq);
    if (row) {
      linked.push(row);
    } else {
      unknown.push(id.trim());
    }
  }
  const unique = [...new Map(linked.map((row) => [row._id, row])).values()];
  const linkedIds = new Set(unique.map((row) => row._id));
  const stillOpen = rows
    .filter(
      (row) =>
        !linkedIds.has(row._id) &&
        row.status === "in_progress" &&
        row.assigneeKey === worker.agentKey
    )
    .map((row) => todoId(row.seq));
  await Promise.all(
    unique.map((row) =>
      ctx.db.patch("threadTodos", row._id, {
        status: "in_progress",
        assigneeKey: worker.agentKey,
        roleId: agent?.roleId,
        sessionId: worker.sessionId,
        updatedAt: now,
      })
    )
  );
  // Delegating a settled item reopens the plan.
  const thread =
    unique.length > 0 ? await ctx.db.get("threads", threadId) : null;
  if (thread) {
    const after = await listTodoRows(ctx, threadId);
    await syncPlanRow(ctx, thread, after);
    await announcePlanChange(ctx, thread, rows, after);
  }
  return { linked: unique.map((row) => todoId(row.seq)), stillOpen, unknown };
};

/** Ids of plan items still pending or in progress. */
export const openTodoIds = async (
  ctx: MutationCtx,
  threadId: Id<"threads">
): Promise<string[]> =>
  (await listTodoRows(ctx, threadId))
    .filter((row) => OPEN_STATUSES.has(row.status))
    .map((row) => todoId(row.seq));

/** Cancels the thread's open (pending / in progress) plan items. */
const cancelOpenTodos = async (
  ctx: MutationCtx,
  threadId: Id<"threads">
): Promise<void> => {
  const now = Date.now();
  const rows = await listTodoRows(ctx, threadId);
  const thread = hasOpenItems(rows)
    ? await ctx.db.get("threads", threadId)
    : null;
  if (!thread) {
    return;
  }
  await Promise.all(
    rows
      .filter((row) => OPEN_STATUSES.has(row.status))
      .map((row) =>
        ctx.db.patch("threadTodos", row._id, {
          status: "cancelled",
          updatedAt: now,
        })
      )
  );
  const after = await listTodoRows(ctx, threadId);
  await syncPlanRow(ctx, thread, after);
  await announcePlanChange(ctx, thread, rows, after);
};

/**
 * Settles the plan when a thread closes: open items are cancelled (one
 * plan-finished event, no other activity rows). The orchestrator's set_status refuses `done` with open
 * items first (threadOps.setStatus), so for it this only runs on failed /
 * cancelled; a person closing the thread any way cancels them, since nobody
 * checked that the work happened.
 */
export const settleTodosOnClose = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  status: ThreadStatus
): Promise<void> => {
  if (CLOSING_STATUSES.has(status)) {
    await cancelOpenTodos(ctx, threadId);
  }
};
