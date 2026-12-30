import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { action, internalMutation, internalQuery } from "./_generated/server";
import { isListed } from "./appLifecycleModel";
import { isDesktop } from "./harnessFallback";
import {
  routineComputerRequest,
  watcherCheckRequest,
  workerConfigured,
} from "./harnessWorker";
import { completeText, isGatewayMode, modelEndpoint } from "./llmGateway";
import { addMonthSpend } from "./orchestratorBudget";
import { toModelSlug } from "./orchestratorModels";
import type { RoutineTrigger } from "./routineModel";
import { routineTriggerValidator } from "./routineModel";
import { routineScheduleValidator } from "./routineSchedule";
import type { WhenPlan, WhenUnsupported } from "./routineWhenModel";
import {
  BUILDER_SCHEMA_NAME,
  BUILDER_SYSTEM_PROMPT,
  builderJsonSchema,
  builderPrompt,
  builtInPlan,
  checkPlan,
  nowLine,
  parseBuilderReply,
  understandLocally,
} from "./routineWhenModel";
import { findLead } from "./teamModel";
import { requirePermission } from "./workspaces";

// The trigger builder (docs/triggers.md): "When should this run?" in the
// person's words -> a plan they approve once. Common sentences map onto a
// built-in detector with no model call (routineWhenModel.understandLocally);
// anything else goes to a model answering a strict JSON schema, and a check
// it writes is test-run in the desktop host's sandbox before the person sees
// it (a failing check goes back to the model once with the error). When it
// can't be done, the answer says so plainly with the nearest thing that can.
// Used by the routine sheet (`understand`) and by create_routine.

const BUILDER_MAX_TOKENS = 2500;
const BUILDER_TIMEOUT_MS = 45_000;
/** A first answer plus one repair (bad JSON or a check that failed its test run). */
const BUILDER_TRIES = 2;
const FORMS_SCANNED = 100;

export const whenResultValidator = v.union(
  v.object({
    status: v.literal("ready"),
    source: v.union(v.literal("built_in"), v.literal("check")),
    trigger: routineTriggerValidator,
    schedule: v.optional(routineScheduleValidator),
    timezone: v.optional(v.string()),
    preview: v.string(),
    now: v.optional(v.string()),
    instruction: v.optional(v.string()),
    needsFolder: v.optional(v.boolean()),
  }),
  v.object({
    status: v.literal("unsupported"),
    message: v.string(),
    suggestion: v.optional(v.string()),
  })
);
export type WhenResult = typeof whenResultValidator.type;

const unsupported = (input: WhenUnsupported): WhenResult => ({
  status: "unsupported",
  message: input.message,
  ...(input.suggestion ? { suggestion: input.suggestion } : {}),
});

const ready = (plan: WhenPlan): WhenResult => ({ status: "ready", ...plan });

/** Who's asking and which model writes checks (the lead's, on its login). */
export const begin = internalMutation({
  args: {},
  returns: v.object({
    organizationId: v.string(),
    leadId: v.union(v.id("orchestrators"), v.null()),
    model: v.optional(v.string()),
  }),
  handler: async (ctx) => {
    const current = await requirePermission(ctx, { thread: ["create"] });
    const organizationId = current.access.organization.id;
    const lead = await findLead(ctx, organizationId);
    return {
      organizationId,
      leadId: lead?._id ?? null,
      ...(isGatewayMode() ? { model: toModelSlug(lead?.modelId) } : {}),
    };
  },
});

/** Books what the builder's model call cost on the lead. */
export const recordCost = internalMutation({
  args: { orchestratorId: v.id("orchestrators"), costUsd: v.number() },
  returns: v.null(),
  handler: async (ctx, { orchestratorId, costUsd }) => {
    await addMonthSpend(ctx, orchestratorId, costUsd);
    return null;
  },
});

