/**
 * The lead sets up routines itself, behind a person's OK (docs/plans/routines.md,
 * "Event routines"): "every time you drop a receipt photo in this folder,
 * I'll log it". `create_routine` saves the routine paused as
 * `awaiting_approval`, owned by the person who opened the thread (it runs
 * on their subscription), and puts "Turn on routine …?" in their Inbox;
 * nothing runs until they turn it on (Resume). `update_routine` changes a
 * routine and puts it back to awaiting approval the same way.
 */
import type { ToolSet } from "ai";
import { tool as aiTool } from "ai";
import { v } from "convex/values";
import { z } from "zod";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx } from "./_generated/server";
import { internalMutation, internalQuery } from "./_generated/server";
import { isGatewayMode } from "./llmGateway";
import type { McpBridgeOptions } from "./orchestratorMcp";
import { toModelSlug } from "./orchestratorModels";
import { toolErrorMessage } from "./orchestratorTools";
import { cancelRoutineJob } from "./routineCleanup";
import type { RoutineTrigger } from "./routineModel";
import {
  MAX_ROUTINES,
  ROUTINE_NAME_MAX,
  routineNameOf,
  routineTriggerValidator,
  WHEN_TEXT_MAX,
} from "./routineModel";
import { notifyRoutineStopped } from "./routineNotify";
import type { RoutineSchedule } from "./routineSchedule";
import { isTimeZone, routineScheduleValidator } from "./routineSchedule";
import { insertRoutine, retime, whenFields } from "./routines";
import { buildWhen } from "./routineWhen";
import { findLead } from "./teamModel";
import { BRIEF_MAX, threadError } from "./threadModel";
import { profileZone } from "./threadPlanning";

const WHEN_DESCRIPTION =
  'When it should run, in the person\'s own words: e.g. "when a PDF lands in Downloads", "when I join the office Wi-Fi", "every weekday at 9am", "when a task fails". Handoff works out how to notice it.';

export const createRoutineToolSchema = z.object({
  instruction: z
    .string()
    .min(1)
    .max(BRIEF_MAX)
    .describe(
      "What should happen each time, in the person's words (each run also gets the event's details)."
    ),
  name: z
    .string()
    .min(1)
    .max(ROUTINE_NAME_MAX)
    .optional()
    .describe("Leave out: Handoff names it from the two sentences."),
  when: z.string().min(1).max(WHEN_TEXT_MAX).describe(WHEN_DESCRIPTION),
  timezone: z
    .string()
    .optional()
    .describe('IANA zone for clock times, e.g. "Europe/Paris".'),
});

export const updateRoutineToolSchema = z.object({
  routine_id: z
    .string()
    .min(1)
    .describe("The routine's id (from create_routine)."),
  name: z.string().min(1).max(ROUTINE_NAME_MAX).optional(),
  instruction: z.string().min(1).max(BRIEF_MAX).optional(),
  when: z
    .string()
    .min(1)
    .max(WHEN_TEXT_MAX)
    .optional()
    .describe(WHEN_DESCRIPTION),
  timezone: z.string().optional(),
});

export const CREATE_ROUTINE_TOOL_DESCRIPTION =
  'Set up a routine for the person: work that runs by itself when something happens or on a schedule, said in plain words ("when I join the office Wi-Fi"). It\'s saved switched off: the person gets one "Turn it on?" card and nothing runs until they say yes.';

export const UPDATE_ROUTINE_TOOL_DESCRIPTION =
  "Change a routine you set up (its name, what it does, or what starts it). It's switched off again until the person turns it back on.";

/** Where a thread's routine lives, and the lead's model for the trigger builder. */
export const planContext = internalQuery({
  args: { threadId: v.id("threads") },
  returns: v.object({
    organizationId: v.string(),
    leadId: v.union(v.id("orchestrators"), v.null()),
    model: v.optional(v.string()),
    /** The zone of the person who opened the thread (their profile), if known. */
    zone: v.optional(v.string()),
  }),
  handler: async (ctx, { threadId }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      throw threadError("not_found", "The thread is gone.");
    }
    const lead = await findLead(ctx, thread.organizationId);
    const person = thread.createdBy;
    const zone =
      person && person !== "orchestrator"
        ? await profileZone(ctx, thread.organizationId, person)
        : undefined;
    return {
      organizationId: thread.organizationId,
      leadId: lead?._id ?? null,
      ...(zone && isTimeZone(zone) ? { zone } : {}),
      ...(isGatewayMode() ? { model: toModelSlug(lead?.modelId) } : {}),
    };
  },
});

