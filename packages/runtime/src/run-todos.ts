/**
 * The agent's own to-do list, read from its harness's events (pure; tests
 * import it). Every harness keeps one its own way:
 *
 * - Claude Code `TodoWrite` (tool input `{ todos: [{ content, status,
 *   activeForm }] }`, statuses pending / in_progress / completed): every call
 *   carries the whole list.
 * - Claude Code task tools (`TaskCreate { subject, activeForm }`, its result
 *   `tool_use_result.task.id` / "Task #3 created successfully";
 *   `TaskUpdate { taskId, status, subject?, activeForm? }`, status
 *   `deleted` drops it): one change per call, so the list is kept here.
 * - Codex `todo_list` items (`item.started` / `item.updated` /
 *   `item.completed`, `items: [{ text, completed }]`): the whole list.
 * - Gemini CLI `write_todos` (`{ todos: [{ description, status }] }`, also
 *   `cancelled`), Antigravity and Cursor (`updateTodosToolCall`, statuses
 *   like `TODO_STATUS_IN_PROGRESS`, `merge: true` patches by id): any tool
 *   whose name says "todo" with a list in one of those shapes.
 *
 * Copilot runs `--silent` (plain text): it has none.
 */

export type RunTodoStatus = "pending" | "in_progress" | "done" | "cancelled";

export interface RunTodo {
  /** Present-tense line for the item while it is in progress ("Running tests"). */
  activeForm?: string;
  /** The harness's id ("3"), or the 1-based position for list-only formats. */
  id: string;
  status: RunTodoStatus;
  title: string;
}

/** Items kept per list (a longer one is cut, the rest are dropped). */
export const MAX_RUN_TODOS = 50;
export const MAX_RUN_TODO_TITLE = 200;
const MAX_RUN_TODO_ID = 64;

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const firstString = (
  entry: Json,
  keys: readonly string[]
): string | undefined => {
  for (const key of keys) {
    const value = entry[key];
    if (typeof value === "string" && value.trim()) {
      return value;
    }
  }
};

const WHITESPACE = /\s+/gu;
const STATUS_PREFIX = /^todo_status_/u;
const STATUS_SEPARATORS = /[\s-]+/gu;

const cleanText = (text: string, max: number): string =>
  text.replace(WHITESPACE, " ").trim().slice(0, max);

const STATUS_WORDS: Record<string, RunTodoStatus | null> = {
  pending: "pending",
  todo: "pending",
  not_started: "pending",
  open: "pending",
  in_progress: "in_progress",
  inprogress: "in_progress",
  active: "in_progress",
  running: "in_progress",
  completed: "done",
  complete: "done",
  done: "done",
  finished: "done",
  cancelled: "cancelled",
  canceled: "cancelled",
  skipped: "cancelled",
  // Removed from the list, not a status.
  deleted: null,
};

/**
 * A harness status as ours: `completed` / `done` -> done, Cursor's
 * `TODO_STATUS_IN_PROGRESS` -> in_progress. `null` = the item is deleted;
 * undefined = not a status we know.
 */
export const todoStatusOf = (
  value: unknown
): RunTodoStatus | null | undefined => {
  if (typeof value !== "string") {
    return;
  }
  const word = value
    .trim()
    .toLowerCase()
    .replace(STATUS_PREFIX, "")
    .replace(STATUS_SEPARATORS, "_");
  return STATUS_WORDS[word];
};

const TITLE_KEYS = [
  "content",
  "subject",
  "title",
  "description",
  "text",
  "step",
  "task",
] as const;
const ACTIVE_KEYS = ["activeForm", "active_form"] as const;
const LIST_KEYS = ["todos", "items", "plan", "tasks"] as const;

/** One list entry, or null when it has no title or was deleted. */
const todoFromEntry = (entry: unknown, index: number): RunTodo | null => {
  if (!isRecord(entry)) {
    return null;
  }
  const title = firstString(entry, TITLE_KEYS);
  if (!title) {
    return null;
  }
  let status = todoStatusOf(entry.status);
  if (status === undefined && typeof entry.completed === "boolean") {
    status = entry.completed ? "done" : "pending";
  }
  if (status === null) {
    return null;
  }
  const rawId = entry.id ?? entry.taskId;
  const id =
    typeof rawId === "string" || typeof rawId === "number"
      ? String(rawId).slice(0, MAX_RUN_TODO_ID)
      : String(index + 1);
  const activeForm = firstString(entry, ACTIVE_KEYS);
  return {
    id,
    title: cleanText(title, MAX_RUN_TODO_TITLE),
    status: status ?? "pending",
    ...(activeForm
      ? { activeForm: cleanText(activeForm, MAX_RUN_TODO_TITLE) }
      : {}),
  };
};

