import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  cleanTodos,
  createItemBatcher,
  MAX_TODOS_BYTES,
} from "../src/run-spec.ts";
import { createTurnParser } from "../src/run-stream.ts";
import type { RunTodo } from "../src/run-todos.ts";
import {
  createTodoTracker,
  todoCounts,
  todoStatusOf,
  todosFromInput,
} from "../src/run-todos.ts";

const fixture = (name: string): string[] =>
  readFileSync(join(import.meta.dir, "fixtures", name), "utf8")
    .split("\n")
    .filter(Boolean);

const sleep = (ms: number) =>
  new Promise<void>((done) => {
    setTimeout(done, ms);
  });

const line = (value: unknown): string => `${JSON.stringify(value)}\n`;

/** Feeds `lines` one at a time; the counts after each line that changed the list. */
const progressOf = (
  parser: ReturnType<typeof createTurnParser>,
  lines: string[]
): string[] => {
  const seen: string[] = [];
  let version = 0;
  for (const text of lines) {
    parser.feed(text.endsWith("\n") ? text : `${text}\n`);
    const todos = parser.todos();
    if (todos && todos.version !== version) {
      ({ version } = todos);
      const { done, total } = todoCounts(todos.items);
      const current = todos.items.find((todo) => todo.status === "in_progress");
      seen.push(`${done}/${total}${current ? ` ${current.title}` : ""}`);
    }
  }
  return seen;
};

describe("Claude Code (real 2.1.358 stream-json)", () => {
  test("TodoWrite: every call carries the whole list", () => {
    const parser = createTurnParser("claude-code", "t1-");
    expect(
      progressOf(parser, fixture("claude-todowrite-2.1.358.jsonl"))
    ).toEqual(["0/3 Read the code", "1/3 Write the fix"]);
    expect(parser.todos()?.items).toEqual([
      {
        id: "1",
        title: "Read the code",
        status: "done",
        activeForm: "Reading the code",
      },
      {
        id: "2",
        title: "Write the fix",
        status: "in_progress",
        activeForm: "Writing the fix",
      },
      {
        id: "3",
        title: "Run tests",
        status: "pending",
        activeForm: "Running tests",
      },
    ]);
  });

  test("TaskCreate / TaskUpdate: kept one change at a time, deleted drops", () => {
    const parser = createTurnParser("claude-code", "t1-");
    expect(progressOf(parser, fixture("claude-tasks-2.1.358.jsonl"))).toEqual([
      "0/1",
      "0/2",
      "0/3",
      "0/3 Read the code",
      // u2 (#1 completed) and u3 (#2 in progress) came in one message.
      "1/3",
      "1/3 Write the fix",
      "1/2 Write the fix",
    ]);
    expect(parser.todos()?.items.map((todo) => [todo.id, todo.status])).toEqual(
      [
        ["1", "done"],
        ["2", "in_progress"],
      ]
    );
  });

  test("a later turn's TaskUpdate finds the item an earlier turn made", () => {
    const seed: RunTodo[] = [
      { id: "1", title: "Read the code", status: "done" },
      { id: "2", title: "Write the fix", status: "in_progress" },
    ];
    const parser = createTurnParser("claude-code", "t2-", seed);
    parser.feed(
      line({
        type: "assistant",
        message: {
          content: [
            {
              type: "tool_use",
              id: "toolu_x",
              name: "TaskUpdate",
              input: { taskId: "2", status: "completed" },
            },
          ],
        },
      })
    );
    expect(todoCounts(parser.todos()?.items ?? [])).toEqual({
      done: 2,
      total: 2,
    });
  });

  test("a failed TaskCreate adds nothing; the text names the id otherwise", () => {
    const parser = createTurnParser("claude-code", "t1-");
    const create = (id: string) =>
      line({
        type: "assistant",
        message: {
          content: [
            {
              type: "tool_use",
              id,
              name: "TaskCreate",
              input: { subject: `Task ${id}`, description: "d" },
            },
          ],
        },
      });
    parser.feed(create("toolu_a"));
    parser.feed(
      line({
        type: "user",
        message: {
          content: [
            {
              type: "tool_result",
              tool_use_id: "toolu_a",
              is_error: true,
              content: "<tool_use_error>nope</tool_use_error>",
            },
          ],
        },
      })
    );
    expect(parser.todos()).toBeUndefined();
    parser.feed(create("toolu_b"));
    parser.feed(
      line({
        type: "user",
        message: {
          content: [
            {
              type: "tool_result",
              tool_use_id: "toolu_b",
              content: "Task #7 created successfully: Task toolu_b",
            },
          ],
        },
      })
    );
    expect(parser.todos()?.items).toEqual([
      { id: "7", title: "Task toolu_b", status: "pending" },
    ]);
  });
});

