import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { TurnWork, WorkStep, WorkStepSummary } from "./threadModel";

// Finished orchestrator turns' steps (`turnWork` rows): what the chat folds
// into "Worked for 1m 12s · 6 steps" above the reply, open on a click.
// Written once per turn that did real work (a tool ran), when its live row
// is cleared (threadOps.setLive), so it never races the live writes.

/** Finished turns kept per thread (the newest). */
export const TURN_WORK_KEEP = 200;
/** Rows a thread's query returns (the newest). */
export const TURN_WORK_READ = 100;

/** A step without its reasoning text, flagged when it had some. */
export const summaryStep = ({
  reasoning,
  ...step
}: WorkStep): WorkStepSummary =>
  reasoning ? { ...step, reasoned: true } : step;

/** Whether a turn did something worth a summary: a tool ran, not only words. */
export const workedOn = (work: TurnWork): boolean =>
  work.steps.some((step) => step.phase === "tool");

/** Saves a finished turn's steps and drops the thread's oldest past the cap. */
export const saveTurnWork = async (
  ctx: MutationCtx,
  args: {
    agentKey: string;
    endedAt: number;
    threadId: Id<"threads">;
    work: TurnWork;
  }
): Promise<void> => {
  if (!workedOn(args.work)) {
    return;
  }
  await ctx.db.insert("turnWork", {
    threadId: args.threadId,
    agentKey: args.agentKey,
    startedAt: args.work.startedAt,
    endedAt: Math.max(args.endedAt, args.work.startedAt),
    steps: args.work.steps,
    total: args.work.total,
  });
  const rows = await ctx.db
    .query("turnWork")
    .withIndex("by_threadId_and_endedAt", (q) =>
      q.eq("threadId", args.threadId)
    )
    .order("desc")
    .take(TURN_WORK_KEEP + 5);
  await Promise.all(
    rows.slice(TURN_WORK_KEEP).map((row) => ctx.db.delete("turnWork", row._id))
  );
};

/** A thread's finished turns, oldest first (the newest TURN_WORK_READ). */
export const threadTurnWork = async (
  ctx: QueryCtx,
  threadId: Id<"threads">
) => {
  const rows = await ctx.db
    .query("turnWork")
    .withIndex("by_threadId_and_endedAt", (q) => q.eq("threadId", threadId))
    .order("desc")
    .take(TURN_WORK_READ);
  return rows.reverse();
};
