import type { Doc } from "./_generated/dataModel";
import { CLOSED_THREAD_STATUSES, isTerminalSession } from "./threadModel";

// Whether a thread agent's `working` status is real activity, for the
// "working now" reads (teamActivity.workingNow, the board's `live`, the
// orchestrator Now list). Statuses are settled on every end path, but a row
// left `working` (an old turn, legacy data) must never show a closed or idle
// thread as busy, so the reads cross-check it against the thread's state.
// Pure: no ctx.

/** done / failed / cancelled: nothing on it counts as working. */
export const isClosedThread = (thread: Pick<Doc<"threads">, "status">) =>
  CLOSED_THREAD_STATUSES.has(thread.status);

/** The orchestrator agent's turn is running (or queued to start). */
export const orchestratorTurnRunning = (
  agent: Doc<"threadAgents">,
  thread: Doc<"threads">
): boolean => {
  const isLead =
    agent.kind === "orchestrator" &&
    agent.orchestratorId === thread.leadOrchestratorId;
  const state = isLead ? thread.orchestrator : agent.turn;
  return state?.running === true;
};

/** A worker's session is open and not saved away (suspended). */
export const sessionIsActive = (session: Doc<"sessions"> | null): boolean =>
  session !== null &&
  !isTerminalSession(session.state) &&
  session.state !== "suspended";

/**
 * Whether a `working` orchestrator agent is really busy: its turn runs, or
 * it waits on a worker that is (`busyWorkers`: whether the thread has one).
 */
export const orchestratorIsBusy = (
  agent: Doc<"threadAgents">,
  thread: Doc<"threads">,
  busyWorkers: boolean
): boolean =>
  agent.status === "working" &&
  !isClosedThread(thread) &&
  (orchestratorTurnRunning(agent, thread) || busyWorkers);

/**
 * A card's live flag from its agent rows alone (no session reads): an open
 * thread with a working worker, or a working orchestrator mid-turn or
 * waiting on one.
 */
export const threadIsLive = (
  thread: Doc<"threads">,
  agents: readonly Doc<"threadAgents">[]
): boolean => {
  if (isClosedThread(thread)) {
    return false;
  }
  const busyWorkers = agents.some(
    (agent) => agent.kind === "worker" && agent.status === "working"
  );
  return (
    busyWorkers ||
    agents.some(
      (agent) =>
        agent.kind === "orchestrator" &&
        orchestratorIsBusy(agent, thread, false)
    )
  );
};

/** How an ended session went, for a role's Recent work and stats. */
export type SessionEndOutcome = "completed" | "failed" | "stopped";

/**
 * An ended session's outcome. A stop after the session delivered a turn's
 * result (`reportedAt`: its update card was posted) still completed the work
 * (the orchestrator usually stops a worker once it has reported); only a
 * stop before any result counts as stopped.
 */
export const sessionEndOutcome = (
  session: Pick<Doc<"sessions">, "endReason" | "reportedAt" | "state">
): SessionEndOutcome => {
  if (session.endReason === "stopped") {
    return session.reportedAt === undefined ? "stopped" : "completed";
  }
  return (
    session.endReason ?? (session.state === "failed" ? "failed" : "completed")
  );
};
