import type { MessageDoc } from "@convex-dev/agent";
import { fetchContextWithPrompt } from "@convex-dev/agent";
import type { ToolSet } from "ai";
import type { FunctionArgs } from "convex/server";
import type { Infer } from "convex/values";
import { v } from "convex/values";
import { z } from "zod";
import { components, internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { internalAction, internalMutation, query } from "./_generated/server";
import { contextBreakdownValidator } from "./contextBreakdown";
import { historyBudget, PI_CHARS_PER_TOKEN } from "./contextCompaction";
import { isGatewayMode } from "./llmGateway";
import type { TurnSetup } from "./orchestratorContext";
import type { HistoryStats } from "./orchestratorHistory";
import {
  createHistoryContextHandler,
  messagesChars,
  orchestratorTurnStatFields,
  RECENT_MESSAGES,
  sanitizeMessage,
  TURN_STATS_KEEP,
} from "./orchestratorHistory";
import { buildMcpTools } from "./orchestratorMcp";
import { buildMergeTools } from "./orchestratorMerge";
import { ORCHESTRATOR_MODELS } from "./orchestratorModels";
import { modelContextWindow } from "./orchestratorOutputCap";
import {
  buildInstructions,
  formatEvents,
  ORCHESTRATOR_INSTRUCTIONS,
  SPECIALIST_INSTRUCTIONS,
  turnStateMessage,
} from "./orchestratorPrompt";
import { loadTurnTools } from "./orchestratorSetup";
import { buildOrchestratorTools, newTurnState } from "./orchestratorTools";
import { ownsThread, threadReader } from "./threadAccess";

// Orchestrator cost observability and upkeep (orchestratorHistory.ts):
// `record` keeps the last TURN_STATS_KEEP turns' usage per thread;
// `previewPrompt` measures what a turn would send without calling the model;
// `compactAgentThread` shrinks stored agent-thread messages poisoned by a
// degenerate model output. The last two are run by hand:
// `bunx convex run orchestratorStats:previewPrompt '{"threadId":"..."}'`.

/** Records one turn's usage and drops the thread's older rows. */
export const record = internalMutation({
  args: orchestratorTurnStatFields,
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.insert("orchestratorTurnStats", args);
    const rows = await ctx.db
      .query("orchestratorTurnStats")
      .withIndex("by_threadId_and_at", (q) => q.eq("threadId", args.threadId))
      .order("desc")
      .take(TURN_STATS_KEEP + 5);
    await Promise.all(
      rows
        .slice(TURN_STATS_KEEP)
        .map((row) => ctx.db.delete("orchestratorTurnStats", row._id))
    );
    return null;
  },
});

const CHARS_PER_TOKEN = 4;

/** Stat rows looked at for the lead's latest turn (specialists share the table). */
const CONTEXT_SCAN = 10;

const contextUsageValidator = v.object({
  /** History chars sent on the lead's latest turn (after trimming). */
  historyChars: v.number(),
  /** The cap history is trimmed to (oldest turns dropped first). */
  historyBudget: v.number(),
  historyMessages: v.number(),
  /** Real input tokens of that turn's largest step (provider usage). */
  inputTokens: v.number(),
  modelId: v.string(),
  modelLabel: v.string(),
  at: v.number(),
  /**
   * What that turn's last model request carried, by kind; null for turns
   * recorded before it was measured.
   */
  breakdown: v.union(contextBreakdownValidator, v.null()),
});

/**
 * The thread lead's context on its latest recorded turn, for the composer's
 * context ring: how much of the history budget it used (past the budget
 * the oldest turns are left out), the turn's real input tokens and what its
 * last request carried, by kind (contextBreakdown.ts). Null when
 * the thread isn't readable or no turn ran yet.
 */
export const contextUsage = query({
  args: { threadId: v.id("threads") },
  returns: v.union(contextUsageValidator, v.null()),
  handler: async (ctx, { threadId }) => {
    const actor = await threadReader(ctx);
    if (!(await ownsThread(ctx, actor, threadId))) {
      return null;
    }
    const rows = await ctx.db
      .query("orchestratorTurnStats")
      .withIndex("by_threadId_and_at", (q) => q.eq("threadId", threadId))
      .order("desc")
      .take(CONTEXT_SCAN);
    const latest = rows.find(
      (row) => row.agentKey === undefined && row.maxStepInputTokens > 0
    );
    if (!latest) {
      return null;
    }
    return {
      historyChars: latest.historyChars,
      // The model's history threshold (contextCompaction.ts), in chars:
      // past it the older turns are summarized.
      historyBudget: Math.round(
        historyBudget(modelContextWindow(latest.modelId, isGatewayMode()))
          .threshold * PI_CHARS_PER_TOKEN
      ),
      historyMessages: latest.historyMessages,
      inputTokens: latest.maxStepInputTokens,
      modelId: latest.modelId,
      modelLabel:
        ORCHESTRATOR_MODELS.find((model) => model.id === latest.modelId)
          ?.label ?? latest.modelId,
      at: latest.at,
      breakdown: latest.context ?? null,
    };
  },
});

