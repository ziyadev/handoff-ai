import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { env, internalMutation, internalQuery } from "./_generated/server";
import { clearAgentLive } from "./agentLive";
import { notifyEscalation } from "./inboxNotify";
import { isResearchThread, reportTaskToChat } from "./orchestratorChat";
import {
  MAX_CONTINUED_TURNS,
  MAX_DEAD_TURNS,
  TURN_CONTINUE_KIND,
  turnFailureText,
  turnShowsAtStart,
} from "./orchestratorLive";
import { rateLimiter } from "./ratelimits";
import {
  findAgent,
  postEvent,
  setAgentStatus,
  threadAgents,
} from "./threadCore";
import type { OrchestratorState, WakePayload } from "./threadModel";
import {
  CLOSED_THREAD_STATUSES,
  isChatThread,
  isLeadAgent,
  isParkedThread,
  isSpecialistOf,
  leadTurnState,
  MAX_PENDING_EVENTS,
  STALE_TURN_MS,
  wakePayloadValidator,
  writeLeadTurn,
} from "./threadModel";
import { lastTypedAt } from "./threadPresence";

// Orchestrator wake-ups (docs/threads-runtime-design.md, "Runtime choice").
// Every event for one of a thread's orchestrators (signal, human message,
// worker finished, CI, approval, hand-off, specialist report...) appends an
// `orchestratorEvents` row. Each orchestrator agent of a thread has its own
// queue and turn state: the lead's lives on its `threadTurns` row (legacy
// `threads.orchestrator` until the first write; events without `agentKey`),
// a specialist's on its `threadAgents` row
// (`turn`, events with its `agentKey`). At most one turn runs per
// orchestrator: if none is running, the wake marks it running and schedules
// `orchestratorRuntime.turn` at once; otherwise the event waits and
// `orchestratorRuntime.finishTurn` schedules the next turn. Each turn carries
// a `turnSeq`; a turn still running after STALE_TURN_MS (6 min: a dead
// action, e.g. killed by a deploy, or a lost finish) is replaced by the
// `recover` watchdog scheduled with it, or by the next wake. A live turn
// gives up on its own before that (orchestratorAgent.ts TURN_BUDGET_MS).
//
// Human messages don't start a turn at once: they hold it for
// HUMAN_WAKE_DEBOUNCE_MS after the latest one (a burst is read in one turn),
// longer while someone in the thread is typing (threadPresence.ts), but never
// past HOLD_MAX_MS after the first held message. A held orchestrator is not
// running (no watchdog); `orchestratorRuntime.heldTurn` checks again when the
// hold is due and plays the turn itself (`releaseHold` if it died). Any
// other event starts the turn at once, with the held messages in it.
//
// Only a turn someone expects an answer to (orchestratorLive.ts
// `turnShowsAtStart`) shows its orchestrator as working ("Thinking") when it
// starts. Any other turn leaves the agent's status alone until the model makes
// a visible move: its first live write (threadOps.setLive `visible`) calls
// `markTurnVisible`. A turn that only waits shows nothing.
//
// A thread parked in Backlog starts no work. Its events (worker reports, CI,
// signals, approvals, specialists' queues) are queued and read once it leaves
// Backlog (`startParkedTurns`; the lead also gets the status wake). Only a
// person's message to the lead (PARKED_TURN_KINDS) starts a "parked turn": a
// planning conversation with a restricted toolset (orchestratorParked.ts,
// enforced in orchestratorAgent.ts), limited per thread (`parkedTurn` rate
// limit). That turn reads only the human messages; everything else stays
// queued. A turn already running when it was parked finishes, and can't
// start work again (threadOps refuses delegate / message_worker / hand_off
// while parked).

/** An event keeps this much of its text; a longer message is read whole by the turn. */
export const WAKE_TEXT_MAX = 2000;
const THINKING = "Thinking";
const WAITING_ON = "Waiting on ";
const IDLE_STATE: OrchestratorState = { running: false, pendingWakes: 0 };
/** Event kinds that wait for a pause in the conversation. */
const HELD_KINDS: ReadonlySet<string> = new Set(["human-message"]);
/**
 * Quiet time after the latest human message before the turn starts. Short:
 * someone waits for the answer, a longer thought is covered by the typing
 * hold, and a message sent mid-turn is read by the next one.
 */
export const HUMAN_WAKE_DEBOUNCE_MS = 150;
/**
 * A typing report holds the turn for this long. Composers report every 2 s
 * while keys are pressed (shorter than the 5 s others see "typing" for, so
 * one stray key doesn't use up the whole hold).
 */
export const HOLD_TYPING_MS = 3000;
/**
 * How long before a hold is due its action starts (orchestratorRuntime.heldTurn):
 * about what starting one and reading the thread takes, so a turn begins the
 * moment the hold ends instead of a second later.
 */
export const HOLD_WARM_MS = 600;
/** `releaseHold` steps in this long after a hold was due, if that action died. */
export const HOLD_GRACE_MS = 2000;
/** Longest hold after the first held message, typing or not. */
export const HOLD_MAX_MS = 5000;
/** Event kinds that start a lead turn on a thread parked in Backlog. */
export const PARKED_TURN_KINDS: ReadonlySet<string> = new Set([
  "human-message",
]);

// Failed turns (orchestratorRuntime.turn): a turn that failed before acting
// keeps its events and is retried after RETRY_DELAYS_MS[attempt - 1]
// (`retryTurn`); one that acted consumes them and queues a
// `turn-interrupted` event so the retry doesn't repeat its actions. An
// event during the backoff is queued for that retry; only a person's message
// starts a turn before it, and that turn uses no attempt: `retryAt` stays
// set while it runs, and if it fails the backoff goes on where it was. Past
// MAX_TURN_RETRIES, or when a retry can't help (`blocked`: no key, no
// credits), the thread is escalated to a person and the events stay queued
// until someone replies.
//
// `wait` (orchestratorContext.registerWait) records what the orchestrator
// waits on (`waitingOn`) and schedules `waitTimeout`; any turn start clears
// it, so the timeout only fires when nothing woke the orchestrator.

/** Backoff before each retry of a failed turn (attempt 1 waits 20 s). */
export const RETRY_DELAYS_MS: readonly number[] = [
  20_000, 60_000, 180_000, 600_000, 1_800_000,
];
export const MAX_TURN_RETRIES = RETRY_DELAYS_MS.length;
/**
 * Backoff for a turn the backend itself failed (`backend`: a Convex call
 * timed out or errored). That is this computer being busy for a moment
 * (agents' heavy work starving the backend of CPU), not a provider to spare:
 * retried sooner, so a lead doesn't sit unstarted for many minutes. Same
 * number of attempts as RETRY_DELAYS_MS.
 */
export const BACKEND_RETRY_DELAYS_MS: readonly number[] = [
  5000, 15_000, 45_000, 120_000, 300_000,
];
const BACKEND_FAILURE_KIND = "backend";

/** The wait before retry `attempt` (1-based) of a turn that failed as `kind`. */
export const retryDelayMs = (kind: string, attempt: number): number => {
  const delays =
    kind === BACKEND_FAILURE_KIND ? BACKEND_RETRY_DELAYS_MS : RETRY_DELAYS_MS;
  return delays[attempt - 1] ?? delays.at(-1) ?? MINUTE_MS;
};
/** Event kind telling the next turn its previous one was cut off. */
export const TURN_INTERRUPTED_KIND = "turn-interrupted";
/** Event kind of a wait that ran out (`waitTimeout`). */
export const WAIT_TIMEOUT_KIND = "wait-timeout";
/** The `turn-continue` text: the turn before ran out of steps or time mid-work. */
export const CONTINUE_TEXT =
  "Your last turn ran out of steps or time in the middle of the work. Go on from where it stopped: do not repeat what is already done (the tool results above show it). When it is all done, answer the person.";

