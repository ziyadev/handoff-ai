import type { Infer } from "convex/values";
import { v } from "convex/values";

// An agent's own to-do list, as its harness keeps it (Claude Code's
// TodoWrite / task tools, Codex plan items, Gemini's write_todos; the
// runtime reads them, packages/runtime/src/run-todos.ts). One row per
// session, written by its run callbacks (sessionTodoWrites.ts), never on the
// thread doc. Pure module so schema.ts and runProtocol.ts can import it.

export const MAX_SESSION_TODOS = 50;
export const SESSION_TODO_TITLE_MAX = 200;
const SESSION_TODO_ID_MAX = 64;

export const sessionTodoStatusValidator = v.union(
  v.literal("pending"),
  v.literal("in_progress"),
  v.literal("done"),
  v.literal("cancelled")
);
export type SessionTodoStatus = Infer<typeof sessionTodoStatusValidator>;

const STATUSES: readonly SessionTodoStatus[] = [
  "pending",
  "in_progress",
  "done",
  "cancelled",
];

export const sessionTodoValidator = v.object({
  id: v.string(),
  title: v.string(),
  status: sessionTodoStatusValidator,
  /** Present-tense line while it is in progress ("Running tests"). */
  activeForm: v.optional(v.string()),
});
export type SessionTodo = Infer<typeof sessionTodoValidator>;

export const sessionTodoFields = {
  sessionId: v.id("sessions"),
  threadId: v.id("threads"),
  organizationId: v.string(),
  /** threadAgents.key of the session's agent. */
  agentKey: v.string(),
  items: v.array(sessionTodoValidator),
  /** The run callback `seq` that wrote it: older ones are stale. */
  seq: v.optional(v.number()),
  /** The turn it was written in. */
  turn: v.optional(v.number()),
  updatedAt: v.number(),
};

/** What `sessionTodos.listForThread` returns per session. */
export const sessionTodoListValidator = v.object({
  sessionId: v.id("sessions"),
  agentKey: v.string(),
  items: v.array(sessionTodoValidator),
  turn: v.optional(v.number()),
  updatedAt: v.number(),
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown, max: number): string | undefined => {
  if (typeof value !== "string") {
    return;
  }
  const clean = value.trim().slice(0, max);
  return clean.length > 0 ? clean : undefined;
};

const parseTodo = (value: unknown): SessionTodo | null => {
  if (!isRecord(value)) {
    return null;
  }
  const id = text(value.id, SESSION_TODO_ID_MAX);
  const title = text(value.title, SESSION_TODO_TITLE_MAX);
  const status = STATUSES.find((name) => name === value.status);
  if (!(id && title && status)) {
    return null;
  }
  const activeForm = text(value.activeForm, SESSION_TODO_TITLE_MAX);
  return { id, title, status, ...(activeForm ? { activeForm } : {}) };
};

/** A run callback's `todos` (undefined when absent or not a list). */
export const parseSessionTodos = (
  value: unknown
): SessionTodo[] | undefined => {
  if (!Array.isArray(value)) {
    return;
  }
  return value
    .slice(0, MAX_SESSION_TODOS)
    .map(parseTodo)
    .filter((todo): todo is SessionTodo => todo !== null);
};

export const sameSessionTodos = (
  a: readonly SessionTodo[],
  b: readonly SessionTodo[]
): boolean =>
  a.length === b.length &&
  a.every((todo, index) => {
    const other = b[index];
    return (
      other !== undefined &&
      other.id === todo.id &&
      other.title === todo.title &&
      other.status === todo.status &&
      other.activeForm === todo.activeForm
    );
  });
