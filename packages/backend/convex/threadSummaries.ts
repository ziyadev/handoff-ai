import { v } from "convex/values";
import { internal } from "./_generated/api";
import { env, internalAction, internalMutation } from "./_generated/server";
import { wakeOwner } from "./orchestratorWake";
import {
  addCost,
  findAgent,
  insertActivity,
  markSessionReported,
  sessionAgent,
  setAgentStatus,
} from "./threadCore";
import {
  clampSummary,
  clipLine,
  factValidator,
  UPDATE_SUMMARY_MAX,
} from "./threadModel";
import { afterCost } from "./threadOps";

// Worker `update` card summaries (docs/threads-runtime-design.md, "Talking
// like humans"). sessions.finishTurn does not post the card itself: it marks
// the worker "Wrapping up…" and schedules `summarizeAndPostUpdate`, which asks
// a cheap OpenRouter model for one or two plain sentences that lead with the
// result (bounded by TIMEOUT_MS), falls back to the clamped first sentences
// on no key / error / timeout / empty answer, then `postUpdate` inserts the
// card once. A posted card is never rewritten. The call's cost is the
// worker's: added to the thread and the worker's agent row, and counted
// (threadOps.afterCost) toward the month of the orchestrator that delegated it.

export const SUMMARY_MODEL = "z-ai/glm-5.3-flash";
const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
// Includes the (mandatory) reasoning tokens, so leave room past the 200-char answer.
const MAX_TOKENS = 800;
const TIMEOUT_MS = 8000;
export const WRAPPING_UP = "Wrapping up…";
const ACTIVITY_MAX = 120;

const SYSTEM_PROMPT = `You write the one-line status a coding agent shows its team after a turn. Rewrite the agent's final note as one or two plain sentences, at most ${UPDATE_SUMMARY_MAX} characters. Lead with the finding or the result (what it found, fixed or concluded), then anything left to do. Never start with what it didn't do (no commits, read-only, couldn't access...). Keep (or add) backticks around code identifiers: file paths, function names, commands, branch names. No other markdown, no lists, no quotes, no preamble. Answer with the sentences only.`;

