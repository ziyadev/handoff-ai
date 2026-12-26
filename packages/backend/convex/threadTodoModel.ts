import type { Infer } from "convex/values";
import { v } from "convex/values";

// The thread plan: a per-thread to-do list the lead orchestrator keeps with
// its `update_todos` tool and people see above the composer. Pure module so
// schema.ts can import it; threadTodos.ts holds the functions.

export const MAX_THREAD_TODOS = 25;
export const TODO_TITLE_MAX = 120;
export const TODO_STATUSES = [
  "pending",
  "in_progress",
  "done",
  "cancelled",
] as const;

export const todoStatusValidator = v.union(
  v.literal("pending"),
  v.literal("in_progress"),
  v.literal("done"),
  v.literal("cancelled")
);
export type TodoStatus = Infer<typeof todoStatusValidator>;

export const threadTodoFields = {
  threadId: v.id("threads"),
  organizationId: v.string(),
  /** Per-thread sequence; the model-facing id is `t${seq}`. */
  seq: v.number(),
  /** Display order, ascending. */
  position: v.number(),
  title: v.string(),
  status: todoStatusValidator,
  /** threadAgents.key of whoever is on it. */
  assigneeKey: v.optional(v.string()),
  roleId: v.optional(v.id("agentRoles")),
  sessionId: v.optional(v.id("sessions")),
  updatedAt: v.number(),
};

/**
 * A thread's plan bookkeeping (threadTodos.ts), one row per thread with a
 * plan: the last item id issued and the board card's counts. Kept off the
 * thread doc so a plan edit never conflicts with the thread's other writes.
 */
export const threadPlanFields = {
  threadId: v.id("threads"),
  organizationId: v.string(),
  /** Highest item seq issued (ids are never reused, even after a re-plan). */
  todoSeq: v.number(),
  /** Done items. */
  planDone: v.number(),
  /** Items not cancelled. */
  planTotal: v.number(),
  updatedAt: v.number(),
};

/** What `threadTodos.list` returns per item (ordered by position). */
export const threadTodoValidator = v.object({
  id: v.string(),
  title: v.string(),
  status: todoStatusValidator,
  assigneeKey: v.optional(v.string()),
  roleId: v.optional(v.id("agentRoles")),
  sessionId: v.optional(v.id("sessions")),
  updatedAt: v.number(),
});
export type ThreadTodo = Infer<typeof threadTodoValidator>;

const TODO_ID = /^t(?<seq>[1-9]\d{0,8})$/u;

export const todoId = (seq: number): string => `t${seq}`;

/** "t3" -> 3 (null for anything else). */
export const parseTodoId = (id: string): number | null => {
  const seq = TODO_ID.exec(id.trim().toLowerCase())?.groups?.seq;
  return seq ? Number(seq) : null;
};