/** The `turn-interrupted` text after a dead turn (the watchdog replaced it). */
export const DEAD_TURN_TEXT =
  "Your last turn did not finish. Read the thread state before acting; do not repeat actions already visible there.";

/** The `turn-interrupted` text for a failed turn that already acted. */
export const interruptedText = (tools: readonly string[]): string =>
  tools.length > 0
    ? `Your last turn was cut off after these actions: ${[...new Set(tools)].join(", ")}. Read the thread state, finish what is left, and do not repeat them.`
    : DEAD_TURN_TEXT;

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;

/** "20 seconds", "1 minute", "30 minutes". */
export const delayText = (ms: number): string => {
  if (ms < MINUTE_MS) {
    const seconds = Math.round(ms / SECOND_MS);
    return `${seconds} second${seconds === 1 ? "" : "s"}`;
  }
  const minutes = Math.round(ms / MINUTE_MS);
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
};

/** How a turn ended, beyond the events it consumed (orchestratorRuntime.finishTurn). */
export interface TurnEnd {
  /** Failed in a way a retry can't fix: escalate now, keep the events. */
  blocked?: { kind: string };
  /**
   * Done, but cut off by its own limits mid-work: the next turn goes on at
   * once (TURN_CONTINUE_KIND), up to MAX_CONTINUED_TURNS in a row.
   */
  continued?: boolean;
  /** The failed turn acted (these tools): the next turn is told so. */
  interrupted?: readonly string[];
  /** Failed: retry after the backoff. */
  retry?: { kind: string };
}

/** The state without the chain counters of a turn that ended on its own. */
const withoutChains = (state: OrchestratorState): OrchestratorState => {
  const { continued: _continued, deadTurns: _dead, ...rest } = state;
  return rest;
};

/** The state without a pending retry. */
const withoutRetry = (state: OrchestratorState): OrchestratorState => {
  const {
    retryAttempt: _attempt,
    retryAt: _at,
    retryKind: _kind,
    ...rest
  } = state;
  return rest;
};

/** Whether a failed turn's retry is still ahead (`retryTurn` not due yet). */
const inBackoff = (state: OrchestratorState, now: number): boolean =>
  state.retryAt !== undefined && state.retryAt > now;

/** The state without what the orchestrator waited on. */
const withoutWait = (state: OrchestratorState): OrchestratorState => {
  const { waitingOn: _waitingOn, ...rest } = state;
  return rest;
};

/** The queue a turn belongs to: the lead (no agent) or a specialist agent. */
interface TurnOwner {
  /** The specialist's agent row; null for the lead. */
  specialist: Doc<"threadAgents"> | null;
  state: OrchestratorState;
  thread: Doc<"threads">;
}

/** The lead orchestrator agent of the thread. */
const leadAgentOf = (
  agents: readonly Doc<"threadAgents">[],
  thread: Doc<"threads">
) => agents.find((agent) => isLeadAgent(agent, thread)) ?? null;

/** Whether `agent` is a specialist (non-lead) orchestrator of the thread. */
export const isSpecialistAgent = (
  agent: Doc<"threadAgents"> | null | undefined,
  thread: Doc<"threads">
): agent is Doc<"threadAgents"> =>
  agent !== null && agent !== undefined && isSpecialistOf(agent, thread);

/**
 * Resolves a wake target: `agentKey` of a specialist orchestrator agent, or
 * the lead (no key, the lead's own key, or a key that isn't a specialist).
 */
const loadOwner = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">,
  agentKey: string | undefined
): Promise<TurnOwner | null> => {
  const thread = await ctx.db.get("threads", threadId);
  if (!thread) {
    return null;
  }
  if (agentKey) {
    const agent = await findAgent(ctx, threadId, agentKey);
    if (isSpecialistAgent(agent, thread)) {
      return { thread, specialist: agent, state: agent.turn ?? IDLE_STATE };
    }
  }
  return { thread, specialist: null, state: await leadTurnState(ctx, thread) };
};

const ownerKey = (owner: TurnOwner) => owner.specialist?.key;

/** The turn state of the lead, or of the specialist `agentKey`. */
export const ownerTurnState = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">,
  agentKey: string | undefined
): Promise<OrchestratorState | null> =>
  (await loadOwner(ctx, threadId, agentKey))?.state ?? null;

/**
 * The events that may start a turn: all of them, except on a thread parked
 * in Backlog, where only a person's message to the lead does (a parked
 * turn); a specialist's queue waits for the thread to leave Backlog.
 */
const startable = <Event extends { kind: string }>(
  owner: TurnOwner,
  events: readonly Event[]
): readonly Event[] => {
  if (!isParkedThread(owner.thread)) {
    return events;
  }
  if (owner.specialist) {
    return [];
  }
  return events.filter((event) => PARKED_TURN_KINDS.has(event.kind));
};

/** Fallback wait when the limiter gives no retry time. */
const PARKED_RETRY_FALLBACK_MS = 60_000;

/**
 * When a parked turn may start: now (null), or the time to retry (the
 * `parkedTurn` limit, per thread). `consume` takes the token when allowed;
 * otherwise it only checks.
 */
const parkedTurnRetryAt = async (
  ctx: MutationCtx,
  owner: TurnOwner,
  now: number,
  consume: boolean
): Promise<number | null> => {
  if (!isParkedThread(owner.thread) || owner.specialist) {
    return null;
  }
  const key = { key: owner.thread._id };
  const status = consume
    ? await rateLimiter.limit(ctx, "parkedTurn", key)
    : await rateLimiter.check(ctx, "parkedTurn", key);
  return status.ok
    ? null
    : now + (status.retryAfter ?? PARKED_RETRY_FALLBACK_MS);
};

/**
 * A parked thread's lead events that start a turn (PARKED_TURN_KINDS),
 * oldest first, read by kind so any number of queued worker reports or CI
 * events can't hide them.
 */
export const parkedTurnEventsQuery = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">,
  limit: number
): Promise<Doc<"orchestratorEvents">[]> => {
  const byKind = await Promise.all(
    [...PARKED_TURN_KINDS].map((kind) =>
      ctx.db
        .query("orchestratorEvents")
        .withIndex(
          "by_threadId_and_agentKey_and_kind_and_consumedAt_and_at",
          (q) =>
            q
              .eq("threadId", threadId)
              .eq("agentKey", undefined)
              .eq("kind", kind)
              .eq("consumedAt", undefined)
        )
        .take(limit)
    )
  );
  return byKind
    .flat()
    .sort((a, b) => a.at - b.at)
    .slice(0, limit);
};

/** `startable` over the whole queue (`pending` = its oldest events). */
const startableEvents = async (
  ctx: MutationCtx,
  owner: TurnOwner,
  pending: readonly Doc<"orchestratorEvents">[]
): Promise<readonly Doc<"orchestratorEvents">[]> => {
  if (!isParkedThread(owner.thread)) {
    return pending;
  }
  if (owner.specialist) {
    return [];
  }
  return await parkedTurnEventsQuery(
    ctx,
    owner.thread._id,
    MAX_PENDING_EVENTS + 1
  );
};

const writeState = async (
  ctx: MutationCtx,
  owner: TurnOwner,
  state: OrchestratorState
) => {
  if (owner.specialist) {
    await ctx.db.patch("threadAgents", owner.specialist._id, { turn: state });
  } else {
    await writeLeadTurn(ctx, owner.thread, state);
  }
};

/** Unconsumed events of one queue (`agentKey` undefined = the lead's). */
export const pendingEventsQuery = (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">,
  agentKey: string | undefined,
  limit: number
) =>
  ctx.db
    .query("orchestratorEvents")
    .withIndex("by_threadId_and_agentKey_and_consumedAt_and_at", (q) =>
      q
        .eq("threadId", threadId)
        .eq("agentKey", agentKey)
        .eq("consumedAt", undefined)
    )
    .take(limit);