describe("other harnesses", () => {
  test("Codex todo_list items (started / updated / completed)", () => {
    const item = (type: string, done: boolean[]) =>
      line({
        type,
        item: {
          id: "item_4",
          type: "todo_list",
          items: [
            { text: "Inspect the parser", completed: done[0] },
            { text: "Patch the bug", completed: done[1] },
            { text: "Run bun test", completed: done[2] },
          ],
        },
      });
    const parser = createTurnParser("codex", "t1-");
    expect(
      progressOf(parser, [
        line({ type: "thread.started", thread_id: "th" }),
        item("item.started", [false, false, false]),
        item("item.updated", [true, false, false]),
        item("item.updated", [true, true, false]),
        item("item.completed", [true, true, true]),
      ])
    ).toEqual([
      "0/3 Inspect the parser",
      "1/3 Patch the bug",
      "2/3 Run bun test",
      "3/3",
    ]);
  });

  test("Gemini CLI write_todos (also cancelled)", () => {
    const parser = createTurnParser("gemini-cli", "t1-");
    const write = (statuses: string[]) =>
      line({
        type: "tool_use",
        tool_name: "write_todos",
        tool_id: "w1",
        parameters: {
          todos: [
            { description: "Find the bug", status: statuses[0] },
            { description: "Fix it", status: statuses[1] },
            { description: "Ship", status: statuses[2] },
          ],
        },
      });
    expect(
      progressOf(parser, [
        line({ type: "init", session_id: "g1" }),
        write(["in_progress", "pending", "pending"]),
        write(["completed", "in_progress", "cancelled"]),
      ])
    ).toEqual(["0/3 Find the bug", "1/2 Fix it"]);
  });

  test("Antigravity: a todo tool step's parameters", () => {
    const parser = createTurnParser("antigravity", "t1-");
    expect(
      progressOf(parser, [
        line({
          event: "step_update",
          step_update: {
            step_index: 3,
            step_type: "tool",
            state: "ACTIVE",
            tool_name: "update_todos",
            tool_info: {
              name: "update_todos",
              parameters: {
                todos: [
                  { content: "Plan", status: "completed" },
                  { content: "Build", status: "in_progress" },
                ],
              },
            },
          },
        }),
      ])
    ).toEqual(["1/2 Build"]);
  });

  test("Cursor updateTodosToolCall, merge by id", () => {
    const parser = createTurnParser("cursor", "t1-");
    const call = (merge: boolean, todos: unknown[]) =>
      line({
        type: "tool_call",
        subtype: "started",
        tool_call: { updateTodosToolCall: { args: { merge, todos } } },
      });
    expect(
      progressOf(parser, [
        call(false, [
          { id: "a", content: "One", status: "TODO_STATUS_IN_PROGRESS" },
          { id: "b", content: "Two", status: "TODO_STATUS_PENDING" },
        ]),
        call(true, [
          { id: "a", content: "One", status: "TODO_STATUS_COMPLETED" },
        ]),
      ])
    ).toEqual(["0/2 One", "1/2"]);
  });

  test("Copilot (plain text) has no list", () => {
    const parser = createTurnParser("github-copilot", "t1-");
    parser.feed("- [x] done\n- [ ] not\n");
    expect(parser.todos()).toBeUndefined();
  });
});

