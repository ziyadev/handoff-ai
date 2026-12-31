import type { Infer } from "convex/values";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx, QueryCtx } from "./_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { mentionsActivityOf } from "./mentionModel";
import { hasMentions } from "./mentions";
import type { TurnResult } from "./orchestratorAgent";
import type { TurnSetup } from "./orchestratorContext";
import type { TurnTools } from "./orchestratorMcp";
import { loadSetup, loadTurnTools, turnPaused } from "./orchestratorSetup";
import type { TurnEnd } from "./orchestratorWake";
import {
  endHold,
  endTurn,
  holdValidator,
  parkedTurnEventsQuery,
  pendingEventsQuery,
} from "./orchestratorWake";
import type { WakePayload } from "./threadModel";
import {
  isParkedThread,
  MAX_PENDING_EVENTS,
  threadStatusValidator,
  wakePayloadValidator,
} from "./threadModel";

// One turn per orchestrator agent of a thread at a time (orchestratorWake.ts
// schedules it; `agentKey` names a specialist, absent = the lead). `turn`
// reads `pendingEvents`, runs the model (orchestratorAgent.ts), then calls
// `finishTurn` with the ids of the events it handled. A failed turn keeps
// its events when it did nothing (retried after a backoff), or consumes
// them and tells the retry what it already did (orchestratorWake.ts).

const pendingEventValidator = v.object({
  _id: v.id("orchestratorEvents"),
  at: v.number(),
  kind: v.string(),
  text: v.string(),
  payload: v.optional(wakePayloadValidator),
  /** Files came with the message. */
  files: v.boolean(),
  /** The message @mentions apps (mentions.ts resolves them for the prompt). */
  mentions: v.boolean(),
});

const pendingEventsValidator = v.object({
  events: v.array(pendingEventValidator),
  /** What the turn's context must agree on (null = thread gone). */
  thread: v.union(
    v.object({ paused: v.boolean(), status: threadStatusValidator }),
    v.null()
  ),
});
type PendingEvents = Infer<typeof pendingEventsValidator>;

/** The message behind an event (payload `activityId`), if any. */
const messageOf = async (ctx: QueryCtx, payload: WakePayload | undefined) => {
  const id =
    typeof payload?.activityId === "string"
      ? ctx.db.normalizeId("threadActivities", payload.activityId)
      : null;
  return id ? await ctx.db.get("threadActivities", id) : null;
};

/** Whether files came with the message behind an event. */
const hasFiles = async (
  ctx: QueryCtx,
  payload: WakePayload | undefined
): Promise<boolean> => {
  const id =
    typeof payload?.activityId === "string"
      ? ctx.db.normalizeId("threadActivities", payload.activityId)
      : null;
  return (
    id !== null &&
    (await ctx.db
      .query("threadAttachments")
      .withIndex("by_activityId", (q) => q.eq("activityId", id))
      .first()) !== null
  );
};

/**
 * Unconsumed events for one orchestrator's queue, oldest first (max 50).
 * On a thread parked in Backlog the lead's turn is a parked turn: it reads
 * only the human messages (PARKED_TURN_KINDS); the rest stays queued until
 * the thread leaves Backlog.
 */
const readPending = async (
  ctx: QueryCtx,
  threadId: Id<"threads">,
  agentKey: string | undefined
): Promise<PendingEvents> => {
  const thread = await ctx.db.get("threads", threadId);
  const parked =
    agentKey === undefined && thread !== null && isParkedThread(thread);
  // Read by kind while parked: queued reports can't crowd them out.
  const rows = parked
    ? await parkedTurnEventsQuery(ctx, threadId, MAX_PENDING_EVENTS)
    : await pendingEventsQuery(ctx, threadId, agentKey, MAX_PENDING_EVENTS);
  const events = await Promise.all(
    rows.map(async ({ _id, at, kind, text, payload }) => ({
      _id,
      at,
      kind,
      text,
      payload,
      files: await hasFiles(ctx, payload),
      mentions: hasMentions(
        await messageOf(ctx, {
          activityId: mentionsActivityOf(payload) ?? null,
        })
      ),
    }))
  );
  return {
    events,
    thread: thread && {
      status: thread.status,
      paused: await turnPaused(ctx, thread, agentKey),
    },
  };
};