const requireThread = async (ctx: MutationCtx, threadId: Id<"threads">) => {
  const thread = await ctx.db.get("threads", threadId);
  if (!thread) {
    throw threadError("not_found", "The thread is gone.");
  }
  const owner = thread.createdBy;
  if (!owner || owner === "orchestrator") {
    throw threadError(
      "invalid",
      "A person didn't open this thread, so there's nobody to own the routine. Ask the person to set it up on the Routines page."
    );
  }
  return { thread, owner };
};

const awaitApproval = async (
  ctx: MutationCtx,
  routine: Doc<"routines">
): Promise<void> => {
  const fresh = (await ctx.db.get("routines", routine._id)) ?? routine;
  await notifyRoutineStopped(ctx, fresh, "awaiting_approval");
};

/** create_routine: saved paused, awaiting the owner's OK. */
export const propose = internalMutation({
  args: {
    threadId: v.id("threads"),
    name: v.string(),
    prompt: v.string(),
    schedule: routineScheduleValidator,
    timezone: v.string(),
    trigger: routineTriggerValidator,
    when: v.string(),
    whenPreview: v.string(),
  },
  returns: v.object({ routineId: v.id("routines") }),
  handler: async (ctx, args) => {
    const { thread, owner } = await requireThread(ctx, args.threadId);
    const existing = await ctx.db
      .query("routines")
      .withIndex("by_organizationId_and_createdAt", (q) =>
        q.eq("organizationId", thread.organizationId)
      )
      .take(MAX_ROUTINES);
    if (existing.length >= MAX_ROUTINES) {
      throw threadError(
        "limit",
        `The workspace already has ${MAX_ROUTINES} routines. Ask the person to remove one first.`
      );
    }
    const name = args.name.trim().slice(0, ROUTINE_NAME_MAX);
    const prompt = args.prompt.trim().slice(0, BRIEF_MAX);
    if (!(name && prompt)) {
      throw threadError(
        "invalid",
        "Give the routine a name and an instruction."
      );
    }
    const now = Date.now();
    const draftId = await insertRoutine(ctx, {
      organizationId: thread.organizationId,
      name,
      prompt,
      ownerUserId: owner,
      schedule: args.schedule,
      timezone: args.timezone,
      trigger: args.trigger,
      ...whenFields(args),
      status: "paused",
      pauseReason: "awaiting_approval",
      overlap: "skip",
      consecutiveFailures: 0,
      runCount: 0,
      proposedInThreadId: thread._id,
      createdAt: now,
      updatedAt: now,
    });
    const draft = await ctx.db.get("routines", draftId);
    if (!draft) {
      throw threadError("unavailable", "The routine wasn't saved.");
    }
    // Validates the trigger like the Routines page does (folder paths...).
    const checked = await retime(ctx, draft, { trigger: args.trigger });
    await ctx.db.patch("routines", draftId, checked);
    await awaitApproval(ctx, draft);
    return { routineId: draftId };
  },
});

/** update_routine: changed and put back to awaiting approval. */
export const revise = internalMutation({
  args: {
    threadId: v.id("threads"),
    routineId: v.id("routines"),
    name: v.optional(v.string()),
    prompt: v.optional(v.string()),
    schedule: v.optional(routineScheduleValidator),
    timezone: v.optional(v.string()),
    trigger: v.optional(routineTriggerValidator),
    when: v.optional(v.string()),
    whenPreview: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { thread } = await requireThread(ctx, args.threadId);
    const routine = await ctx.db.get("routines", args.routineId);
    if (routine?.organizationId !== thread.organizationId) {
      throw threadError("not_found", "No routine with that id here.");
    }
    await cancelRoutineJob(ctx, routine);
    const paused = {
      ...routine,
      status: "paused" as const,
      nextRunAt: undefined,
      nextRunJobId: undefined,
    };
    const patch = {
      ...(await retime(ctx, paused, {
        ...(args.schedule ? { schedule: args.schedule } : {}),
        ...(args.timezone ? { timezone: args.timezone } : {}),
        ...(args.trigger ? { trigger: args.trigger } : {}),
      })),
      ...(args.name?.trim()
        ? { name: args.name.trim().slice(0, ROUTINE_NAME_MAX) }
        : {}),
      ...(args.prompt?.trim()
        ? { prompt: args.prompt.trim().slice(0, BRIEF_MAX) }
        : {}),
      ...whenFields(args),
      status: "paused" as const,
      pauseReason: "awaiting_approval" as const,
      nextRunAt: undefined,
      nextRunJobId: undefined,
      updatedAt: Date.now(),
    };
    await ctx.db.patch("routines", routine._id, patch);
    await awaitApproval(ctx, routine);
    return null;
  },
});

type Planned =
  | {
      ok: true;
      preview: string;
      schedule: RoutineSchedule;
      timezone: string;
      trigger: RoutineTrigger;
      when: string;
    }
  | { error: string; ok: false; suggestion?: string };