/**
 * A turn made its first visible move (or starts visible): the orchestrator
 * agent shows as working. A recalled (paused) specialist stays paused.
 */
export const markTurnVisible = async (
  ctx: MutationCtx,
  agent: Doc<"threadAgents">
) => {
  if (agent.status === "paused") {
    return;
  }
  if (agent.status === "working" && agent.activity === THINKING) {
    return;
  }
  await setAgentStatus(ctx, agent, "working", THINKING);
};

const waitingOn = (workers: readonly Doc<"threadAgents">[]) =>
  workers.length > 0
    ? `${WAITING_ON}${workers.map((agent) => `@${agent.key}`).join(", ")}`
    : undefined;

/**
 * The lead's status once its turn is over (or a worker stopped while it was
 * idle), from the thread's state. Every closed thread settles it done: a
 * failed thread is the work's outcome (often a person's call), not an error
 * the lead hit.
 */
export const settleLead = async (ctx: MutationCtx, thread: Doc<"threads">) => {
  const agents = await threadAgents(ctx, thread._id);
  const lead = leadAgentOf(agents, thread);
  if (!lead) {
    return;
  }
  const now = Date.now();
  let status: Doc<"threadAgents">["status"] = "done";
  let activity: string | undefined;
  if (thread.attention === "needs-you") {
    status = "needs-you";
  } else if (!CLOSED_THREAD_STATUSES.has(thread.status)) {
    activity = waitingOn(
      agents.filter(
        (agent) =>
          (agent.kind === "worker" && agent.status === "working") ||
          (isSpecialistAgent(agent, thread) && agent.status === "working")
      )
    );
  }
  await ctx.db.patch("threadAgents", lead._id, {
    status,
    activity,
    activityStartedAt: activity === undefined ? undefined : now,
    lastActiveAt: now,
  });
  // A chat that switched who it talks to mid-turn (switch_chat_to): the
  // one that answered before rests too.
  if (isChatThread(thread)) {
    for (const agent of agents) {
      if (
        agent._id !== lead._id &&
        agent.kind === "orchestrator" &&
        agent.status === "working"
      ) {
        // biome-ignore lint/performance/noAwaitInLoops: a chat has a few orchestrator rows.
        await ctx.db.patch("threadAgents", agent._id, {
          status: "done",
          activity: undefined,
          activityStartedAt: undefined,
        });
      }
    }
  }
};

/**
 * A specialist's status once its turn is over: unchanged when it reported,
 * was recalled or waits for an approval; working while its own workers run;
 * else done (it waited without reporting).
 */
const settleSpecialist = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  key: string
) => {
  const agents = await threadAgents(ctx, thread._id);
  const agent = agents.find((row) => row.key === key);
  // "Waiting on" is this function's own resting state: a quiet turn (never
  // marked "Thinking") still recomputes it.
  const settled =
    agent?.activity === THINKING || agent?.activity?.startsWith(WAITING_ON);
  if (agent?.status !== "working" || !settled) {
    return;
  }
  // Its own workers and the teams it handed work to (a department lead
  // waits on its sub-teams the same way).
  const own = agents.filter(
    (row) =>
      row.delegatedByKey === key &&
      (row.status === "working" ||
        (row.kind === "orchestrator" && row.status === "needs-you"))
  );
  const activity = waitingOn(own);
  await setAgentStatus(
    ctx,
    agent,
    activity ? "working" : "done",
    activity ?? "Idle"
  );
};

/** The orchestrator agent of `owner` (its specialist row, or the lead). */
const agentOf = async (ctx: MutationCtx, owner: TurnOwner) =>
  owner.specialist ??
  leadAgentOf(await threadAgents(ctx, owner.thread._id), owner.thread);

/**
 * At turn start: a turn someone expects an answer to shows as working at
 * once. A quiet one leaves the status alone, except a "Thinking" left over
 * from the previous turn of a chain, which settles to its resting state.
 */
const markTurnStart = async (ctx: MutationCtx, owner: TurnOwner) => {
  const agent = await agentOf(ctx, owner);
  if (!agent) {
    return;
  }
  const pending = await pendingEventsQuery(
    ctx,
    owner.thread._id,
    ownerKey(owner),
    MAX_PENDING_EVENTS + 1
  );
  if (turnShowsAtStart(pending.map((event) => event.kind))) {
    await markTurnVisible(ctx, agent);
    return;
  }
  if (agent.status !== "working" || agent.activity !== THINKING) {
    return;
  }
  if (owner.specialist) {
    await settleSpecialist(ctx, owner.thread, owner.specialist.key);
  } else {
    await settleLead(ctx, owner.thread);
  }
};

/** Unsets the orchestrator agent's live progress (its turn is over). */
const clearLive = async (ctx: MutationCtx, owner: TurnOwner) => {
  const agent = await agentOf(ctx, owner);
  if (agent) {
    await clearAgentLive(ctx, owner.thread._id, agent.key);
  }
};

const settle = async (ctx: MutationCtx, owner: TurnOwner) => {
  await clearLive(ctx, owner);
  const thread = await ctx.db.get("threads", owner.thread._id);
  if (!thread) {
    return;
  }
  if (owner.specialist) {
    await settleSpecialist(ctx, thread, owner.specialist.key);
  } else {
    await settleLead(ctx, thread);
  }
};

/** The state without a hold (the turn starts, or nothing is queued). */
const unheld = (state: OrchestratorState): OrchestratorState => {
  const { heldSince: _since, heldUntil: _until, ...rest } = state;
  return rest;
};

/** Idle with `pendingWakes` queued and no hold: a parked thread's queue. */
const parkedState = (
  state: OrchestratorState,
  pendingWakes: number
): OrchestratorState => {
  const { turnStartedAt: _startedAt, ...rest } = unheld(state);
  return { ...rest, running: false, pendingWakes };
};

/** A turn starts: the thread is moving, so the stall detector starts over. */
const clearStall = async (ctx: MutationCtx, thread: Doc<"threads">) => {
  if (thread.stall !== undefined) {
    await ctx.db.patch("threads", thread._id, { stall: undefined });
  }
};

/**
 * Marks the orchestrator running with a new turn and schedules it (+ its
 * watchdog). Clears what it waited on and the thread's stall state. A retry
 * still ahead (`retryAt` in the future) stays: this turn (a person's
 * message) isn't the retry and uses no attempt (failTurn). A past one is
 * cleared; the attempt count stays (the backoff position isn't lost).
 */
const startTurn = async (
  ctx: MutationCtx,
  owner: TurnOwner,
  pendingWakes: number,
  /** The caller, an action already running, plays the turn itself. */
  inline = false
) => {
  const now = Date.now();
  const turnSeq = (owner.state.turnSeq ?? 0) + 1;
  const { retryAt, ...state } = withoutWait(unheld(owner.state));
  await writeState(ctx, owner, {
    ...state,
    ...(retryAt !== undefined && retryAt > now ? { retryAt } : {}),
    running: true,
    pendingWakes,
    turnStartedAt: now,
    turnSeq,
  });
  await clearStall(ctx, owner.thread);
  await markTurnStart(ctx, owner);
  const agentKey = ownerKey(owner);
  const args = {
    threadId: owner.thread._id,
    turnSeq,
    ...(agentKey ? { agentKey } : {}),
  };
  if (!inline) {
    await ctx.scheduler.runAfter(0, internal.orchestratorRuntime.turn, args);
  }
  await ctx.scheduler.runAfter(
    STALE_TURN_MS,
    internal.orchestratorWake.recover,
    args
  );
};