/** An app, form or table of the workspace whose title matches (case-insensitive). */
export const findForm = internalQuery({
  args: { organizationId: v.string(), title: v.string() },
  returns: v.union(
    v.object({ artifactId: v.string(), title: v.string() }),
    v.null()
  ),
  handler: async (ctx, { organizationId, title }) => {
    const wanted = title.trim().toLowerCase();
    for (const kind of ["app", "form", "table"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: three kinds.
      const rows = await ctx.db
        .query("artifacts")
        .withIndex("by_organizationId_and_kind_and_updatedAt", (q) =>
          q.eq("organizationId", organizationId).eq("kind", kind)
        )
        .order("desc")
        .take(FORMS_SCANNED)
        .then((scanned) => scanned.filter(isListed));
      const found =
        rows.find((row) => row.title.toLowerCase() === wanted) ??
        rows.find((row) => row.title.toLowerCase().includes(wanted));
      if (found) {
        return { artifactId: found._id, title: found.title };
      }
    }
    return null;
  },
});

export interface BuilderInput {
  leadId: string | null;
  model?: string;
  organizationId: string;
  text: string;
  timezone: string;
}

const computer = async (): Promise<{
  places: Record<string, string>;
  platform?: string;
}> => {
  if (!(isDesktop() && workerConfigured())) {
    return { places: {} };
  }
  try {
    return await routineComputerRequest();
  } catch {
    return { places: {} };
  }
};

/** A form entry trigger names a real form, or any of them (never a wrong one). */
const resolveForm = async (
  ctx: ActionCtx,
  organizationId: string,
  plan: WhenPlan
): Promise<WhenPlan> => {
  const { trigger } = plan;
  if (trigger.kind !== "form_entry" || !trigger.artifactTitle) {
    return plan;
  }
  const found = await ctx.runQuery(internal.routineWhen.findForm, {
    organizationId,
    title: trigger.artifactTitle,
  });
  if (found) {
    return {
      ...plan,
      trigger: {
        kind: "form_entry",
        artifactId: found.artifactId,
        artifactTitle: found.title,
      },
      preview: `I'll start each time ${found.title} gets a new entry.`,
    };
  }
  return {
    ...plan,
    trigger: { kind: "form_entry" },
    preview: `I didn't find a form called ${trigger.artifactTitle}, so I'll start each time any of your forms or tables gets a new entry.`,
  };
};

type CheckTry =
  | { failure: { code: string; error: string } }
  | { result: WhenResult };

/** Test-runs a check in the host's sandbox: a ready plan, or what went wrong. */
const tryCheck = async (plan: WhenPlan): Promise<CheckTry> => {
  const trigger = plan.trigger as Extract<RoutineTrigger, { kind: "script" }>;
  try {
    const tested = await watcherCheckRequest({
      code: trigger.code,
      network: trigger.network,
    });
    if (tested.ok) {
      return { result: ready({ ...plan, now: nowLine(tested) }) };
    }
    return { failure: { code: trigger.code, error: tested.message } };
  } catch (error) {
    return {
      result: unsupported({
        message: `Handoff couldn't test the check on this computer: ${error instanceof Error ? error.message : String(error)}`,
        suggestion: "When a file lands in Downloads",
      }),
    };
  }
};

interface Where {
  places: Record<string, string>;
  platform?: string;
}

interface Failure {
  code: string;
  error: string;
}
type Step = { done: WhenResult } | { failure: Failure };

/** One model answer: books its cost and reads it. */
const askModel = async (
  ctx: ActionCtx,
  input: BuilderInput,
  condition: string,
  where: Where,
  failure: Failure | undefined
) => {
  const { costUsd, text } = await completeText({
    ...(input.model ? { model: input.model } : {}),
    system: BUILDER_SYSTEM_PROMPT,
    user: builderPrompt({
      condition,
      places: where.places,
      ...(where.platform ? { platform: where.platform } : {}),
      ...(failure ? { failure } : {}),
    }),
    jsonSchema: { name: BUILDER_SCHEMA_NAME, schema: builderJsonSchema() },
    maxTokens: BUILDER_MAX_TOKENS,
    temperature: 0.1,
    timeoutMs: BUILDER_TIMEOUT_MS,
  });
  if (input.leadId && costUsd > 0) {
    await ctx.runMutation(internal.routineWhen.recordCost, {
      orchestratorId: input.leadId as Id<"orchestrators">,
      costUsd,
    });
  }
  return { reply: parseBuilderReply(text), text };
};

/** One try: the answer as a result, or what to tell the model next. */
const builderStep = async (
  ctx: ActionCtx,
  input: BuilderInput,
  condition: string,
  where: Where,
  failure: Failure | undefined
): Promise<Step> => {
  const { reply, text } = await askModel(ctx, input, condition, where, failure);
  if (!reply) {
    return {
      failure: {
        code: text.slice(0, 2000),
        error: "That answer didn't match the schema.",
      },
    };
  }
  if (reply.kind === "unsupported") {
    return { done: unsupported(reply) };
  }
  if (reply.kind === "built_in") {
    return {
      done: ready(
        await resolveForm(
          ctx,
          input.organizationId,
          builtInPlan(reply, input.timezone)
        )
      ),
    };
  }
  if (!isDesktop()) {
    return {
      done: unsupported({
        message:
          "Noticing that needs the Handoff desktop app: it checks on your computer.",
        suggestion: "Every weekday at 9am",
      }),
    };
  }
  const tried = await tryCheck(checkPlan(reply));
  return "result" in tried ? { done: tried.result } : tried;
};

/** Asks the model, at most BUILDER_TRIES times; the plan or why not. */
const askBuilder = async (
  ctx: ActionCtx,
  input: BuilderInput,
  condition: string,
  where: Where
): Promise<WhenResult> => {
  let failure: Failure | undefined;
  for (let attempt = 0; attempt < BUILDER_TRIES; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each try needs the last one's failure.
    const step = await builderStep(ctx, input, condition, where, failure);
    if ("done" in step) {
      return step.done;
    }
    ({ failure } = step);
  }
  return unsupported({
    message: failure
      ? `I couldn't write a check for that which works on this computer. ${failure.error}`
      : "I couldn't work out how to notice that.",
    suggestion: "When a file lands in Downloads",
  });
};

/** The person's words -> a plan to approve, or why it can't be done. */
export const buildWhen = async (
  ctx: ActionCtx,
  input: BuilderInput
): Promise<WhenResult> => {
  const where = await computer();
  const local = understandLocally(input.text, {
    desktop: isDesktop(),
    places: where.places,
    timezone: input.timezone,
  });
  if (local.status === "ready") {
    return ready(await resolveForm(ctx, input.organizationId, local.plan));
  }
  if (local.status === "unsupported") {
    return unsupported(local);
  }
  if (!modelEndpoint()) {
    return unsupported({
      message:
        "Handoff can't reach an AI model to work that out right now. Try one of the examples, or sign in to your AI app in Settings.",
      suggestion: "Every weekday at 9am",
    });
  }
  const result = await askBuilder(ctx, input, local.condition, where);
  return result.status === "ready" && local.instruction && !result.instruction
    ? { ...result, instruction: local.instruction }
    : result;
};

/** "When should this run?" -> the plan the routine sheet shows to approve. */
export const understand = action({
  args: { text: v.string(), timezone: v.string() },
  returns: whenResultValidator,
  handler: async (ctx, { text, timezone }): Promise<WhenResult> => {
    if (text.trim().length === 0) {
      throw new ConvexError("Say when it should run.");
    }
    const begun = await ctx.runMutation(internal.routineWhen.begin, {});
    return await buildWhen(ctx, {
      text,
      timezone,
      organizationId: begun.organizationId,
      leadId: begun.leadId,
      ...(begun.model ? { model: begun.model } : {}),
    });
  },
});