/**
 * The list a todo tool's input (or a Codex `todo_list` item) carries, in
 * any of the shapes above; undefined when it has none.
 */
export const todosFromInput = (input: unknown): RunTodo[] | undefined => {
  if (!isRecord(input)) {
    return;
  }
  const list = LIST_KEYS.map((key) => input[key]).find(Array.isArray);
  if (!list) {
    return;
  }
  const todos: RunTodo[] = [];
  for (const [index, entry] of list.entries()) {
    const todo = todoFromEntry(entry, index);
    if (todo) {
      todos.push(todo);
    }
    if (todos.length >= MAX_RUN_TODOS) {
      break;
    }
  }
  return todos;
};

/**
 * Lists without an in-progress state (Codex: `completed` only): the first
 * open item is the one being worked on.
 */
export const markFirstOpen = (todos: RunTodo[]): RunTodo[] => {
  if (todos.some((todo) => todo.status === "in_progress")) {
    return todos;
  }
  const first = todos.findIndex((todo) => todo.status === "pending");
  return todos.map((todo, index) =>
    index === first ? { ...todo, status: "in_progress" } : todo
  );
};

const NON_LETTERS = /[^a-z]/gu;

/** A tool that writes a whole to-do list (TodoWrite, write_todos, UpdateTodos, ...). */
export const isTodoListTool = (name: string): boolean => {
  const bare = name.toLowerCase().replace(NON_LETTERS, "");
  return bare.includes("todo");
};

export interface TodoPatch {
  activeForm?: string;
  status?: RunTodoStatus | null;
  title?: string;
}

export interface TodoTracker {
  /** Adds an item at the end (Claude TaskCreate), or renames a known one. */
  add: (todo: RunTodo) => void;
  /** Items patched by id (Cursor `merge: true`); unknown ids are added. */
  merge: (todos: RunTodo[]) => void;
  /** The whole list replaced (TodoWrite, write_todos, todo_list). */
  replace: (todos: RunTodo[]) => void;
  /** The list now, once any harness event set it (undefined before). */
  snapshot: () => RunTodo[] | undefined;
  /** One item changed (Claude TaskUpdate); status null removes it. */
  update: (id: string, patch: TodoPatch) => void;
  /** Bumps on every change that altered the list. */
  version: () => number;
}

const sameTodos = (a: readonly RunTodo[], b: readonly RunTodo[]): boolean =>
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

/**
 * Keeps the agent's list across events. `seed` is the list the last turn
 * ended with, so Claude's TaskUpdate of an item made in an earlier turn of
 * the same conversation still finds it.
 */
export const createTodoTracker = (seed?: readonly RunTodo[]): TodoTracker => {
  let list: RunTodo[] | undefined = seed ? [...seed] : undefined;
  let version = 0;
  const set = (next: RunTodo[]) => {
    const capped = next.slice(0, MAX_RUN_TODOS);
    if (list && sameTodos(list, capped)) {
      return;
    }
    list = capped;
    version += 1;
  };
  const patchOne = (todo: RunTodo, patch: TodoPatch): RunTodo => ({
    ...todo,
    ...(patch.title
      ? { title: cleanText(patch.title, MAX_RUN_TODO_TITLE) }
      : {}),
    ...(patch.status ? { status: patch.status } : {}),
    ...(patch.activeForm
      ? { activeForm: cleanText(patch.activeForm, MAX_RUN_TODO_TITLE) }
      : {}),
  });
  return {
    replace: (todos) => set(todos),
    merge: (todos) => {
      const next = [...(list ?? [])];
      for (const todo of todos) {
        const at = next.findIndex((item) => item.id === todo.id);
        if (at === -1) {
          next.push(todo);
        } else {
          next[at] = todo;
        }
      }
      set(next);
    },
    add: (todo) => {
      const current = list ?? [];
      const at = current.findIndex((item) => item.id === todo.id);
      set(
        at === -1
          ? [...current, todo]
          : current.map((item, index) => (index === at ? todo : item))
      );
    },
    update: (id, patch) => {
      const current = list ?? [];
      if (patch.status === null) {
        set(current.filter((item) => item.id !== id));
        return;
      }
      const at = current.findIndex((item) => item.id === id);
      if (at === -1) {
        // Made before this list was known: shown once it has a title.
        if (patch.title) {
          set([
            ...current,
            patchOne({ id, title: "", status: "pending" }, patch),
          ]);
        }
        return;
      }
      set(
        current.map((item, index) =>
          index === at ? patchOne(item, patch) : item
        )
      );
    },
    snapshot: () => (list ? [...list] : undefined),
    version: () => version,
  };
};