const FENCE = /```[\s\S]*?```/gu;
// Keeps backticks and underscores (code chips, `chunk_size`); drops headings,
// quote markers and bold/italic asterisks.
const HEADING_OR_QUOTE = /^\s*(?:#{1,6}|>)+\s*/gmu;
const EMPHASIS = /\*+/gu;
const LEADING_BULLET = /^\s*(?:[-*+•]|\d+[.)])\s+/gmu;
const LEADING_LABEL = /^\s*(?:summary|status|update|result)\s*:\s*/iu;
const WRAPPING_QUOTES = /^["'“”]+|["'“”]+$/gu;

/** The model's answer as a card summary: <= 200 chars ("" = unusable). */
export const cleanSummary = (raw: string): string => {
  const plain = raw
    .replace(FENCE, " ")
    .replace(HEADING_OR_QUOTE, "")
    .replace(LEADING_BULLET, "")
    .replace(EMPHASIS, "")
    .replace(LEADING_LABEL, "")
    .trim()
    .replace(WRAPPING_QUOTES, "")
    .trim();
  return plain ? clampSummary(plain, UPDATE_SUMMARY_MAX) : "";
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The assistant text and billed cost from an OpenRouter chat response. */
export const parseCompletion = (
  body: unknown
): { costUsd: number; text: string } => {
  if (!isRecord(body)) {
    return { text: "", costUsd: 0 };
  }
  const choice = Array.isArray(body.choices) ? body.choices[0] : undefined;
  const message =
    isRecord(choice) && isRecord(choice.message) ? choice.message : null;
  const text =
    message && typeof message.content === "string" ? message.content : "";
  const usage = isRecord(body.usage) ? body.usage : null;
  const cost =
    usage && typeof usage.cost === "number" && Number.isFinite(usage.cost)
      ? usage.cost
      : 0;
  return { text, costUsd: cost };
};

/**
 * Text -> summary with SUMMARY_MODEL. Pure apart from the network call and
 * never throws: "" (and no cost) on a missing key, error, timeout or empty
 * answer, so callers fall back to the clamp.
 */
export const summarizeText = async (
  text: string
): Promise<{ costUsd: number; summary: string }> => {
  const apiKey = env.OPENROUTER_API_KEY;
  if (!(apiKey && text.trim())) {
    return { summary: "", costUsd: 0 };
  }
  try {
    const baseUrl = env.OPENROUTER_BASE_URL ?? OPENROUTER_BASE_URL;
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "X-Title": "Handoff",
      },
      body: JSON.stringify({
        model: SUMMARY_MODEL,
        max_tokens: MAX_TOKENS,
        temperature: 0.2,
        // GLM 5.3 Flash rejects `enabled: false` ("Reasoning is mandatory").
        reasoning: { effort: "low" },
        usage: { include: true },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: text },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      console.warn(
        `update summary: OpenRouter ${response.status} ${(await response.text()).slice(0, 200)}`
      );
      return { summary: "", costUsd: 0 };
    }
    const completion = parseCompletion(await response.json());
    return {
      summary: cleanSummary(completion.text),
      costUsd: completion.costUsd,
    };
  } catch (error) {
    console.warn(
      `update summary failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return { summary: "", costUsd: 0 };
  }
};

/** Prefix of a turn's update card when its commits didn't reach GitHub. */
export const NOT_PUSHED_PREFIX = "(not pushed) ";

/** A card summary marked as not pushed (once, within the card's length). */
export const notPushedSummary = (summary: string): string =>
  summary.startsWith(NOT_PUSHED_PREFIX)
    ? summary
    : clampSummary(`${NOT_PUSHED_PREFIX}${summary}`, UPDATE_SUMMARY_MAX);

const postFields = {
  sessionId: v.id("sessions"),
  /** The turn-finished time: the card's `at` and its idempotency key. */
  at: v.number(),
  facts: v.optional(v.array(factValidator)),
  /** The turn's commits didn't reach GitHub: the card says "(not pushed)". */
  notPushed: v.optional(v.boolean()),
  /** An agent-driven turn: the worker finishes and the orchestrator wakes. */
  wake: v.optional(
    v.object({
      branch: v.optional(v.string()),
      pushed: v.boolean(),
      filesChanged: v.optional(v.number()),
    })
  ),
};

/**
 * Posts a turn's `update` card once (keyed by session + `at`), then does what
 * followed the insert: summary cost, worker status, orchestrator wake.
 */
export const postUpdate = internalMutation({
  args: { ...postFields, summary: v.string(), costUsd: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const session = await ctx.db.get("sessions", args.sessionId);
    const thread = session && (await ctx.db.get("threads", session.threadId));
    if (!(session && thread)) {
      return null;
    }
    const posted = await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", thread._id).eq("type", "update").eq("at", args.at)
      )
      .take(20);
    if (
      posted.some(
        (row) => row.type === "update" && row.sessionId === session._id
      )
    ) {
      return null;
    }
    const said = args.summary.trim() || "Finished its turn.";
    const summary = args.notPushed ? notPushedSummary(said) : said;
    // By key, not sessionAgent: a newer session of the same worker still
    // books this turn's summary to the orchestrator that delegated it.
    const worker = await findAgent(ctx, thread._id, session.agentKey);
    await addCost(ctx, thread, args.costUsd, { agent: worker });
    const fresh = (await ctx.db.get("threads", thread._id)) ?? thread;
    await insertActivity(
      ctx,
      fresh,
      {
        type: "update",
        authorKey: session.agentKey,
        authorId: session.agentKey,
        summary,
        ...(args.facts && args.facts.length > 0 ? { facts: args.facts } : {}),
        sessionId: session._id,
      },
      { at: args.at }
    );
    await markSessionReported(ctx, session, args.at);
    // Budget upkeep after the card, so its notices follow it in the thread.
    await afterCost(ctx, {
      thread,
      agent: worker,
      deltaUsd: args.costUsd,
      threadCostBefore: thread.costUsd,
    });
    if (!args.wake) {
      return null;
    }
    // Only finish the worker if nothing newer (another turn, a stop) took
    // over its live line while the summary was being written.
    const agent = await sessionAgent(ctx, session);
    if (agent?.status === "working" && agent.activity === WRAPPING_UP) {
      await setAgentStatus(ctx, agent, "done", clipLine(summary, ACTIVITY_MAX));
    }
    await wakeOwner(ctx, thread._id, session.agentKey, {
      kind: "worker-finished",
      text: `@${session.agentKey} finished a turn: ${clipLine(summary, 1500)}`,
      payload: {
        sessionId: session._id,
        agentKey: session.agentKey,
        branch: args.wake.branch ?? null,
        pushed: args.wake.pushed,
        filesChanged: args.wake.filesChanged ?? null,
      },
    });
    return null;
  },
});

/**
 * Summarizes a worker's final text (clamped `fallback` if that yields
 * nothing), then posts the update card.
 */
export const summarizeAndPostUpdate = internalAction({
  args: { ...postFields, text: v.string(), fallback: v.string() },
  returns: v.null(),
  handler: async (ctx, { text, fallback, ...post }) => {
    let summarized = { summary: "", costUsd: 0 };
    try {
      summarized = await summarizeText(text);
    } catch (error) {
      // The card goes out with the fallback whatever the model call did.
      console.warn(
        `update summary threw: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    const { summary, costUsd } = summarized;
    await ctx.runMutation(internal.threadSummaries.postUpdate, {
      ...post,
      summary: summary || fallback,
      costUsd,
    });
    return null;
  },
});
