import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { hasOpenRequest, notifyStalled } from "./inboxNotify";
import {
  isStaleState,
  kickPendingTurn,
  pendingEventsQuery,
  wakeOrchestrator,
} from "./orchestratorWake";
import { postEvent } from "./threadCore";
import type { OrchestratorState } from "./threadModel";
import { isChatThread, isParkedThread } from "./threadModel";

// Thread stall detector (cron, every 15 minutes). An open thread (To do, In
// progress, In review) idle for IDLE_MS with nothing running, nothing pending
// and nothing it waits on is "stalled": the lead is woken once or twice with
// a `stall-check` event (`threads.stall`, level 1), then the thread is flagged
// `needs-you` and a person is notified (level 2). A thread that gets moving
// again (or waits on CI or a timer) has its `stall` state cleared; so does
// any turn start or a person's message (orchestratorWake.ts).
//
// One sweep is a chain of small scheduled mutations: a step either scans a
// page of one status's idle threads (thread documents only) or classifies a
// batch of STALL_BATCH of the queued ones. Turns the sweep starts (level-1
// wakes and lost-wake kicks) are capped at STALL_TURNS_PER_SWEEP per run;
// the rest wait for the next run, so the first sweep over many old open
// threads doesn't start them all at once.

export const IDLE_MS = 30 * 60_000;
/** Idle threads read per scan step (one status). */
export const STALL_PAGE = 50;
/** Threads classified per mutation (each reads up to ~180 documents). */
export const STALL_BATCH = 5;
/** Turns one sweep run may start (stall-check wakes and lost-wake kicks). */
export const STALL_TURNS_PER_SWEEP = 10;
/** Level-1 wakes before the thread escalates. */
export const STALL_WAKES = 2;
/** Level-1 wakes older than this no longer count. */
export const STALL_WINDOW_MS = 24 * 60 * 60_000;
/** A level-1 wake still stalled this long after escalates. */
export const STALL_ESCALATE_AFTER_MS = 2 * 60 * 60_000;
/** Least time between two level-1 wakes of one thread (a turn needs time). */
export const STALL_RECHECK_MS = 20 * 60_000;
/** Turn level 2 (needs-you + inbox row) off in one place. */
export const STALL_ESCALATION_ENABLED: boolean = true;

const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;
const MAX_SESSIONS_READ = 50;
const MAX_AGENTS_READ = 30;
const MAX_APPROVALS_READ = 50;
const MAX_PR_CARDS_READ = 20;

const SCANNED_STATUSES = ["todo", "progress", "review"] as const;
type ScannedStatus = (typeof SCANNED_STATUSES)[number];
const scannedStatusValidator = v.union(
  v.literal("todo"),
  v.literal("progress"),
  v.literal("review")
);

export type StallClass =
  | { kind: "working" }
  | { kind: "lost-wake"; agentKeys: (string | undefined)[] }
  | { kind: "waiting-human" }
  | { kind: "waiting-ci" }
  | { kind: "waiting-valid" }
  | { kind: "waiting-review"; sessionId: Id<"sessions"> | undefined }
  | { kind: "stalled" };

const turnActive = (state: OrchestratorState | undefined, now: number) =>
  state !== undefined &&
  ((state.running && !isStaleState(state, now)) ||
    (state.retryAt !== undefined && state.retryAt > now));

const waitsUntil = (state: OrchestratorState | undefined, now: number) =>
  (state?.waitingOn?.until ?? 0) > now;

const hasPendingApproval = async (
  ctx: MutationCtx,
  threadId: Id<"threads">
): Promise<boolean> => {
  const rows = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", threadId).eq("type", "approval")
    )
    .order("desc")
    .take(MAX_APPROVALS_READ);
  return rows.some((row) => row.type === "approval" && row.state === "pending");
};

