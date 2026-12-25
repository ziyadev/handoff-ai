import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, internalMutation } from "./_generated/server";
import type { ModelEndpoint } from "./llmGateway";
import { modelEndpoint, parseCompletion } from "./llmGateway";
import type { MarkModel } from "./marks/generate";
import { generateMark } from "./marks/generate";
import { checkSchema } from "./marks/schema";
import type { StoredMarkSpec } from "./marks/stored";
import { MARKS, markSpecValidator } from "./marks/stored";
import type { MarkSpec } from "./marks/types";
import { addMonthSpend } from "./orchestratorBudget";
import { supportsReasoningEffort, toModelSlug } from "./orchestratorModels";
import { requireMarkMaker } from "./teamAccess";
import { activeOrchestrators, activeRoles, findLead } from "./teamModel";

// "Generate" in the avatar picker: the workspace's model draws a mark as a
// JSON spec, the server checks it, asks for up to two repairs, and falls back
// to the built-in composer, so the caller always gets a mark that passes
// every rule. Nothing is stored here: the person accepts it and the agent's
// own save writes (and checks) it again.

/** Includes reasoning tokens; a mark itself is under 1,000. */
const MAX_TOKENS = 6000;
/** One answer. A slower one is dropped and the composer answers. */
const ROUND_TIMEOUT_MS = 50_000;
/** All rounds together. Past this the composer answers. */
const TOTAL_TIMEOUT_MS = 75_000;
const HTTP_UNAUTHORIZED = 401;

/** The local gateway has no Claude / ChatGPT login to draw with. */
export const NO_LOGIN_MESSAGE =
  "No AI subscription is signed in on this computer. Sign in to Claude or ChatGPT under Settings > AI subscription, then try again.";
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
      modelId: toModelSlug(lead?.modelId),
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

/**
 * Rejects after `ms`, aborting `controller`, so a model that never answers
 * can't hold the action (and the person's spinner) past the deadline even
 * when the runtime's fetch ignores the abort.
 */
const timeLimit = (ms: number, controller: AbortController) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("The model took too long."));
    }, ms);
  });
  // Never unhandled: every await below races it.
  expired.catch(() => undefined);
  return { expired, clear: () => clearTimeout(timer) };
};

/**
 * The workspace's model, the orchestrator's own (on the desktop app: the
 * local gateway with the computer's Claude / ChatGPT login). Throws when it
 * can't answer; a ConvexError (no login on the desktop) goes to the person
 * instead of the composer.
 */
const workspaceModel = (
  endpoint: ModelEndpoint,
  modelId: string,
  meter: Meter
): MarkModel => {
  const deadline = Date.now() + TOTAL_TIMEOUT_MS;
  return async ({ messages, schema, system }) => {
    const left = deadline - Date.now();
    if (left <= 0) {
      throw new Error("Out of time.");
    }
    const controller = new AbortController();
    const limit = timeLimit(Math.min(ROUND_TIMEOUT_MS, left), controller);
    try {
      const response = await Promise.race([
        fetch(`${endpoint.baseURL}/chat/completions`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${endpoint.apiKey}`,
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
          signal: controller.signal,
        }),
        limit.expired,
      ]);
      if (
        endpoint.mode === "gateway" &&
        response.status === HTTP_UNAUTHORIZED
      ) {
        throw new ConvexError({ code: "no_login", message: NO_LOGIN_MESSAGE });
      }
      if (!response.ok) {
        throw new Error(`Model ${response.status}`);
      }
      const body: unknown = await Promise.race([
        response.json(),
        limit.expired,
      ]);
      const { costUsd, text } = parseCompletion(body);
      meter.costUsd += costUsd;
      return text;
    } finally {
      limit.clear();
    }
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
    const endpoint = modelEndpoint();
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
      endpoint ? workspaceModel(endpoint, begun.modelId, meter) : unreachable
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