/** The person's words -> a trigger via the trigger builder (routineWhen.ts). */
const planWhen = async (
  ctx: ActionCtx,
  threadId: Id<"threads">,
  when: string,
  timezone: string | undefined
): Promise<Planned> => {
  const context = await ctx.runQuery(internal.routineAgentTools.planContext, {
    threadId,
  });
  // Clock times are the person's: the zone the agent named, else the one
  // their app runs in (their profile), and UTC only when neither is known.
  const zone =
    timezone && isTimeZone(timezone) ? timezone : (context.zone ?? "UTC");
  const result = await buildWhen(ctx, {
    text: when,
    timezone: zone,
    organizationId: context.organizationId,
    leadId: context.leadId,
    ...(context.model ? { model: context.model } : {}),
  });
  if (result.status === "unsupported") {
    return {
      ok: false,
      error: result.message,
      ...(result.suggestion ? { suggestion: result.suggestion } : {}),
    };
  }
  if (result.needsFolder) {
    return {
      ok: false,
      error:
        "Which folder? Ask the person for it (its full path), then say it in the words.",
    };
  }
  return {
    ok: true,
    preview: result.now ? `${result.preview} ${result.now}` : result.preview,
    schedule: result.schedule ?? AGENT_DEFAULT_SCHEDULE,
    timezone: result.timezone ?? zone,
    trigger: result.trigger,
    when: when.trim(),
  };
};

const AGENT_DEFAULT_SCHEDULE: RoutineSchedule = {
  kind: "daily",
  hour: 9,
  minute: 0,
};

const runCreate = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: z.infer<typeof createRoutineToolSchema>
): Promise<Record<string, unknown>> => {
  options.turn.toolCalls.push("create_routine");
  options.report("Setting up a routine");
  const name =
    input.name?.trim() || routineNameOf(input.instruction, input.when);
  try {
    const planned = await planWhen(
      ctx,
      options.threadId,
      input.when,
      input.timezone
    );
    if (!planned.ok) {
      return planned;
    }
    const saved = await ctx.runMutation(internal.routineAgentTools.propose, {
      threadId: options.threadId,
      name,
      prompt: input.instruction,
      schedule: planned.schedule,
      timezone: planned.timezone,
      trigger: planned.trigger,
      when: planned.when,
      whenPreview: planned.preview,
    });
    options.turn.actions.push(
      `Set up the routine ${name} (waiting for the person's OK).`
    );
    // The chat shows the routine as one "Turn it on?" card (routines.proposedIn).
    return {
      ok: true,
      routine_id: saved.routineId,
      name,
      how: planned.preview,
      next: "Saved off; the person turns it on from the card under your reply. Say so in one short line.",
    };
  } catch (error) {
    return { ok: false, error: toolErrorMessage(error) };
  }
};

const runUpdate = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: z.infer<typeof updateRoutineToolSchema>
): Promise<Record<string, unknown>> => {
  options.turn.toolCalls.push("update_routine");
  options.report("Changing a routine");
  try {
    const planned = input.when
      ? await planWhen(ctx, options.threadId, input.when, input.timezone)
      : undefined;
    if (planned && !planned.ok) {
      return planned;
    }
    await ctx.runMutation(internal.routineAgentTools.revise, {
      threadId: options.threadId,
      routineId: input.routine_id as Id<"routines">,
      ...(input.name ? { name: input.name } : {}),
      ...(input.instruction ? { prompt: input.instruction } : {}),
      ...(planned
        ? {
            schedule: planned.schedule,
            timezone: planned.timezone,
            trigger: planned.trigger,
            when: planned.when,
            whenPreview: planned.preview,
          }
        : {}),
    });
    return {
      ok: true,
      next: "Changed and switched off until the person turns it back on: tell them in one line.",
    };
  } catch (error) {
    return { ok: false, error: toolErrorMessage(error) };
  }
};

/** The lead's create_routine and update_routine (not in chats' specialists). */
export const buildRoutineAgentTools = (
  ctx: ActionCtx,
  options: McpBridgeOptions
): ToolSet => {
  if (options.agentKey) {
    return {};
  }
  return {
    create_routine: aiTool({
      description: CREATE_ROUTINE_TOOL_DESCRIPTION,
      inputSchema: createRoutineToolSchema,
      execute: async (input) => await runCreate(ctx, options, input),
    }),
    update_routine: aiTool({
      description: UPDATE_ROUTINE_TOOL_DESCRIPTION,
      inputSchema: updateRoutineToolSchema,
      execute: async (input) => await runUpdate(ctx, options, input),
    }),
  };
};