/**
 * When to check a hold again, or null when the turn should start now: the
 * debounce is over, nobody typed in the last HOLD_TYPING_MS, or the hold
 * reached HOLD_MAX_MS.
 */
const nextHoldCheck = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  state: OrchestratorState,
  now: number
): Promise<number | null> => {
  if (state.heldSince === undefined) {
    return null;
  }
  const capAt = state.heldSince + HOLD_MAX_MS;
  if (now >= capAt) {
    return null;
  }
  if (state.heldUntil !== undefined && state.heldUntil > now) {
    return Math.min(state.heldUntil, capAt);
  }
  const typedAt = await lastTypedAt(ctx, threadId);
  if (typedAt === null || now - typedAt >= HOLD_TYPING_MS) {
    return null;
  }
  return Math.min(typedAt + HOLD_TYPING_MS, capAt);
};

/**
 * Too many parked turns this hour: the messages stay queued, held until the
 * limiter's retry time (`releaseHold` then tries again). A retry already
 * scheduled (the stored hold isn't due yet) is kept instead of stacking
 * another check.
 */
const holdForLimit = async (
  ctx: MutationCtx,
  owner: TurnOwner,
  state: OrchestratorState,
  input: { now: number; pendingWakes: number; retryAt: number }
) => {
  const { now, pendingWakes, retryAt } = input;
  const { turnStartedAt: _startedAt, ...rest } = state;
  const stored = owner.state;
  const scheduled =
    !stored.running &&
    stored.heldSeq !== undefined &&
    stored.heldSince !== undefined &&
    stored.heldUntil !== undefined &&
    stored.heldUntil > now;
  if (scheduled) {
    await writeState(ctx, owner, {
      ...rest,
      running: false,
      pendingWakes,
      heldSince: stored.heldSince,
      heldUntil: stored.heldUntil,
      heldSeq: stored.heldSeq,
    });
    return;
  }
  const heldSeq = (state.heldSeq ?? 0) + 1;
  await writeState(ctx, owner, {
    ...rest,
    running: false,
    pendingWakes,
    heldSince: state.heldSince ?? now,
    heldUntil: retryAt,
    heldSeq,
  });
  await ctx.scheduler.runAfter(
    Math.max(0, retryAt - now),
    internal.orchestratorWake.releaseHold,
    { threadId: owner.thread._id, heldSeq }
  );
};

/**
 * Starts a turn for the queued events, unless they are all held human
 * messages whose hold isn't over: then the orchestrator stays (or goes) idle
 * and `orchestratorRuntime.heldTurn` checks again at `heldUntil`, with
 * `releaseHold` behind it. "idle" = nothing queued (the caller writes the
 * idle state).
 */
const startOrHold = async (
  ctx: MutationCtx,
  owner: TurnOwner,
  state: OrchestratorState,
  now: number,
  inline = false
): Promise<"held" | "idle" | "started"> => {
  const agentKey = ownerKey(owner);
  const pending = await pendingEventsQuery(
    ctx,
    owner.thread._id,
    agentKey,
    MAX_PENDING_EVENTS + 1
  );
  if (pending.length === 0) {
    return "idle";
  }
  const ready = await startableEvents(ctx, owner, pending);
  if (ready.length === 0) {
    // Parked: the events wait for the thread to leave Backlog.
    await writeState(ctx, owner, parkedState(state, pending.length));
    return "held";
  }
  // Limited: no debounce either, the messages wait for the retry check
  // (one per limit window, holdForLimit).
  const limitedUntil = await parkedTurnRetryAt(ctx, owner, now, false);
  if (limitedUntil !== null) {
    await holdForLimit(ctx, owner, state, {
      now,
      retryAt: limitedUntil,
      pendingWakes: pending.length,
    });
    return "held";
  }
  // On a parked thread only the human messages count: a queued worker
  // report doesn't skip their debounce.
  const urgent = ready.some((event) => !HELD_KINDS.has(event.kind));
  const checkAt = urgent
    ? null
    : await nextHoldCheck(ctx, owner.thread._id, state, now);
  if (checkAt === null) {
    const retryAt = await parkedTurnRetryAt(ctx, owner, now, true);
    if (retryAt !== null) {
      await holdForLimit(ctx, owner, state, {
        now,
        retryAt,
        pendingWakes: pending.length,
      });
      return "held";
    }
    await startTurn(ctx, { ...owner, state }, pending.length, inline);
    return "started";
  }
  const heldSeq = (state.heldSeq ?? 0) + 1;
  const { turnStartedAt: _startedAt, ...rest } = state;
  await writeState(ctx, owner, {
    ...rest,
    running: false,
    pendingWakes: pending.length,
    heldUntil: checkAt,
    heldSeq,
  });
  const hold = {
    threadId: owner.thread._id,
    heldSeq,
    ...(agentKey ? { agentKey } : {}),
  };
  const wait = Math.max(0, checkAt - now);
  await ctx.scheduler.runAfter(
    Math.max(0, wait - HOLD_WARM_MS),
    internal.orchestratorRuntime.heldTurn,
    { ...hold, dueAt: checkAt }
  );
  await ctx.scheduler.runAfter(
    wait + HOLD_GRACE_MS,
    internal.orchestratorWake.releaseHold,
    hold
  );
  return "held";
};

/**
 * When the desktop app last started this deployment (HANDOFF_STARTED_AT),
 * 0 when unknown: a turn started before then died with the app (a crash,
 * a kill, a restart mid-turn), so the next wake needn't wait STALE_TURN_MS.
 */
const deploymentStartedAt = (): number => {
  const value = Number(env.HANDOFF_STARTED_AT ?? "");
  return Number.isFinite(value) ? value : 0;
};

/** Whether a turn is past STALE_TURN_MS, or from before the app last started. */
export const isStaleState = (state: OrchestratorState, now: number) => {
  if (!state.running) {
    return false;
  }
  const startedAt = state.turnStartedAt ?? 0;
  return now - startedAt >= STALE_TURN_MS || startedAt < deploymentStartedAt();
};

export interface WakeInput {
  /**
   * A specialist orchestrator agent to wake instead of the lead. Unknown
   * keys and the lead's own key wake the lead.
   */
  agentKey?: string;
  kind: string;
  payload?: WakePayload;
  text: string;
}

/**
 * Queues an event for one of the thread's orchestrators (the lead unless
 * `input.agentKey` names a specialist) and starts its turn unless one is
 * already running (then the event is coalesced into the next turn).
 */
export const wakeOrchestrator = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  input: WakeInput
): Promise<Id<"orchestratorEvents"> | null> => {
  const owner = await loadOwner(ctx, threadId, input.agentKey);
  if (!owner) {
    return null;
  }
  const now = Date.now();
  const agentKey = ownerKey(owner);
  const eventId = await ctx.db.insert("orchestratorEvents", {
    threadId,
    organizationId: owner.thread.organizationId,
    at: now,
    kind: input.kind,
    text: input.text.slice(0, WAKE_TEXT_MAX),
    payload: input.payload,
    ...(agentKey ? { agentKey } : {}),
  });
  const pendingWakes = owner.state.pendingWakes + 1;
  const held = HELD_KINDS.has(input.kind);
  if (held) {
    // A person replied: the stall detector starts over (a level-2 stall
    // would otherwise never be looked at again).
    await clearStall(ctx, owner.thread);
  }
  // A held message (re)starts the debounce; other events don't touch it.
  const state: OrchestratorState = held
    ? {
        ...owner.state,
        pendingWakes,
        heldSince: owner.state.heldSince ?? now,
        heldUntil: now + HUMAN_WAKE_DEBOUNCE_MS,
      }
    : { ...owner.state, pendingWakes };
  if (owner.state.running && !isStaleState(owner.state, now)) {
    // Coalesced into the next turn; endTurn applies the hold (or parks it).
    await writeState(ctx, owner, state);
    return eventId;
  }
  if (startable(owner, [input]).length === 0) {
    // Parked in Backlog: queued until the thread leaves it. A person's
    // message already held for a parked turn keeps its hold.
    const keepHold =
      owner.state.heldSince !== undefined && !owner.state.running;
    await writeState(
      ctx,
      owner,
      keepHold
        ? { ...owner.state, pendingWakes }
        : parkedState(owner.state, pendingWakes)
    );
    return eventId;
  }
  if (!(held || owner.state.running) && inBackoff(owner.state, now)) {
    // A failed turn's retry is scheduled: the event waits for it, so it
    // doesn't start a turn that would use up an attempt.
    await writeState(ctx, owner, state);
    return eventId;
  }
  if (held && !owner.state.running) {
    await startOrHold(ctx, owner, state, now);
    return eventId;
  }
  await startTurn(ctx, owner, pendingWakes);
  return eventId;
};