/** The session of the thread whose PR card is open or draft, if any. */
const reviewableSession = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  sessions: readonly Doc<"sessions">[]
): Promise<{ sessionId: Id<"sessions"> | undefined } | null> => {
  const withPr = sessions.filter((session) => session.prNumber !== undefined);
  if (withPr.length === 0) {
    return null;
  }
  const cards = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", thread._id).eq("type", "pr")
    )
    .order("desc")
    .take(MAX_PR_CARDS_READ);
  for (const session of withPr) {
    const card = cards.find(
      (item) => item.type === "pr" && item.number === session.prNumber
    );
    if (
      card?.type === "pr" &&
      (card.state === "open" || card.state === "draft")
    ) {
      return { sessionId: session._id };
    }
  }
  return null;
};

/** Pending events per queue: the lead's, then each orchestrator specialist's. */
const queuesWithEvents = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  specialists: readonly Doc<"threadAgents">[]
): Promise<(string | undefined)[]> => {
  const keys: (string | undefined)[] = [
    undefined,
    ...specialists.map((a) => a.key),
  ];
  const found: (string | undefined)[] = [];
  for (const key of keys) {
    // biome-ignore lint/performance/noAwaitInLoops: a handful of indexed reads.
    const [first] = await pendingEventsQuery(ctx, threadId, key, 1);
    if (first) {
      found.push(key);
    }
  }
  return found;
};

/**
 * What the thread is doing right now; the first match wins. Bounded reads:
 * sessions, agents, approvals and PR cards are all `take`n.
 */
export const classify = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  now: number
): Promise<StallClass> => {
  const sessions = await ctx.db
    .query("sessions")
    .withIndex("by_threadId_and_agentKey", (q) => q.eq("threadId", thread._id))
    .take(MAX_SESSIONS_READ);
  const agents = await ctx.db
    .query("threadAgents")
    .withIndex("by_threadId_and_key", (q) => q.eq("threadId", thread._id))
    .take(MAX_AGENTS_READ);
  const specialists = agents.filter(
    (agent) =>
      agent.kind === "orchestrator" &&
      agent.orchestratorId !== thread.leadOrchestratorId
  );
  // A `starting` session (queued or not) counts as running.
  const sessionRunning = sessions.some(
    (session) => session.state === "starting" || session.state === "running"
  );
  if (
    sessionRunning ||
    turnActive(thread.orchestrator, now) ||
    specialists.some((agent) => turnActive(agent.turn, now))
  ) {
    return { kind: "working" };
  }
  // Flagged for a person (e.g. a turn failure escalated "reply here to
  // retry"): its queued events wait for that reply. Kicking them would fail
  // and escalate again on every sweep.
  if (thread.attention === "needs-you") {
    return { kind: "waiting-human" };
  }
  const agentKeys = await queuesWithEvents(ctx, thread._id, specialists);
  if (agentKeys.length > 0) {
    return { kind: "lost-wake", agentKeys };
  }
  if (
    (await hasPendingApproval(ctx, thread._id)) ||
    (await hasOpenRequest(ctx, thread._id))
  ) {
    return { kind: "waiting-human" };
  }
  if (sessions.some((session) => session.ci?.state === "polling")) {
    return { kind: "waiting-ci" };
  }
  if (
    waitsUntil(thread.orchestrator, now) ||
    specialists.some((agent) => waitsUntil(agent.turn, now))
  ) {
    return { kind: "waiting-valid" };
  }
  if (thread.status === "review") {
    const review = await reviewableSession(ctx, thread, sessions);
    if (review) {
      return { kind: "waiting-review", sessionId: review.sessionId };
    }
  }
  return { kind: "stalled" };
};

const idleText = (ms: number): string => {
  const minutes = Math.max(1, Math.floor(ms / MS_PER_MINUTE));
  if (minutes < MINUTES_PER_HOUR) {
    return `${minutes} minutes`;
  }
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  return hours === 1 ? "1 hour" : `${hours} hours`;
};

/** Level-1 wakes that still count (within the window; B's blocked turn counts as one). */
const wakesUsed = (thread: Doc<"threads">, now: number): number => {
  const { stall } = thread;
  if (!stall || now - stall.at >= STALL_WINDOW_MS) {
    return 0;
  }
  return Math.max(stall.count, stall.level >= 1 ? 1 : 0);
};

