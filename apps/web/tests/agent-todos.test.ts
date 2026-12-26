import { describe, expect, test } from "bun:test";
import {
  checklistCounts,
  currentLine,
  pinnedChecklists,
  planChecklistSessions,
} from "../src/lib/agent-todos.ts";
import type {
  AgentParticipant,
  AgentTodoList,
  ThreadTodo,
} from "../src/lib/thread-types.ts";

// An agent's own to-do list on the thread page: its counts, the line it is
// on, under the plan step it works on, else pinned while the agent works.

const list = (
  sessionId: string,
  statuses: ("pending" | "in_progress" | "done" | "cancelled")[]
): AgentTodoList => ({
  sessionId,
  agentKey: "fixer",
  updatedAt: 1,
  items: statuses.map((status, index) => ({
    id: String(index + 1),
    title: `Step ${index + 1}`,
    status,
    ...(status === "in_progress" ? { activeForm: `Doing ${index + 1}` } : {}),
  })),
});

const worker = (
  sessionId: string,
  status: AgentParticipant["status"]
): AgentParticipant => ({
  kind: "worker",
  id: `w-${sessionId}`,
  handle: "fixer",
  name: "Fixer",
  role: "Fixer",
  model: "m",
  cost: 0,
  lastActive: "now",
  orchestratorId: "o",
  sessionId,
  status,
});

const step = (sessionId: string, status: ThreadTodo["status"]): ThreadTodo => ({
  id: "t1",
  title: "Ship it",
  status,
  sessionId,
  updatedAt: 1,
});

describe("counts and the current line", () => {
  test("cancelled items don't count; the present-tense line wins", () => {
    const { items } = list("s1", [
      "done",
      "in_progress",
      "cancelled",
      "pending",
    ]);
    expect(checklistCounts(items)).toEqual({ done: 1, total: 3 });
    expect(currentLine(items)).toBe("Doing 2");
    expect(currentLine(list("s1", ["done"]).items)).toBeUndefined();
  });
});

describe("where a list shows", () => {
  const lists = [list("s1", ["done", "in_progress"]), list("s2", ["pending"])];
  const people = [worker("s1", "working"), worker("s2", "working")];

  test("under the in-progress step it belongs to, not pinned again", () => {
    const shown = planChecklistSessions([step("s1", "in_progress")], lists);
    expect([...shown]).toEqual(["s1"]);
    expect(
      pinnedChecklists(lists, people, shown).map((item) => item.list.sessionId)
    ).toEqual(["s2"]);
  });

  test("a finished step doesn't show it; pinned only while the agent is on its run", () => {
    expect([...planChecklistSessions([step("s1", "done")], lists)]).toEqual([]);
    expect(
      pinnedChecklists(
        lists,
        [worker("s1", "done"), worker("s2", "working")],
        new Set()
      ).map((item) => item.list.sessionId)
    ).toEqual(["s2"]);
    // A worker's older session: its list isn't the current one.
    expect(
      pinnedChecklists(lists, [worker("s9", "working")], new Set())
    ).toEqual([]);
  });
});