/**
 * Wakes the orchestrator that owns worker `workerKey`: the specialist that
 * delegated to it (while that specialist isn't recalled), else the lead.
 */
export const wakeOwner = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  workerKey: string,
  input: Omit<WakeInput, "agentKey">
): Promise<Id<"orchestratorEvents"> | null> => {
  const thread = await ctx.db.get("threads", threadId);
  if (!thread) {
    return null;
  }
  const worker = await findAgent(ctx, threadId, workerKey);
  const by = worker?.delegatedByKey
    ? await findAgent(ctx, threadId, worker.delegatedByKey)
    : null;
  const specialist =
    isSpecialistAgent(by, thread) && by.status !== "paused"
      ? by.key
      : undefined;
  return await wakeOrchestrator(ctx, threadId, {
    ...input,
    agentKey: specialist,
  });
};

/** Internal entry point (tools, callbacks, scheduled work). */
export const wake = internalMutation({
  args: {
    threadId: v.id("threads"),
    reason: v.string(),
    text: v.optional(v.string()),
    payload: v.optional(wakePayloadValidator),
    agentKey: v.optional(v.string()),
  },
  returns: v.union(v.id("orchestratorEvents"), v.null()),
  handler: async (ctx, { threadId, reason, text, payload, agentKey }) =>
    await wakeOrchestrator(ctx, threadId, {
      agentKey,
      kind: reason,
      text: text ?? reason,
      payload,
    }),
});

/**
 * Queues an event for `owner` without waking it (the caller starts or
 * schedules the turn).
 */
const queueEvent = async (
  ctx: MutationCtx,
  owner: TurnOwner,
  event: { kind: string; text: string }
) => {
  const agentKey = ownerKey(owner);
  await ctx.db.insert("orchestratorEvents", {
    threadId: owner.thread._id,
    organizationId: owner.thread.organizationId,
    at: Date.now(),
    kind: event.kind,
    text: event.text.slice(0, WAKE_TEXT_MAX),
    ...(agentKey ? { agentKey } : {}),
  });
};

/** System `escalated` event, skipped when the latest event already says it. */
const noteOnceEvent = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  text: string
): Promise<Id<"threadActivities"> | null> => {
  const latest = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", thread._id).eq("type", "event")
    )
    .order("desc")
    .first();
  if (latest?.type === "event" && latest.text === text) {
    return null;
  }
  return await postEvent(ctx, thread, { kind: "escalated", text });
};

/**
 * A failed turn a retry can't fix (or past MAX_TURN_RETRIES): the thread
 * needs a person, one `escalated` event and an inbox row say why, and the
 * events stay queued (a reply starts the next turn). The backoff is reset.
 */
const escalateTurnFailure = async (
  ctx: MutationCtx,
  owner: TurnOwner,
  input: { ended: { lastTurnAt?: number }; kind: string; pending: number }
) => {
  const { thread } = owner;
  // A person's Try again starts the chains (continued, dead turns) afresh.
  const { turnStartedAt: _startedAt, ...state } = withoutChains(
    withoutRetry(unheld(owner.state))
  );
  await writeState(ctx, owner, {
    ...state,
    ...input.ended,
    running: false,
    pendingWakes: input.pending,
  });
  if (
    thread.attention !== "needs-you" &&
    !CLOSED_THREAD_STATUSES.has(thread.status)
  ) {
    await ctx.db.patch("threads", thread._id, { attention: "needs-you" });
  }
  // Plain words for the person who has to act: what went wrong and what to
  // do. (The queued events stay; the count is in the wake state, not here.)
  const text = `Couldn't reply: ${turnFailureText(input.kind)}. Reply here to try again.`;
  const activityId = await postEvent(ctx, thread, {
    kind: "escalated",
    text,
  });
  const orchestrator = await ctx.db.get(
    "orchestrators",
    owner.specialist?.orchestratorId ?? thread.leadOrchestratorId
  );
  await notifyEscalation(ctx, thread, orchestrator, {
    activityId,
    actorKey: owner.specialist?.key,
    title: "Couldn't reply",
    preview: text,
  });
  // A task started from a chat says it's stuck there (wakes nobody).
  await reportTaskToChat(
    ctx,
    thread,
    "blocked",
    `it couldn't go on (${turnFailureText(input.kind)})`
  );
  await settle(ctx, owner);
};

/**
 * A failed turn: schedules `retryTurn` after the backoff (the remaining
 * events stay queued) with one note per attempt, or escalates when the
 * failure is `blocked` or the retries are used up. A turn a person started
 * during a backoff (`retryAt` still set) uses no attempt: the scheduled
 * retry stays, or is scheduled again at the same attempt if it came due
 * while this turn ran.
 */
const failTurn = async (
  ctx: MutationCtx,
  owner: TurnOwner,
  input: {
    blocked: boolean;
    ended: { lastTurnAt?: number };
    kind: string;
    now: number;
  }
): Promise<"escalated" | "idle" | "retry"> => {
  const agentKey = ownerKey(owner);
  const pending = await pendingEventsQuery(
    ctx,
    owner.thread._id,
    agentKey,
    MAX_PENDING_EVENTS + 1
  );
  const duringBackoff = owner.state.retryAt !== undefined;
  const attempt = duringBackoff
    ? (owner.state.retryAttempt ?? 1)
    : (owner.state.retryAttempt ?? 0) + 1;
  if (input.blocked || attempt > MAX_TURN_RETRIES) {
    await escalateTurnFailure(ctx, owner, {
      ended: input.ended,
      kind: input.kind,
      pending: pending.length,
    });
    return "escalated";
  }
  const { turnStartedAt: _startedAt, ...state } = withoutRetry(
    unheld(owner.state)
  );
  if (pending.length === 0) {
    // Nothing left to retry (e.g. the queue was dropped mid-turn).
    await writeState(ctx, owner, {
      ...state,
      ...input.ended,
      running: false,
      pendingWakes: 0,
    });
    await settle(ctx, owner);
    return "idle";
  }
  // Still scheduled: the retry this turn ran ahead of.
  const scheduledAt = inBackoff(owner.state, input.now)
    ? owner.state.retryAt
    : undefined;
  const delay = retryDelayMs(input.kind, attempt);
  const retryAt = scheduledAt ?? input.now + delay;
  await writeState(ctx, owner, {
    ...state,
    ...input.ended,
    running: false,
    pendingWakes: pending.length,
    retryAttempt: attempt,
    retryAt,
    retryKind: input.kind,
  });
  if (scheduledAt === undefined) {
    await ctx.scheduler.runAfter(delay, internal.orchestratorWake.retryTurn, {
      threadId: owner.thread._id,
      attempt,
      ...(agentKey ? { agentKey } : {}),
    });
  }
  await noteOnceEvent(
    ctx,
    owner.thread,
    `${turnFailureText(input.kind)}; retrying in ${delayText(retryAt - input.now)}.`
  );
  await settle(ctx, owner);
  return "retry";
};