/** The previous history window (before orchestratorHistory.ts). */
const LEGACY_RECENT_MESSAGES = 40;

const sizeValidator = v.object({ count: v.number(), chars: v.number() });

const previewResult = v.object({
  agentThreadId: v.union(v.string(), v.null()),
  /** The system prompt (static per orchestrator), split by part. */
  system: v.object({
    chars: v.number(),
    instructionsChars: v.number(),
    profileChars: v.number(),
    mcpInstructionsChars: v.number(),
  }),
  /** Tool definitions sent with every step (name + description + schema). */
  tools: v.object({
    builtin: sizeValidator,
    mcp: sizeValidator,
    largestMcp: v.array(v.object({ name: v.string(), chars: v.number() })),
  }),
  /** The per-turn thread state message (not stored). */
  stateChars: v.number(),
  before: v.object({ messages: v.number(), chars: v.number() }),
  after: v.object({ messages: v.number(), chars: v.number() }),
  /** chars / 4 of system + tools (identical every turn: cacheable). */
  approxStaticTokens: v.number(),
  approxTokensBefore: v.number(),
  approxTokensAfter: v.number(),
});

const LARGEST_MCP = 5;

/** A tool's input schema as JSON Schema (zod or AI SDK `jsonSchema`). */
const schemaJson = (schema: unknown): unknown => {
  if (typeof schema === "object" && schema !== null) {
    if ("_zod" in schema) {
      return z.toJSONSchema(schema as z.ZodType, { io: "input" });
    }
    if ("jsonSchema" in schema) {
      return (schema as { jsonSchema: unknown }).jsonSchema;
    }
  }
  return {};
};

/** Chars of each tool's definition as sent (name, description, schema). */
const toolSizes = (tools: ToolSet): { chars: number; name: string }[] =>
  Object.entries(tools).map(([name, tool]) => ({
    name,
    chars:
      name.length +
      (tool.description?.length ?? 0) +
      JSON.stringify(schemaJson(tool.inputSchema)).length,
  }));

const sum = (sizes: readonly { chars: number }[]) =>
  sizes.reduce((total, size) => total + size.chars, 0);

/**
 * Dry run of a turn's first-step prompt for a thread's orchestrator (no model
 * call, nothing saved): the static part (system prompt + tool definitions),
 * the per-turn state, and history as it was sent before (last 40, verbatim)
 * and as it is sent now (sanitized, budgeted). Token counts are chars / 4.
 */