export const pendingEvents = internalQuery({
  args: { threadId: v.id("threads"), agentKey: v.optional(v.string()) },
  returns: pendingEventsValidator,
  handler: async (ctx, { threadId, agentKey }) =>
    await readPending(ctx, threadId, agentKey),
});

/**
 * Ends a hold for the action that waited for it (`heldTurn`): starts the
 * turn and hands over its events in one step. Null when there is nothing to
 * play (a newer message, still typing, already started).
 */
export const claimHeldTurn = internalMutation({
  args: holdValidator,
  returns: v.union(
    v.object({ pending: pendingEventsValidator, turnSeq: v.number() }),
    v.null()
  ),
  handler: async (ctx, hold) => {
    const turnSeq = await endHold(ctx, hold, { inline: true });
    return turnSeq === null
      ? null
      : {
          pending: await readPending(ctx, hold.threadId, hold.agentKey),
          turnSeq,
        };
  },
});

const failureValidator = v.object({ kind: v.string() });

/**
 * Ends turn `turnSeq`: consumes `consumedIds`; starts the next turn when
 * events are still pending (arrived mid-turn), else the orchestrator goes
 * idle. `retry` / `blocked`: the turn failed (retried after a backoff, or
 * escalated); `interrupted`: it acted before failing (orchestratorWake.endTurn).
 */
export const finishTurn = internalMutation({
  args: {
    threadId: v.id("threads"),
    turnSeq: v.number(),
    consumedIds: v.array(v.id("orchestratorEvents")),
    agentKey: v.optional(v.string()),
    retry: v.optional(failureValidator),
    blocked: v.optional(failureValidator),
    interrupted: v.optional(v.array(v.string())),
    /** Cut off by its own limits mid-work: the next turn goes on at once. */
    continued: v.optional(v.boolean()),
  },
  returns: v.union(
    v.literal("idle"),
    v.literal("rescheduled"),
    v.literal("stale"),
    v.literal("retry"),
    v.literal("escalated")
  ),
  handler: async (
    ctx,
    {
      threadId,
      turnSeq,
      consumedIds,
      agentKey,
      retry,
      blocked,
      interrupted,
      continued,
    }
  ) =>
    await endTurn(ctx, threadId, turnSeq, consumedIds, agentKey, {
      ...(retry ? { retry } : {}),
      ...(blocked ? { blocked } : {}),
      ...(interrupted ? { interrupted } : {}),
      ...(continued ? { continued } : {}),
    }),
});

/**
 * How a turn's result ends it: a done turn consumes every event; a failed
 * one that did nothing keeps them for the retry (or the person, when
 * blocked); a failed one that acted consumes them and is told what it did.
 */
export const turnEndFor = (
  result: TurnResult,
  eventIds: readonly Id<"orchestratorEvents">[]
): TurnEnd & { consumedIds: Id<"orchestratorEvents">[] } => {
  const kind = result.errorKind ?? "internal";
  if (result.outcome === "blocked") {
    return { consumedIds: [], blocked: { kind } };
  }
  if (result.outcome === "retry") {
    return result.acted
      ? {
          consumedIds: [...eventIds],
          retry: { kind },
          interrupted: result.actedTools,
        }
      : { consumedIds: [], retry: { kind } };
  }
  return result.continued
    ? { consumedIds: [...eventIds], continued: true }
    : { consumedIds: [...eventIds] };
};

/**
 * The turn's context, loaded again when the thread moved between its read
 * and the events' (parked, started, paused): the two run in parallel, and
 * the events, the parked toolset and the pause must come from one state.
 */
const currentSetup = async (
  loading: Promise<TurnSetup | null>,
  thread: PendingEvents["thread"],
  reload: () => Promise<TurnSetup | null>
): Promise<TurnSetup | null> => {
  const setup = await loading;
  const agrees =
    setup === null ||
    (setup.context.thread.status === thread?.status &&
      setup.orchestratorPaused === thread.paused);
  return agrees ? setup : await reload();
};

interface Loading {
  /** The agent, its tools and the model SDK: most of what a turn has to load. */
  agent: Promise<typeof import("./orchestratorAgent")>;
  granted: Promise<TurnTools>;
  setup: Promise<TurnSetup | null>;
}