/** The id Claude's TaskCreate result names ("Task #3 created successfully"). */
const TASK_CREATED = /Task #(?<id>[\w-]+) created/u;

interface PendingTask {
  activeForm?: string;
  title: string;
}

/** TaskCreate's input, kept until its result names the id. */
const pendingTaskOf = (input: Json): PendingTask | undefined => {
  const title = firstString(input, ["subject", "description"]);
  if (!title) {
    return;
  }
  const activeForm = firstString(input, ACTIVE_KEYS);
  return {
    title: cleanText(title, MAX_RUN_TODO_TITLE),
    ...(activeForm
      ? { activeForm: cleanText(activeForm, MAX_RUN_TODO_TITLE) }
      : {}),
  };
};

/** TaskUpdate's input as an id and a patch (undefined without an id). */
const taskUpdateOf = (
  input: Json
): { id: string; patch: TodoPatch } | undefined => {
  const { taskId } = input;
  if (typeof taskId !== "string" && typeof taskId !== "number") {
    return;
  }
  const status = todoStatusOf(input.status);
  const title = firstString(input, ["subject"]);
  const activeForm = firstString(input, ACTIVE_KEYS);
  return {
    id: String(taskId),
    patch: {
      ...(status === undefined ? {} : { status }),
      ...(title ? { title } : {}),
      ...(activeForm ? { activeForm } : {}),
    },
  };
};

/** The id a TaskCreate result names (structured result first). */
const createdTaskId = (
  structured: unknown,
  text: string
): string | undefined => {
  const task =
    isRecord(structured) && isRecord(structured.task)
      ? structured.task
      : undefined;
  const rawId = task?.id ?? TASK_CREATED.exec(text)?.groups?.id;
  return typeof rawId === "string" || typeof rawId === "number"
    ? String(rawId)
    : undefined;
};

/**
 * Claude Code's to-do tools: TodoWrite (whole list) and the task tools
 * (TaskCreate / TaskUpdate, one change each). Feed it every tool_use and
 * tool_result of the stream.
 */
export const createClaudeTodoReader = (tracker: TodoTracker) => {
  /** TaskCreate calls waiting for their result (which names the id). */
  const creating = new Map<string, PendingTask>();
  return {
    toolUse: (block: Json): void => {
      const name = typeof block.name === "string" ? block.name : "";
      const input = isRecord(block.input) ? block.input : {};
      if (name === "TaskCreate") {
        const pending = pendingTaskOf(input);
        if (pending && typeof block.id === "string") {
          creating.set(block.id, pending);
        }
        return;
      }
      if (name === "TaskUpdate") {
        const update = taskUpdateOf(input);
        if (update) {
          tracker.update(update.id, update.patch);
        }
        return;
      }
      const todos = isTodoListTool(name) ? todosFromInput(input) : undefined;
      if (todos) {
        tracker.replace(todos);
      }
    },
    /** A tool_result block and the user line's `tool_use_result`, if any. */
    toolResult: (block: Json, structured: unknown, text: string): void => {
      const useId =
        typeof block.tool_use_id === "string" ? block.tool_use_id : "";
      const pending = creating.get(useId);
      creating.delete(useId);
      const id =
        pending && block.is_error !== true
          ? createdTaskId(structured, text)
          : undefined;
      if (!(pending && id)) {
        return;
      }
      tracker.add({ id, status: "pending", ...pending });
    },
  };
};

/** "2/5": items done out of those not cancelled. */
export const todoCounts = (
  todos: readonly RunTodo[]
): { done: number; total: number } => {
  const counted = todos.filter((todo) => todo.status !== "cancelled");
  return {
    done: counted.filter((todo) => todo.status === "done").length,
    total: counted.length,
  };
};