export const previewPrompt = internalAction({
  args: { threadId: v.id("threads"), agentKey: v.optional(v.string()) },
  returns: previewResult,
  handler: async (
    ctx,
    { threadId, agentKey }
  ): Promise<Infer<typeof previewResult>> => {
    const setup: TurnSetup | null = await ctx.runQuery(
      internal.orchestratorContext.load,
      {
        threadId,
        now: Date.now(),
        agentKey,
      }
    );
    const turn = newTurnState();
    const bridge = {
      threadId,
      agentKey: setup?.specialistKey,
      turn,
      report: () => undefined,
    };
    const mcp = await buildMcpTools(
      ctx,
      bridge,
      loadTurnTools(ctx, threadId, setup?.specialistKey)
    );
    const builtin = toolSizes({
      ...buildOrchestratorTools(ctx, {
        threadId,
        agentKey: setup?.specialistKey,
        turn,
        describeState: () => Promise.resolve(""),
      }),
      ...buildMergeTools(ctx, bridge),
    });
    const mcpSizes = toolSizes(mcp.tools).sort((a, b) => b.chars - a.chars);
    const base = setup?.context.specialist
      ? SPECIALIST_INSTRUCTIONS
      : ORCHESTRATOR_INSTRUCTIONS;
    const instructions = setup ? buildInstructions(setup.context) : "";
    const systemChars = instructions.length + mcp.instructions.length;
    const stateChars = setup ? turnStateMessage(setup.context).length : 0;
    const agentThreadId: string | null = setup?.agentThreadId ?? null;
    const prompt = formatEvents([], Date.now());
    const fetch = async (recentMessages: number, sanitize: boolean) => {
      if (!agentThreadId) {
        return [];
      }
      const stats: HistoryStats = {
        historyChars: 0,
        historyMessages: 0,
        trimmedChars: 0,
      };
      const { messages } = await fetchContextWithPrompt(ctx, components.agent, {
        prompt,
        messages: undefined,
        promptMessageId: undefined,
        userId: undefined,
        threadId: agentThreadId,
        contextOptions: { recentMessages },
        contextHandler: sanitize
          ? createHistoryContextHandler(stats)
          : undefined,
      });
      return messages;
    };
    const before = await fetch(LEGACY_RECENT_MESSAGES, false);
    const after = await fetch(RECENT_MESSAGES, true);
    const beforeChars = messagesChars(before);
    const afterChars = messagesChars(after);
    const staticChars = systemChars + sum(builtin) + sum(mcpSizes);
    return {
      agentThreadId,
      system: {
        chars: systemChars,
        instructionsChars: setup ? base.length : 0,
        profileChars: setup ? instructions.length - base.length : 0,
        mcpInstructionsChars: mcp.instructions.length,
      },
      tools: {
        builtin: { count: builtin.length, chars: sum(builtin) },
        mcp: { count: mcpSizes.length, chars: sum(mcpSizes) },
        largestMcp: mcpSizes.slice(0, LARGEST_MCP),
      },
      stateChars,
      before: { messages: before.length, chars: beforeChars },
      after: { messages: after.length, chars: afterChars },
      approxStaticTokens: Math.round(staticChars / CHARS_PER_TOKEN),
      approxTokensBefore: Math.round(
        (staticChars + stateChars + beforeChars) / CHARS_PER_TOKEN
      ),
      approxTokensAfter: Math.round(
        (staticChars + stateChars + afterChars) / CHARS_PER_TOKEN
      ),
    };
  },
});

const COMPACT_PAGE = 50;
const COMPACT_MAX_PAGES = 20;

type UpdatePatch = FunctionArgs<
  typeof components.agent.messages.updateMessage
>["patch"];

interface MessagePage {
  continueCursor: string;
  isDone: boolean;
  page: MessageDoc[];
}

const listPage = async (
  ctx: ActionCtx,
  threadId: string,
  cursor: string | null
): Promise<MessagePage> =>
  await ctx.runQuery(components.agent.messages.listMessagesByThreadId, {
    threadId,
    order: "desc",
    paginationOpts: { numItems: COMPACT_PAGE, cursor },
  });

/**
 * Rewrites an agent thread's stored messages the way they are replayed:
 * tool-call inputs and results clipped, invalid-input echoes shortened,
 * reasoning parts and `reasoning_details` removed from `message` (the
 * message's own `reasoning` field is left for debugging). Idempotent;
 * `dryRun` only reports. Returns the messages changed and chars saved.
 */
export const compactAgentThread = internalAction({
  args: { agentThreadId: v.string(), dryRun: v.optional(v.boolean()) },
  returns: v.object({
    scanned: v.number(),
    changed: v.number(),
    charsBefore: v.number(),
    charsAfter: v.number(),
  }),
  handler: async (ctx, { agentThreadId, dryRun }) => {
    let cursor: string | null = null;
    const totals = { scanned: 0, changed: 0, charsBefore: 0, charsAfter: 0 };
    for (let page = 0; page < COMPACT_MAX_PAGES; page += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: pages are sequential.
      const result = await listPage(ctx, agentThreadId, cursor);
      for (const doc of result.page) {
        totals.scanned += 1;
        if (!doc.message) {
          continue;
        }
        const next = sanitizeMessage(doc.message, { dropReasoning: true });
        const before = messagesChars([doc.message]);
        const after = next ? messagesChars([next]) : before;
        totals.charsBefore += before;
        totals.charsAfter += after;
        if (!next || after === before) {
          continue;
        }
        totals.changed += 1;
        if (!dryRun) {
          // biome-ignore lint/performance/noAwaitInLoops: a few poisoned messages.
          await ctx.runMutation(components.agent.messages.updateMessage, {
            messageId: doc._id,
            patch: { message: next } as UpdatePatch,
          });
        }
      }
      if (result.isDone) {
        break;
      }
      cursor = result.continueCursor;
    }
    return totals;
  },
});