export type EndTurnResult =
  | "escalated"
  | "idle"
  | "rescheduled"
  | "retry"
  | "stale";

/**
 * A turn cut off by its own limits mid-work: queues the `turn-continue`
 * event and returns the state the next turn starts from. Past
 * MAX_CONTINUED_TURNS in a row the work pauses visibly instead (the event
 * stays queued, so Try again goes on from there).
 */
const continueWork = async (
  ctx: MutationCtx,
  owner: TurnOwner,
  input: { ended: { lastTurnAt?: number }; now: number }
): Promise<OrchestratorState | Awaited<ReturnType<typeof failTurn>>> => {
  const { deadTurns: _deadTurns, ...alive } = owner.state;
  const continued = (owner.state.continued ?? 0) + 1;
  await queueEvent(ctx, owner, {
    kind: TURN_CONTINUE_KIND,
    text: CONTINUE_TEXT,
  });
  if (continued > MAX_CONTINUED_TURNS) {
    return await failTurn(
      ctx,
      { ...owner, state: alive },
      { blocked: true, ended: input.ended, kind: "unfinished", now: input.now }
    );
  }
  return { ...alive, continued };
};

/**
 * Ends a turn: marks the events it handled consumed and, if more arrived (or
 * remain), starts the next turn; otherwise the orchestrator goes idle. A
 * failed turn (`end.retry` / `end.blocked`) is retried after a backoff or
 * escalated instead (failTurn); one that acted first queues a
 * `turn-interrupted` event. A turn that ends normally clears the backoff.
 * A finish from an older turn (`turnSeq` mismatch) only consumes its events.
 */
export const endTurn = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  turnSeq: number,
  consumedIds: readonly Id<"orchestratorEvents">[],
  agentKey?: string,
  end: TurnEnd = {}
): Promise<EndTurnResult> => {
  const now = Date.now();
  await Promise.all(
    consumedIds.map(async (id) => {
      const event = await ctx.db.get("orchestratorEvents", id);
      if (event?.threadId === threadId && event.consumedAt === undefined) {
        await ctx.db.patch("orchestratorEvents", id, { consumedAt: now });
      }
    })
  );
  const owner = await loadOwner(ctx, threadId, agentKey);
  if (!owner || owner.state.turnSeq !== turnSeq) {
    // A replaced turn (watchdog) may have shown its agent working or left
    // a live row after the newer turn settled: settle again when idle.
    if (owner && !owner.state.running) {
      await settle(ctx, owner);
    }
    return "stale";
  }
  if (!owner.state.running) {
    return "idle";
  }
  // A parked turn (the lead answering in Backlog) isn't the thread's work
  // starting: `lastTurnAt` stays unset on a thread that never started
  // (threads.ts neverStarted).
  const lastTurnAt =
    isParkedThread(owner.thread) && !owner.specialist
      ? owner.state.lastTurnAt
      : now;
  const ended = lastTurnAt === undefined ? {} : { lastTurnAt };
  if (end.interrupted) {
    await queueEvent(ctx, owner, {
      kind: TURN_INTERRUPTED_KIND,
      text: interruptedText(end.interrupted),
    });
  }
  const failure = end.blocked ?? end.retry;
  if (failure) {
    return await failTurn(ctx, owner, {
      blocked: end.blocked !== undefined,
      ended,
      kind: failure.kind,
      now,
    });
  }
  const goesOn = end.continued
    ? await continueWork(ctx, owner, { ended, now })
    : withoutChains(owner.state);
  if (typeof goesOn === "string") {
    return goesOn;
  }
  const next = await startOrHold(
    ctx,
    owner,
    { ...withoutRetry(goesOn), ...ended },
    now
  );
  if (next === "started") {
    return "rescheduled";
  }
  if (next === "held") {
    // Human messages arrived mid-turn (idle until their hold is over), or
    // the thread was parked (idle until it leaves Backlog).
    await settle(ctx, owner);
    return "idle";
  }
  await writeState(ctx, owner, {
    running: false,
    pendingWakes: 0,
    ...ended,
    turnSeq,
    // Kept so an older releaseHold check stays a no-op.
    ...(owner.state.heldSeq === undefined
      ? {}
      : { heldSeq: owner.state.heldSeq }),
    // What this turn waited on (registerWait); its timeout checks it.
    ...(owner.state.waitingOn === undefined
      ? {}
      : { waitingOn: owner.state.waitingOn }),
  });
  await settle(ctx, owner);
  // A research task (no repository) the lead just answered closes itself.
  if (!owner.specialist && isResearchThread(owner.thread)) {
    await ctx.scheduler.runAfter(0, internal.taskResearch.closeIfAnswered, {
      threadId,
    });
  }
  return "idle";
};

/**
 * Starts the owner's turn when events are waiting and nothing else will:
 * no turn running (or the running one is stale), no hold pending, and at
 * least one startable unconsumed event. Returns whether a turn started.
 * For callers that queued events without a wake (e.g. a sweep).
 */
export const kickPendingTurn = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  agentKey?: string
): Promise<boolean> => {
  const owner = await loadOwner(ctx, threadId, agentKey);
  if (!owner) {
    return false;
  }
  const { state } = owner;
  const now = Date.now();
  const stale = isStaleState(state, now);
  if (state.running && !stale) {
    return false;
  }
  // A held message or a scheduled retry starts the turn on its own.
  if (
    state.heldSince !== undefined ||
    (state.retryAt !== undefined && state.retryAt > now)
  ) {
    return false;
  }
  const pending = await pendingEventsQuery(
    ctx,
    owner.thread._id,
    ownerKey(owner),
    MAX_PENDING_EVENTS + 1
  );
  if ((await startableEvents(ctx, owner, pending)).length === 0) {
    return false;
  }
  if (stale) {
    await clearLive(ctx, owner);
  }
  await startTurn(ctx, owner, pending.length);
  return true;
};

/**
 * Replaces a dead turn (past STALE_TURN_MS, or from before the app last
 * started): its events start a new turn, told the last one didn't finish.
 */
const recoverDeadTurn = async (
  ctx: MutationCtx,
  owner: TurnOwner
): Promise<void> => {
  console.warn(
    `orchestrator turn ${owner.state.turnSeq}${owner.specialist ? ` (@${owner.specialist.key})` : ""} on ${owner.thread._id} never finished; recovering`
  );
  const pending = await pendingEventsQuery(
    ctx,
    owner.thread._id,
    ownerKey(owner),
    MAX_PENDING_EVENTS + 1
  );
  const remaining = pending.length;
  const deadTurns = (owner.state.deadTurns ?? 0) + 1;
  if (deadTurns > MAX_DEAD_TURNS && remaining > 0) {
    // It died again and again: no new silent start, a note and Try again.
    await clearLive(ctx, owner);
    await escalateTurnFailure(ctx, owner, {
      ended: {},
      kind: "no_progress",
      pending: remaining,
    });
    return;
  }
  if ((await startableEvents(ctx, owner, pending)).length > 0) {
    await clearLive(ctx, owner);
    // The dead turn may have acted: the next one checks before acting.
    // (A parked turn reads only people's messages: nothing to tell it.)
    const parkedLead = isParkedThread(owner.thread) && !owner.specialist;
    if (!parkedLead) {
      await queueEvent(ctx, owner, {
        kind: TURN_INTERRUPTED_KIND,
        text: DEAD_TURN_TEXT,
      });
    }
    await startTurn(
      ctx,
      { ...owner, state: { ...owner.state, deadTurns } },
      parkedLead ? remaining : remaining + 1
    );
    return;
  }
  // Nothing left, or parked with nothing a parked turn reads: any
  // remaining events wait for the thread to leave Backlog.
  await writeState(ctx, owner, parkedState(owner.state, remaining));
  await settle(ctx, owner);
};

