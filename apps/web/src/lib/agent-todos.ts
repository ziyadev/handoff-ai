import type {
  AgentParticipant,
  AgentTodo,
  AgentTodoList,
  Participant,
  ThreadTodo,
} from "#/lib/thread-types.ts";

// An agent's own to-do list (its harness's TodoWrite & co., stored per run:
// api.sessionTodos.listForThread): counts, the line it is on, and where the
// thread page shows it (components/thread/agent-checklist.tsx).

/** Items done out of those not cancelled. */
export const checklistCounts = (
  items: readonly AgentTodo[]
): { done: number; total: number } => {
  const counted = items.filter((item) => item.status !== "cancelled");
  return {
    done: counted.filter((item) => item.status === "done").length,
    total: counted.length,
  };
};

/** The item being worked on (its present-tense line when it has one). */
export const currentLine = (
  items: readonly AgentTodo[]
): string | undefined => {
  const current = items.find((item) => item.status === "in_progress");
  return current ? (current.activeForm ?? current.title) : undefined;
};

/** The worker whose current session wrote `list` (an older session's list has none). */
export const workerForList = (
  participants: readonly Participant[],
  list: AgentTodoList
): AgentParticipant | undefined => {
  for (const participant of participants) {
    if (
      participant.kind === "worker" &&
      participant.sessionId === list.sessionId
    ) {
      return participant;
    }
  }
};

const SHOWN_WHILE = new Set<AgentParticipant["status"]>([
  "working",
  "needs-you",
  "paused",
]);

/**
 * The lists to show above the composer: those of agents still on their
 * run, except the ones the plan already shows under its step.
 */
export const pinnedChecklists = (
  lists: readonly AgentTodoList[],
  participants: readonly Participant[],
  shownInPlan: ReadonlySet<string>
): { list: AgentTodoList; worker: AgentParticipant }[] =>
  lists.flatMap((list) => {
    const worker = workerForList(participants, list);
    const show =
      worker !== undefined &&
      SHOWN_WHILE.has(worker.status) &&
      !shownInPlan.has(list.sessionId) &&
      checklistCounts(list.items).total > 0;
    return show ? [{ list, worker }] : [];
  });

/** The agent's own list for a plan step it works on now (shown under the step). */
export const checklistFor = (
  todo: ThreadTodo,
  lists: ReadonlyMap<string, AgentTodoList>
): AgentTodoList | undefined => {
  const list =
    todo.status === "in_progress" && todo.sessionId
      ? lists.get(todo.sessionId)
      : undefined;
  return list && checklistCounts(list.items).total > 0 ? list : undefined;
};

/** Sessions whose list a step of this plan shows (not pinned again). */
export const planChecklistSessions = (
  todos: readonly ThreadTodo[],
  lists: readonly AgentTodoList[]
): Set<string> => {
  const bySession = new Map(lists.map((list) => [list.sessionId, list]));
  return new Set(
    todos.flatMap((todo) => {
      const list = checklistFor(todo, bySession);
      return list ? [list.sessionId] : [];
    })
  );
};