describe("normalizing", () => {
  test("statuses", () => {
    expect(todoStatusOf("completed")).toBe("done");
    expect(todoStatusOf("TODO_STATUS_IN_PROGRESS")).toBe("in_progress");
    expect(todoStatusOf("in-progress")).toBe("in_progress");
    expect(todoStatusOf("canceled")).toBe("cancelled");
    expect(todoStatusOf("deleted")).toBeNull();
    expect(todoStatusOf("weird")).toBeUndefined();
  });

  test("entries without a title are skipped; ids default to positions", () => {
    expect(
      todosFromInput({
        todos: [
          { content: "  Spaced   out  ", status: "pending" },
          { status: "pending" },
          "nope",
          { step: "Third", status: "done" },
        ],
      })
    ).toEqual([
      { id: "1", title: "Spaced out", status: "pending" },
      { id: "4", title: "Third", status: "done" },
    ]);
  });

  test("the same list again is no change", () => {
    const tracker = createTodoTracker();
    const list: RunTodo[] = [{ id: "1", title: "A", status: "pending" }];
    tracker.replace(list);
    tracker.replace([...list]);
    expect(tracker.version()).toBe(1);
  });

  test("cleanTodos redacts and fits the byte budget", () => {
    const secret = "sk-live-123456";
    const many: RunTodo[] = Array.from({ length: 50 }, (_, index) => ({
      id: String(index),
      title: `${secret} ${"x".repeat(400)}`,
      status: "pending",
      activeForm: "y".repeat(300),
    }));
    const clean = cleanTodos(many, [secret]);
    expect(JSON.stringify(clean)).not.toContain(secret);
    expect(
      new TextEncoder().encode(JSON.stringify(clean)).byteLength
    ).toBeLessThanOrEqual(MAX_TODOS_BYTES);
    expect(clean.length).toBeGreaterThan(10);
  });
});

describe("batcher nudge", () => {
  test("a nudge sends at once, with the buffered items, not on a timer", async () => {
    const sent: { at: number; items: number }[] = [];
    const batcher = createItemBatcher({
      intervalMs: 10_000,
      send: (items) => {
        sent.push({ at: performance.now(), items: items.length });
        return Promise.resolve();
      },
    });
    batcher.add([{ type: "thought", id: "1", text: "hm" }]);
    const nudgedAt = performance.now();
    batcher.nudge();
    // Handed to `send` within the same tick's microtasks: no timer between
    // the agent's to-do change and its callback (todo-progress.ts).
    await Promise.resolve();
    await Promise.resolve();
    expect(sent.map((send) => send.items)).toEqual([1]);
    expect((sent[0]?.at ?? Number.POSITIVE_INFINITY) - nudgedAt).toBeLessThan(
      5
    );
    batcher.nudge();
    await sleep(0);
    expect(sent.map((send) => send.items)).toEqual([1, 0]);
    await batcher.flush();
    expect(sent).toHaveLength(2);
  });

  test("nudges while a send is in flight share one send right after it", async () => {
    const sent: number[] = [];
    let release = (): void => undefined;
    const batcher = createItemBatcher({
      intervalMs: 10_000,
      send: (items) => {
        sent.push(items.length);
        if (sent.length > 1) {
          return Promise.resolve();
        }
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      },
    });
    batcher.nudge();
    await sleep(0);
    expect(sent).toEqual([0]);
    batcher.nudge();
    batcher.add([{ type: "thought", id: "1", text: "hm" }]);
    batcher.nudge();
    await sleep(20);
    expect(sent).toEqual([0]);
    release();
    await sleep(0);
    expect(sent).toEqual([0, 1]);
    await batcher.flush();
    expect(sent).toEqual([0, 1]);
  });
});