const shouldEscalate = (thread: Doc<"threads">, now: number): boolean => {
  const { stall } = thread;
  if (!stall) {
    return false;
  }
  if (wakesUsed(thread, now) >= STALL_WAKES) {
    return true;
  }
  return stall.level === 1 && now - stall.at >= STALL_ESCALATE_AFTER_MS;
};

const escalate = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  now: number
): Promise<void> => {
  const idle = idleText(now - thread.updatedAt);
  const text = `No progress for ${idle}: nothing is running and the orchestrator is not waiting on anything.`;
  await ctx.db.patch("threads", thread._id, {
    attention: "needs-you",
    stall: {
      level: 2,
      at: thread.stall?.at ?? now,
      count: thread.stall?.count ?? 0,
    },
  });
  await postEvent(ctx, thread, { kind: "escalated", text });
  await notifyStalled(ctx, thread, text);
};

const wakeForStall = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  now: number
): Promise<void> => {
  const minutes = Math.max(
    1,
    Math.floor((now - thread.updatedAt) / MS_PER_MINUTE)
  );
  // Counted before the wake: its turn start clears `stall`.
  const count = wakesUsed(thread, now) + 1;
  await wakeOrchestrator(ctx, thread._id, {
    kind: "stall-check",
    text: `Nothing is running and nothing is pending on this thread for ${minutes} minutes. Read the thread state. Then do one of: continue the work, ask a person with request_human, or close the thread with set_status. Do not just wait again.`,
  });
  await ctx.db.patch("threads", thread._id, {
    stall: { level: 1, at: now, count },
  });
};

/** Returns the turns started (0 or 1); none once `turnsLeft` is used up. */
const handleStalled = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  now: number,
  turnsLeft: number
): Promise<number> => {
  // Escalated already: a person's message or a turn start clears it.
  if (thread.stall?.level === 2) {
    return 0;
  }
  if (shouldEscalate(thread, now)) {
    if (STALL_ESCALATION_ENABLED) {
      await escalate(ctx, thread, now);
    }
    return 0;
  }
  if (thread.stall && now - thread.stall.at < STALL_RECHECK_MS) {
    return 0;
  }
  if (turnsLeft <= 0) {
    return 0;
  }
  await wakeForStall(ctx, thread, now);
  return 1;
};

const RESETTING: ReadonlySet<StallClass["kind"]> = new Set([
  "working",
  "waiting-ci",
  "waiting-valid",
]);

/** Returns the turns started (at most `turnsLeft`). */
const handleThread = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  now: number,
  turnsLeft: number
): Promise<number> => {
  const result = await classify(ctx, thread, now);
  if (thread.stall && RESETTING.has(result.kind)) {
    await ctx.db.patch("threads", thread._id, { stall: undefined });
    return 0;
  }
  if (result.kind === "lost-wake") {
    let started = 0;
    for (const agentKey of result.agentKeys) {
      if (started >= turnsLeft) {
        break;
      }
      // biome-ignore lint/performance/noAwaitInLoops: a few queues per thread.
      if (await kickPendingTurn(ctx, thread._id, agentKey)) {
        started += 1;
      }
    }
    return started;
  }
  if (result.kind === "waiting-review") {
    if (result.sessionId) {
      await ctx.scheduler.runAfter(0, internal.prFeedback.refreshNow, {
        sessionId: result.sessionId,
      });
    }
    return 0;
  }
  if (result.kind === "stalled") {
    return await handleStalled(ctx, thread, now, turnsLeft);
  }
  return 0;
};

/** Whether the lead of the thread is recalled (paused): nothing to wake. */
const leadPaused = async (
  ctx: MutationCtx,
  thread: Doc<"threads">
): Promise<boolean> => {
  const agents = await ctx.db
    .query("threadAgents")
    .withIndex("by_threadId_and_key", (q) => q.eq("threadId", thread._id))
    .take(MAX_AGENTS_READ);
  return agents.some(
    (agent) =>
      agent.kind === "orchestrator" &&
      agent.orchestratorId === thread.leadOrchestratorId &&
      agent.status === "paused"
  );
};

const isScannedStatus = (status: string): status is ScannedStatus =>
  (SCANNED_STATUSES as readonly string[]).includes(status);

