import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import type {
  AgentHandoffStatus,
  AgentHandoffVerdict,
} from "./agentHandoffModel";
import {
  AGENT_HANDOFF_LIST_MAX,
  AGENT_HANDOFF_RESULT_MAX,
  AGENT_HANDOFF_STATUS_LABEL,
  resultWakeText,
  statusOfVerdict,
} from "./agentHandoffModel";
import { isSpecialistAgent, wakeOrchestrator } from "./orchestratorWake";
import { findAgent, postEvent } from "./threadCore";
import type { ThreadStatus } from "./threadModel";
import { CLOSED_THREAD_STATUSES, clipLine, threadKey } from "./threadModel";

// The way back of a hand-off between agents (agentHandoffModel.ts): the
// target's `report`, or its task closing first, settles the hand-off; the
// source task gets one line saying so, and the source agent, when it waits
// for the result, is woken with it. Kept apart from agentHandoffs.ts so
// threadOps.ts can call it without an import cycle.

const EVENT_SUMMARY_MAX = 160;

type Handoff = Doc<"agentHandoffs">;

/** Hand-offs to `thread` still working. */
const openTo = async (
  ctx: MutationCtx,
  thread: Doc<"threads">
): Promise<Handoff[]> =>
  (
    await ctx.db
      .query("agentHandoffs")
      .withIndex("by_toThreadId", (q) => q.eq("toThreadId", thread._id))
      .take(AGENT_HANDOFF_LIST_MAX)
  ).filter((row) => row.status === "working");

/** Records the result and sends it back to the source. */
const settle = async (
  ctx: MutationCtx,
  row: Handoff,
  target: Doc<"threads">,
  outcome: {
    status: AgentHandoffStatus;
    summary: string;
    verdict?: AgentHandoffVerdict;
  }
): Promise<void> => {
  const summary = clipLine(outcome.summary, AGENT_HANDOFF_RESULT_MAX);
  await ctx.db.patch("agentHandoffs", row._id, {
    status: outcome.status,
    result: {
      summary,
      ...(outcome.verdict ? { verdict: outcome.verdict } : {}),
    },
    finishedAt: Date.now(),
  });
  const source = await ctx.db.get("threads", row.fromThreadId);
  if (!source) {
    return;
  }
  const team = await ctx.db.get("orchestrators", row.toOrchestratorId);
  const toName = team?.name ?? "The team";
  const toThreadKey = threadKey(target.number);
  await postEvent(ctx, source, {
    actorId: row.fromAgentKey,
    kind: "routed",
    text: `heard back from ${toName} (${toThreadKey}) on "${row.task}": ${AGENT_HANDOFF_STATUS_LABEL[outcome.status]}. ${clipLine(summary, EVENT_SUMMARY_MAX)}`,
  });
  if (!row.wait || CLOSED_THREAD_STATUSES.has(source.status)) {
    // Not waiting (it reads the result in its context next turn), or the
    // source task is closed: nobody to wake.
    return;
  }
  const from = await findAgent(ctx, source._id, row.fromAgentKey);
  await wakeOrchestrator(ctx, source._id, {
    ...(isSpecialistAgent(from, source) && from.status !== "paused"
      ? { agentKey: from.key }
      : {}),
    kind: "handoff-result",
    text: resultWakeText({
      status: outcome.status,
      summary,
      task: row.task,
      toName,
      toThreadKey,
    }),
    payload: {
      handoffId: row._id,
      status: outcome.status,
      threadId: target._id,
    },
  });
};

/** The target agent reported: its report is the hand-off's result. */
export const settleFromReport = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  agentKey: string,
  verdict: AgentHandoffVerdict,
  summary: string
): Promise<void> => {
  for (const row of await openTo(ctx, thread)) {
    if (row.toAgentKey === agentKey) {
      // biome-ignore lint/performance/noAwaitInLoops: one per target agent, in order.
      await settle(ctx, row, thread, {
        status: statusOfVerdict(verdict),
        summary,
        verdict,
      });
    }
  }
};

const CLOSED_WITHOUT_REPORT: Partial<
  Record<ThreadStatus, { status: AgentHandoffStatus; summary: string }>
> = {
  done: {
    status: "done",
    summary:
      "Its task was marked done before it reported; open it for what was done.",
  },
  failed: {
    status: "failed",
    summary: "Its task failed before it reported.",
  },
  cancelled: {
    status: "cancelled",
    summary: "Its task was cancelled before it reported.",
  },
};

/** The target task closed before its agent reported: tell the source how. */
export const settleFromThreadClosed = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  status: ThreadStatus
): Promise<void> => {
  const outcome = CLOSED_WITHOUT_REPORT[status];
  if (!outcome) {
    return;
  }
  for (const row of await openTo(ctx, thread)) {
    // biome-ignore lint/performance/noAwaitInLoops: few per task, in order.
    await settle(ctx, row, thread, outcome);
  }
};