/** Watchdog: a turn still running STALE_TURN_MS after it started is replaced. */
export const recover = internalMutation({
  args: {
    threadId: v.id("threads"),
    turnSeq: v.number(),
    agentKey: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { threadId, turnSeq, agentKey }) => {
    const owner = await loadOwner(ctx, threadId, agentKey);
    if (
      !owner?.state.running ||
      owner.state.turnSeq !== turnSeq ||
      !isStaleState(owner.state, Date.now())
    ) {
      return null;
    }
    await recoverDeadTurn(ctx, owner);
    return null;
  },
});

/** Dead turns the startup pass replaces at most (any more: the watchdog's). */
const RESTART_RECOVER_MAX = 50;

/**
 * The app started again (HANDOFF_STARTED_AT): every turn that was running
 * when it quit died with it. Each is replaced now, so a message the person
 * sent just before a crash or a kill is answered when the app is back,
 * instead of sitting unanswered, with no "thinking" and no Try again, until
 * the watchdog fires minutes later. Approvals get their own pass
 * (approvalRestart.recoverAfterRestart). Returns how many turns it replaced.
 */
export const recoverAfterRestart = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const now = Date.now();
    const leads = await ctx.db
      .query("threadTurns")
      .withIndex("by_state_running", (q) => q.eq("state.running", true))
      .take(RESTART_RECOVER_MAX);
    const specialists = await ctx.db
      .query("threadAgents")
      .withIndex("by_turn_running", (q) => q.eq("turn.running", true))
      .take(RESTART_RECOVER_MAX);
    const loaded = await Promise.all([
      ...leads.map((row) => loadOwner(ctx, row.threadId, undefined)),
      ...specialists.map(async (agent) => {
        const owner = await loadOwner(ctx, agent.threadId, agent.key);
        return owner?.specialist ? owner : null;
      }),
    ]);
    const owners = loaded.filter((owner): owner is TurnOwner => !!owner);
    // Approvals pending or answered across the restart (approvalRestart.ts).
    await ctx.scheduler.runAfter(
      0,
      internal.approvalRestart.recoverAfterRestart,
      {}
    );
    let replaced = 0;
    for (const owner of owners) {
      if (owner.state.running && isStaleState(owner.state, now)) {
        // biome-ignore lint/performance/noAwaitInLoops: each replacement writes the thread; one at a time.
        await recoverDeadTurn(ctx, owner);
        replaced += 1;
      }
    }
    return replaced;
  },
});

/**
 * A failed turn's backoff is over (failTurn): starts the turn, with the
 * events queued during the backoff, when it is still that attempt, nothing
 * is running and events wait. A person's turn running now goes on; if it
 * fails, failTurn schedules this attempt again.
 */
export const retryTurn = internalMutation({
  args: {
    threadId: v.id("threads"),
    attempt: v.number(),
    agentKey: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { threadId, attempt, agentKey }) => {
    const owner = await loadOwner(ctx, threadId, agentKey);
    if (!owner || owner.state.running || owner.state.retryAttempt !== attempt) {
      return null;
    }
    const pending = await pendingEventsQuery(
      ctx,
      owner.thread._id,
      ownerKey(owner),
      MAX_PENDING_EVENTS + 1
    );
    const { retryAt: _retryAt, ...state } = owner.state;
    if ((await startableEvents(ctx, owner, pending)).length === 0) {
      // Nothing to retry now (dropped, or parked in Backlog).
      await writeState(ctx, owner, { ...state, pendingWakes: pending.length });
      return null;
    }
    // This turn is the retry: its failure uses the next attempt.
    await startTurn(ctx, { ...owner, state }, pending.length);
    return null;
  },
});

/**
 * Records what the orchestrator of `agentKey` (absent = the lead) waits on
 * and schedules `waitTimeout` at `until`. Returns `until` (null: the thread
 * is gone).
 */
export const recordWait = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  agentKey: string | undefined,
  wait: { agentKey?: string; kind: string; minutes: number }
): Promise<number | null> => {
  const owner = await loadOwner(ctx, threadId, agentKey);
  if (!owner) {
    return null;
  }
  const delay = wait.minutes * MINUTE_MS;
  const until = Date.now() + delay;
  await writeState(ctx, owner, {
    ...owner.state,
    waitingOn: {
      kind: wait.kind,
      until,
      ...(wait.agentKey ? { agentKey: wait.agentKey } : {}),
    },
  });
  const key = ownerKey(owner);
  await ctx.scheduler.runAfter(delay, internal.orchestratorWake.waitTimeout, {
    threadId,
    until,
    minutes: wait.minutes,
    ...(key ? { agentKey: key } : {}),
  });
  return until;
};

/**
 * A wait ran out (recordWait): when the orchestrator still waits on the same
 * thing (`until` unchanged; any turn start clears it), it is woken with a
 * `wait-timeout` event. A closed thread is left alone.
 */
export const waitTimeout = internalMutation({
  args: {
    threadId: v.id("threads"),
    until: v.number(),
    minutes: v.number(),
    agentKey: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { threadId, until, minutes, agentKey }) => {
    const owner = await loadOwner(ctx, threadId, agentKey);
    const waiting = owner?.state.waitingOn;
    if (!(owner && waiting) || waiting.until !== until) {
      return null;
    }
    await writeState(ctx, owner, withoutWait(owner.state));
    if (CLOSED_THREAD_STATUSES.has(owner.thread.status)) {
      return null;
    }
    const key = ownerKey(owner);
    await wakeOrchestrator(ctx, threadId, {
      ...(key ? { agentKey: key } : {}),
      kind: WAIT_TIMEOUT_KIND,
      text: `You were waiting on ${waiting.kind}${waiting.agentKey ? ` (@${waiting.agentKey})` : ""} for ${minutes} minutes and nothing arrived. Check the state; continue, ask a person, or say what is blocked.`,
    });
    return null;
  },
});

/**
 * A held wake is due (`startOrHold`): starts the turn, or holds again while
 * someone types. A check that isn't the latest (`heldSeq`), or runs while a
 * turn is already running, does nothing. Returns the started turn's
 * `turnSeq`; with `inline` the caller plays it.
 */
export const endHold = async (
  ctx: MutationCtx,
  hold: { agentKey?: string; heldSeq: number; threadId: Id<"threads"> },
  { inline }: { inline: boolean }
): Promise<number | null> => {
  const owner = await loadOwner(ctx, hold.threadId, hold.agentKey);
  if (
    !owner ||
    owner.state.running ||
    owner.state.heldSeq !== hold.heldSeq ||
    owner.state.heldSince === undefined
  ) {
    return null;
  }
  const next = await startOrHold(ctx, owner, owner.state, Date.now(), inline);
  if (next === "idle") {
    // The held events were dropped (e.g. the specialist was recalled).
    await writeState(ctx, owner, {
      ...unheld(owner.state),
      running: false,
      pendingWakes: 0,
    });
  }
  return next === "started" ? (owner.state.turnSeq ?? 0) + 1 : null;
};

export const holdValidator = {
  threadId: v.id("threads"),
  heldSeq: v.number(),
  agentKey: v.optional(v.string()),
};

/**
 * Whether `hold` is still the one waiting (no newer message replaced it, no
 * turn took it). Each held message schedules a `heldTurn`; on a busy
 * computer they start late, after the messages that replaced them, and each
 * would load a whole turn for nothing: they check this first.
 */
export const holdIsCurrent = internalQuery({
  args: holdValidator,
  returns: v.boolean(),
  handler: async (ctx, hold) => {
    const owner = await loadOwner(ctx, hold.threadId, hold.agentKey);
    return (
      owner !== null &&
      !owner.state.running &&
      owner.state.heldSeq === hold.heldSeq &&
      owner.state.heldSince !== undefined
    );
  },
});