/** What the turn runs on, on its way: a failed load is handled where the turn awaits it. */
const startLoading = (
  ctx: ActionCtx,
  threadId: Id<"threads">,
  agentKey: string | undefined
): Loading => {
  const setup = loadSetup(ctx, threadId, agentKey);
  const granted = loadTurnTools(ctx, threadId, agentKey);
  // After the reads went out, so they don't wait for it.
  const agent = import("./orchestratorAgent");
  agent.catch(() => undefined);
  setup.catch(() => undefined);
  granted.catch(() => undefined);
  return { agent, granted, setup };
};

/** Why a turn threw; "internal" when the agent itself couldn't be loaded. */
const causeOf = async (agent: Loading["agent"], error: unknown) => {
  try {
    const { causeOfThrown } = await agent;
    return causeOfThrown(error);
  } catch {
    return "internal";
  }
};

interface TurnRef {
  agentKey?: string;
  threadId: Id<"threads">;
  turnSeq: number;
}

/**
 * Runs the model on the pending events (orchestratorAgent.ts) and always
 * finishes the turn, also on failure, so it doesn't stay "running" until the
 * watchdog. A throw is a failed turn that may have acted.
 */
const playTurn = async (
  ctx: ActionCtx,
  { agentKey, threadId, turnSeq }: TurnRef,
  { events, thread }: PendingEvents,
  loading: Loading
) => {
  let result: TurnResult = {
    outcome: "done",
    acted: false,
    actedTools: [],
  };
  try {
    if (events.length > 0) {
      const { runOrchestratorTurn } = await loading.agent;
      result = await runOrchestratorTurn(ctx, threadId, events, {
        agentKey,
        turnSeq,
        granted: loading.granted,
        setup: currentSetup(loading.setup, thread, () =>
          loadSetup(ctx, threadId, agentKey)
        ),
      });
    }
  } catch (error) {
    console.error(
      `orchestrator turn ${turnSeq}${agentKey ? ` (@${agentKey})` : ""} failed: ${error instanceof Error ? error.message : String(error)}`
    );
    result = {
      outcome: "retry",
      errorKind: await causeOf(loading.agent, error),
      acted: true,
      actedTools: [],
    };
  } finally {
    const end = turnEndFor(
      result,
      events.map((event) => event._id)
    );
    const { interrupted, ...rest } = end;
    await ctx.runMutation(internal.orchestratorRuntime.finishTurn, {
      threadId,
      turnSeq,
      agentKey,
      ...rest,
      ...(interrupted ? { interrupted: [...interrupted] } : {}),
    });
  }
};

/** One orchestrator turn: the lead's, or the specialist's `agentKey`. */
export const turn = internalAction({
  args: {
    threadId: v.id("threads"),
    turnSeq: v.number(),
    agentKey: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, ref) => {
    // Loaded while the events are read: people wait for the turn to start.
    const loading = startLoading(ctx, ref.threadId, ref.agentKey);
    const pending: PendingEvents = await ctx.runQuery(
      internal.orchestratorRuntime.pendingEvents,
      { threadId: ref.threadId, agentKey: ref.agentKey }
    );
    await playTurn(ctx, ref, pending, loading);
    return null;
  },
});

/**
 * Plays the turn a person's message is held for (orchestratorWake.ts
 * `startOrHold`). It starts before the hold is due and reads the thread
 * while it waits; a message sent meanwhile replaces the hold, and with it
 * this action and what it read.
 */
export const heldTurn = internalAction({
  args: { ...holdValidator, dueAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { dueAt, ...hold }) => {
    // Replaced already (a later message, a turn): load nothing.
    if (!(await ctx.runQuery(internal.orchestratorWake.holdIsCurrent, hold))) {
      return null;
    }
    const loading = startLoading(ctx, hold.threadId, hold.agentKey);
    const wait = dueAt - Date.now();
    if (wait > 0) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, wait);
      });
    }
    const claimed: { pending: PendingEvents; turnSeq: number } | null =
      await ctx.runMutation(internal.orchestratorRuntime.claimHeldTurn, hold);
    if (claimed) {
      const { threadId, agentKey } = hold;
      await playTurn(
        ctx,
        { threadId, turnSeq: claimed.turnSeq, agentKey },
        claimed.pending,
        loading
      );
      return null;
    }
    // Someone else took the turn: let the early reads finish rather than
    // leave them dangling (Convex warns and may drop them).
    await Promise.allSettled([loading.setup, loading.granted]);
    return null;
  },
});