/**
 * Classifies one queued thread, checked again now (it may have moved since
 * the scan). Returns the turns started.
 */
const checkThread = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  now: number,
  turnsLeft: number
): Promise<number> => {
  const thread = await ctx.db.get("threads", threadId);
  if (
    !(thread && isScannedStatus(thread.status)) ||
    thread.updatedAt >= now - IDLE_MS ||
    isParkedThread(thread) ||
    // A Home chat is a conversation, never stalled work.
    thread.kind === "chat" ||
    (await leadPaused(ctx, thread))
  ) {
    return 0;
  }
  return await handleThread(ctx, thread, now, turnsLeft);
};

/** Idle open threads of `status` after the `after` cursor: one page of ids. */
const scanPage = async (
  ctx: MutationCtx,
  status: ScannedStatus,
  after: number | undefined,
  now: number
): Promise<{ ids: Id<"threads">[]; last: number | undefined }> => {
  const idleBefore = now - IDLE_MS;
  const page = await ctx.db
    .query("threads")
    .withIndex("by_status_and_updatedAt", (q) =>
      after === undefined
        ? q.eq("status", status).lt("updatedAt", idleBefore)
        : q
            .eq("status", status)
            .gt("updatedAt", after)
            .lt("updatedAt", idleBefore)
    )
    .take(STALL_PAGE);
  // Threads not woken yet go first: a capped run doesn't spend its turns
  // re-waking the same oldest threads while newer ones wait.
  // Chats (chats.ts) wait on their person by design: never a stall.
  const open = page.filter(
    (thread) => !(isParkedThread(thread) || isChatThread(thread))
  );
  return {
    ids: [
      ...open.filter((thread) => thread.stall === undefined),
      ...open.filter((thread) => thread.stall !== undefined),
    ].map((thread) => thread._id),
    last: page.length === STALL_PAGE ? page.at(-1)?.updatedAt : undefined,
  };
};

interface SweepStep {
  after: number | undefined;
  queue: Id<"threads">[];
  statuses: ScannedStatus[];
  turnsLeft: number;
}

/** Schedules the run's next step, unless nothing is left to scan or check. */
const continueSweep = async (
  ctx: MutationCtx,
  step: SweepStep
): Promise<void> => {
  if (step.queue.length === 0 && step.statuses.length === 0) {
    return;
  }
  await ctx.scheduler.runAfter(0, internal.threadStall.sweep, {
    statuses: step.statuses,
    ...(step.after === undefined ? {} : { after: step.after }),
    queue: step.queue,
    turnsLeft: step.turnsLeft,
  });
};

/**
 * One step of a sweep run (cron: `{}` starts a run). With threads queued it
 * classifies the next STALL_BATCH of them; otherwise it scans the next page
 * of the first status in `statuses` (absent: all; empty: scanning is done).
 * Then it schedules the next step, carrying the run's `turnsLeft`.
 */
export const sweep = internalMutation({
  args: {
    statuses: v.optional(v.array(scannedStatusValidator)),
    after: v.optional(v.number()),
    queue: v.optional(v.array(v.id("threads"))),
    turnsLeft: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = Date.now();
    const statuses = args.statuses ?? [...SCANNED_STATUSES];
    const queue = args.queue ?? [];
    let turnsLeft = args.turnsLeft ?? STALL_TURNS_PER_SWEEP;
    if (queue.length > 0) {
      for (const threadId of queue.slice(0, STALL_BATCH)) {
        // biome-ignore lint/performance/noAwaitInLoops: a small batch, one transaction.
        turnsLeft -= await checkThread(ctx, threadId, now, turnsLeft);
      }
      await continueSweep(ctx, {
        statuses,
        after: args.after,
        queue: queue.slice(STALL_BATCH),
        turnsLeft,
      });
      return null;
    }
    const [status, ...rest] = statuses;
    if (status === undefined) {
      return null;
    }
    const { ids, last } = await scanPage(ctx, status, args.after, now);
    // A full page continues this status after its last thread; else the next.
    await continueSweep(ctx, {
      statuses: last === undefined ? rest : statuses,
      after: last,
      queue: ids,
      turnsLeft,
    });
    return null;
  },
});