/** `endHold` for a hold whose action died, or a limiter's retry time. */
export const releaseHold = internalMutation({
  args: holdValidator,
  returns: v.null(),
  handler: async (ctx, hold) => {
    await endHold(ctx, hold, { inline: false });
    return null;
  },
});

/**
 * Drops one queue's events (`agentKey` undefined = the lead's): a recalled
 * specialist, or a closed thread (quietOrchestrators). A running turn ends
 * on its own.
 */
export const dropPendingEvents = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  agentKey: string | undefined
) => {
  const now = Date.now();
  const rows = await pendingEventsQuery(
    ctx,
    threadId,
    agentKey,
    MAX_PENDING_EVENTS
  );
  await Promise.all(
    rows.map((row) =>
      ctx.db.patch("orchestratorEvents", row._id, { consumedAt: now })
    )
  );
};

/**
 * A thread left Backlog: every orchestrator queue that collected events
 * while it was parked (and isn't mid-turn) starts its turn, or holds it for
 * fresh human messages. Call after the thread's status is written; the
 * lead's own status wake (threads.moveThreadStatus) may already have
 * started its turn.
 */
export const startParkedTurns = async (
  ctx: MutationCtx,
  threadId: Id<"threads">
): Promise<void> => {
  const thread = await ctx.db.get("threads", threadId);
  if (!thread || isParkedThread(thread)) {
    return;
  }
  const now = Date.now();
  for (const owner of await turnOwners(ctx, thread)) {
    if (owner.state.running) {
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: few orchestrators per thread.
    await startOrHold(ctx, owner, owner.state, now);
  }
};

/** The thread's turn queues: the lead's, then each specialist's. */
const turnOwners = async (
  ctx: QueryCtx | MutationCtx,
  thread: Doc<"threads">
): Promise<TurnOwner[]> => {
  const agents = await threadAgents(ctx, thread._id);
  return [
    { thread, specialist: null, state: await leadTurnState(ctx, thread) },
    ...agents
      .filter((agent) => isSpecialistAgent(agent, thread))
      .map((agent) => ({
        thread,
        specialist: agent,
        state: agent.turn ?? IDLE_STATE,
      })),
  ];
};

/**
 * Whether this queue is on a turn now or will start one by itself: a live
 * turn nobody stopped, a held message, or a scheduled retry. A turn whose
 * run died (past the watchdog, or from before a restart) is not: nothing
 * shows it as thinking or working.
 */
export const isBusyState = (state: OrchestratorState, now: number): boolean => {
  if (state.running && !isStaleState(state, now)) {
    return state.stopSeq === undefined || state.stopSeq !== state.turnSeq;
  }
  return state.heldSince !== undefined || state.retryAt !== undefined;
};

/**
 * Whether any orchestrator of the thread (the lead, or a specialist people
 * talk to) is busy (isBusyState): what shows Handoff thinking and the
 * composer's Stop.
 */
export const threadBusy = async (
  ctx: QueryCtx | MutationCtx,
  thread: Doc<"threads">
): Promise<boolean> => {
  const now = Date.now();
  return (await turnOwners(ctx, thread)).some((owner) =>
    isBusyState(owner.state, now)
  );
};

/** A queue whose failed turn gave up (escalated) with its events still waiting. */
const isGivenUp = (state: OrchestratorState): boolean =>
  !state.running &&
  state.pendingWakes > 0 &&
  state.heldSince === undefined &&
  state.retryAt === undefined;

/**
 * Whether a turn of the thread gave up with events still waiting (a
 * stalled model, a refused request): the chat offers Try again.
 */
export const threadGaveUp = async (
  ctx: QueryCtx | MutationCtx,
  thread: Doc<"threads">
): Promise<boolean> =>
  (await turnOwners(ctx, thread)).some((owner) => isGivenUp(owner.state));

/**
 * Try again: every queue that gave up (isGivenUp) starts its turn on the
 * events still waiting. Returns whether one started (or was held).
 */
export const retryGivenUpTurns = async (
  ctx: MutationCtx,
  thread: Doc<"threads">
): Promise<boolean> => {
  const now = Date.now();
  let started = false;
  for (const owner of await turnOwners(ctx, thread)) {
    if (!isGivenUp(owner.state)) {
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: few orchestrators per thread.
    const next = await startOrHold(ctx, owner, withoutRetry(owner.state), now);
    started ||= next !== "idle";
  }
  return started;
};

/** What `stopThreadTurns` did. */
export type StopTurnResult = "cancelled" | "idle" | "stopping";

/**
 * Stops one queue's turn: a live one is flagged (`stopSeq`; it polls
 * stopRequested and aborts its model request), a queued, held or
 * retry-scheduled one is dropped now.
 */
const stopOwnerTurn = async (
  ctx: MutationCtx,
  owner: TurnOwner
): Promise<StopTurnResult> => {
  const { state, thread } = owner;
  if (state.running && !isStaleState(state, Date.now())) {
    if (state.turnSeq !== undefined && state.stopSeq !== state.turnSeq) {
      await writeState(ctx, owner, { ...state, stopSeq: state.turnSeq });
    }
    return "stopping";
  }
  const queued =
    state.running ||
    state.heldSince !== undefined ||
    state.pendingWakes > 0 ||
    state.retryAt !== undefined;
  if (!queued) {
    return "idle";
  }
  await dropPendingEvents(ctx, thread._id, ownerKey(owner));
  const {
    retryAt: _retryAt,
    retryAttempt: _retryAttempt,
    retryKind: _retryKind,
    turnStartedAt: _turnStartedAt,
    ...rest
  } = unheld(state);
  await writeState(ctx, owner, { ...rest, running: false, pendingWakes: 0 });
  await settle(ctx, owner);
  return "cancelled";
};

/**
 * Stop (the composer's Stop button): every orchestrator of the thread stops
 * its turn (stopOwnerTurn), the lead's and any specialist's. "stopping"
 * when one was live (it writes its own "stopped" line as it ends).
 */
export const stopThreadTurns = async (
  ctx: MutationCtx,
  thread: Doc<"threads">
): Promise<StopTurnResult> => {
  const results: StopTurnResult[] = [];
  for (const owner of await turnOwners(ctx, thread)) {
    // biome-ignore lint/performance/noAwaitInLoops: few orchestrators per thread.
    results.push(await stopOwnerTurn(ctx, owner));
  }
  if (results.includes("stopping")) {
    return "stopping";
  }
  return results.includes("cancelled") ? "cancelled" : "idle";
};

/**
 * A thread was closed or parked: its orchestrators go quiet. With `dropWakes` (a
 * person or another thread closed it) every queue's pending events are
 * dropped and its holds lifted, so nothing starts a new turn. Each
 * orchestrator not mid-turn is settled now (status from the closed thread,
 * live row cleared); a running turn settles when it ends, and can't start
 * work again (threadOps.delegate refuses on a thread closed during the
 * turn, or on a parked one).
 */
export const quietOrchestrators = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  dropWakes: boolean
): Promise<void> => {
  const thread = await ctx.db.get("threads", threadId);
  if (!thread) {
    return;
  }
  for (const owner of await turnOwners(ctx, thread)) {
    if (dropWakes) {
      // biome-ignore lint/performance/noAwaitInLoops: few orchestrators per thread.
      await dropPendingEvents(ctx, threadId, ownerKey(owner));
    }
    if (owner.state.running) {
      continue;
    }
    if (dropWakes) {
      await writeState(ctx, owner, {
        ...unheld(owner.state),
        running: false,
        pendingWakes: 0,
      });
    }
    await settle(ctx, owner);
  }
};
