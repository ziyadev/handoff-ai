import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, env, internalMutation } from "./_generated/server";
import type { MarkModel } from "./marks/generate";
import { generateMark } from "./marks/generate";
import { checkSchema } from "./marks/schema";
import type { StoredMarkSpec } from "./marks/stored";
import { MARKS, markSpecValidator } from "./marks/stored";
import type { MarkSpec } from "./marks/types";
import { addMonthSpend } from "./orchestratorBudget";
import {
  supportsReasoningEffort,
  toOpenRouterSlug,
} from "./orchestratorModels";
import { requireMarkMaker } from "./teamAccess";
import { activeOrchestrators, activeRoles, findLead } from "./teamModel";
import { parseCompletion } from "./threadSummaries";

// "Generate" in the avatar picker: the workspace's model draws a mark as a
// JSON spec, the server checks it, asks for up to two repairs, and falls back
// to the built-in composer, so the caller always gets a mark that passes
// every rule. Nothing is stored here: the person accepts it and the agent's
// own save writes (and checks) it again.

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
/** Includes reasoning tokens; a mark itself is under 1,000. */
const MAX_TOKENS = 6000;
/** All rounds together. Past this the composer answers. */
const TOTAL_TIMEOUT_MS = 75_000;
const NAME_MAX = 64;
const DESCRIPTION_MAX = 1000;
/** Earlier tries a new one must differ from. */
const MAX_AVOID = 5;
const MAX_VARIANT = 100;

/** Checks the caller and says what to draw against. */
export const begin = internalMutation({
  args: {},
  returns: v.object({
    leadId: v.union(v.id("orchestrators"), v.null()),
    modelId: v.string(),
    /** Marks drawn for other agents of the workspace. */
    taken: v.array(markSpecValidator),
  }),
  handler: async (ctx) => {
    const { organizationId } = await requireMarkMaker(ctx);
    const [lead, orchestrators, roles] = await Promise.all([
      findLead(ctx, organizationId),
      activeOrchestrators(ctx, organizationId),
      activeRoles(ctx, organizationId),
    ]);
    const taken: StoredMarkSpec[] = [];
    for (const { mark } of [...orchestrators, ...roles]) {
      if (mark?.kind === "custom") {
        taken.push(mark.spec);
      }
    }
    return {
      leadId: lead?._id ?? null,
      modelId: toOpenRouterSlug(lead?.modelId),
      taken,
    };
  },
});

/** Books what the drawing cost to the lead's month. */
export const recordCost = internalMutation({
  args: { orchestratorId: v.id("orchestrators"), costUsd: v.number() },
  returns: v.null(),
  handler: async (ctx, { orchestratorId, costUsd }) => {
    await addMonthSpend(ctx, orchestratorId, costUsd);
    return null;
  },
});

interface Meter {
  costUsd: number;
}

/** The workspace's model on OpenRouter; throws when it can't answer. */
const openRouterModel = (
  apiKey: string,
  modelId: string,
  meter: Meter
): MarkModel => {
  const signal = AbortSignal.timeout(TOTAL_TIMEOUT_MS);
  const baseUrl = env.OPENROUTER_BASE_URL ?? OPENROUTER_BASE_URL;
  return async ({ messages, schema, system }) => {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "X-Title": "Handoff",
      },
      body: JSON.stringify({
        model: modelId,
        max_tokens: MAX_TOKENS,
        ...(supportsReasoningEffort(modelId) && {
          reasoning: { effort: "low" },
        }),
        response_format: {
          type: "json_schema",
          json_schema: { name: "mark", strict: false, schema },
        },
        usage: { include: true },
        messages: [{ role: "system", content: system }, ...messages],
      }),
      signal,
    });
    if (!response.ok) {
      throw new Error(`OpenRouter ${response.status}`);
    }
    const { costUsd, text } = parseCompletion(await response.json());
    meter.costUsd += costUsd;
    return text;
  };
};

const unreachable: MarkModel = () =>
  Promise.reject(new Error("No model is set up."));

interface Begun {
  leadId: Id<"orchestrators"> | null;
  modelId: string;
  taken: StoredMarkSpec[];
}

/** Draws a mark for an agent (`agent:manage`, rate limited). Stores nothing. */
export const generate = action({
  args: {
    name: v.string(),
    description: v.string(),
    /** 0 for the first try; "try again" counts up. */
    variant: v.number(),
    /** Earlier tries, so the next one looks different. */
    avoid: v.array(markSpecValidator),
  },
  returns: v.object({
    spec: markSpecValidator,
    /** `composer`: the model couldn't, so the built-in one drew it. */
    from: v.union(v.literal("model"), v.literal("composer")),
    /** Model answers checked: 1 = right first time. */
    rounds: v.number(),
  }),
  handler: async (ctx, { avoid, description, name, variant }) => {
    const begun: Begun = await ctx.runMutation(internal.agentMarks.begin, {});
    const apiKey = env.OPENROUTER_API_KEY;
    const meter: Meter = { costUsd: 0 };
    // From the client and quoted in the prompt: only well-formed, short ones.
    const earlier = avoid
      .slice(-MAX_AVOID)
      .filter((spec) => checkSchema(spec).length === 0);
    const { from, mark, rounds } = await generateMark(
      {
        name: name.trim().slice(0, NAME_MAX) || "Agent",
        description: description.trim().slice(0, DESCRIPTION_MAX),
        taken: [
          ...MARKS,
          ...(begun.taken as MarkSpec[]),
          ...(earlier as MarkSpec[]),
        ],
        variant: Math.min(MAX_VARIANT, Math.max(0, Math.floor(variant) || 0)),
      },
      apiKey ? openRouterModel(apiKey, begun.modelId, meter) : unreachable
    );
    if (begun.leadId && meter.costUsd > 0) {
      await ctx.runMutation(internal.agentMarks.recordCost, {
        orchestratorId: begun.leadId,
        costUsd: meter.costUsd,
      });
    }
    return { spec: mark as StoredMarkSpec, from, rounds };
  },
});
