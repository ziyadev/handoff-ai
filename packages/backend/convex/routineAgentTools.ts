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
import { internalMutation } from "./_generated/server";
import type { McpBridgeOptions } from "./orchestratorMcp";
import { toolErrorMessage } from "./orchestratorTools";
import { cancelRoutineJob } from "./routineCleanup";
import type { RoutineTrigger } from "./routineModel";
import {
  FOLDER_CHANGES,
  FOLDER_FILE_TYPES,
  MAX_PER_MINUTE_DEFAULT,
  MAX_ROUTINES,
  ROUTINE_NAME_MAX,
  routineTriggerValidator,
  SETTLE_SECONDS_DEFAULT,
} from "./routineModel";
import { notifyRoutineStopped } from "./routineNotify";
import type { RoutineSchedule } from "./routineSchedule";
import { isTimeZone, routineScheduleValidator } from "./routineSchedule";
import { insertRoutine, retime } from "./routines";
import { describeTrigger } from "./routineTriggers";
import { BRIEF_MAX, threadError } from "./threadModel";

const whenSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("folder"),
    folder: z.string().min(1).describe("Full path of the folder to watch."),
    file_types: z
      .enum(FOLDER_FILE_TYPES)
      .optional()
      .describe(
        'Which files: "pdf", "images", "documents", "any", or "custom" with pattern. Default any.'
      ),
    pattern: z
      .string()
      .optional()
      .describe('With file_types "custom": a file-name pattern, e.g. "*.csv".'),
    destination: z
      .string()
      .optional()
      .describe("Full path of a folder runs may file things into."),
    subfolders: z.boolean().optional().describe("Watch folders inside it too."),
    changes: z
      .array(z.enum(FOLDER_CHANGES))
      .optional()
      .describe('Default ["added"].'),
  }),
  z.object({
    kind: z.literal("schedule"),
    every: z
      .enum(["hour", "day", "weekday", "week"])
      .describe("How often it runs."),
    hour: z.number().int().min(0).max(23).optional(),
    minute: z.number().int().min(0).max(59).optional(),
    days: z
      .array(z.number().int().min(0).max(6))
      .optional()
      .describe("With every week: 0 = Sunday … 6 = Saturday."),
    timezone: z.string().optional().describe('IANA zone, e.g. "Europe/Paris".'),
  }),
  z.object({
    kind: z.literal("form_entry"),
    artifact_id: z.string().optional(),
    artifact_title: z.string().optional(),
  }),
  z.object({
    kind: z.literal("task_finished"),
    outcome: z.enum(["any", "done", "failed"]).optional(),
  }),
  z.object({ kind: z.literal("inbox_message") }),
]);

export const createRoutineToolSchema = z.object({
  name: z.string().min(1).max(ROUTINE_NAME_MAX).describe("Short plain name."),
  instruction: z
    .string()
    .min(1)
    .max(BRIEF_MAX)
    .describe(
      "What each run does, written as a brief to yourself (each run also gets the event's details)."
    ),
  when: whenSchema.describe("What starts a run."),
});

export const updateRoutineToolSchema = z.object({
  routine_id: z
    .string()
    .min(1)
    .describe("The routine's id (from create_routine)."),
  name: z.string().min(1).max(ROUTINE_NAME_MAX).optional(),
  instruction: z.string().min(1).max(BRIEF_MAX).optional(),
  when: whenSchema.optional(),
});

export const CREATE_ROUTINE_TOOL_DESCRIPTION =
  'Set up a routine for the person: work that runs by itself when something happens (a file lands in a folder, a form gets an entry, a task finishes, an Inbox message) or on a schedule. It\'s saved switched off: the person gets "Turn on routine …?" and nothing runs until they turn it on. Use it when they ask for something recurring, e.g. "every time I drop a receipt photo in this folder, log it".';

export const UPDATE_ROUTINE_TOOL_DESCRIPTION =
  "Change a routine you set up (its name, what it does, or what starts it). It's switched off again until the person turns it back on.";

const DEFAULT_SCHEDULE: RoutineSchedule = { kind: "daily", hour: 9, minute: 0 };

type When = z.infer<typeof whenSchema>;

const scheduleOf = (
  when: Extract<When, { kind: "schedule" }>
): RoutineSchedule => {
  const time = { hour: when.hour ?? 9, minute: when.minute ?? 0 };
  switch (when.every) {
    case "hour":
      return { kind: "hourly", minute: time.minute };
    case "weekday":
      return { kind: "weekdays", ...time };
    case "week":
      return {
        kind: "weekly",
        days: when.days?.length ? when.days : [1],
        ...time,
      };
    default:
      return { kind: "daily", ...time };
  }
};

/** The stored trigger, schedule and timezone a `when` stands for. */
export const fromWhen = (
  when: When
): { schedule: RoutineSchedule; timezone: string; trigger: RoutineTrigger } => {
  switch (when.kind) {
    case "folder":
      return {
        schedule: DEFAULT_SCHEDULE,
        timezone: "UTC",
        trigger: {
          kind: "folder",
          path: when.folder,
          fileTypes: when.file_types ?? "any",
          ...(when.pattern ? { glob: when.pattern } : {}),
          changes: when.changes?.length ? when.changes : ["added"],
          subfolders: when.subfolders ?? false,
          settleSeconds: SETTLE_SECONDS_DEFAULT,
          catchUp: false,
          ...(when.destination ? { destination: when.destination } : {}),
          maxPerMinute: MAX_PER_MINUTE_DEFAULT,
        },
      };
    case "schedule":
      return {
        schedule: scheduleOf(when),
        timezone:
          when.timezone && isTimeZone(when.timezone) ? when.timezone : "UTC",
        trigger: { kind: "schedule" },
      };
    case "form_entry":
      return {
        schedule: DEFAULT_SCHEDULE,
        timezone: "UTC",
        trigger: {
          kind: "form_entry",
          ...(when.artifact_id ? { artifactId: when.artifact_id } : {}),
          ...(when.artifact_title
            ? { artifactTitle: when.artifact_title }
            : {}),
        },
      };
    case "task_finished":
      return {
        schedule: DEFAULT_SCHEDULE,
        timezone: "UTC",
        trigger: { kind: "task_finished", outcome: when.outcome ?? "any" },
      };
    default:
      return {
        schedule: DEFAULT_SCHEDULE,
        timezone: "UTC",
        trigger: { kind: "inbox_message" },
      };
  }
};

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
  },
  returns: v.object({ routineId: v.id("routines"), description: v.string() }),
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
    return {
      routineId: draftId,
      description: describeTrigger(args.trigger, "On a schedule"),
    };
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

const runCreate = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: z.infer<typeof createRoutineToolSchema>
): Promise<Record<string, unknown>> => {
  options.turn.toolCalls.push("create_routine");
  options.report("Setting up a routine");
  try {
    const { schedule, timezone, trigger } = fromWhen(input.when);
    const saved = await ctx.runMutation(internal.routineAgentTools.propose, {
      threadId: options.threadId,
      name: input.name,
      prompt: input.instruction,
      schedule,
      timezone,
      trigger,
    });
    options.turn.actions.push(
      `Set up the routine ${input.name} (waiting for the person's OK).`
    );
    return {
      ok: true,
      routine_id: saved.routineId,
      when: saved.description,
      next: `Saved switched off. Tell the person in one line that "${input.name}" is ready and they turn it on from their Inbox or Routines page. It runs only after that.`,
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
    const when = input.when ? fromWhen(input.when) : undefined;
    await ctx.runMutation(internal.routineAgentTools.revise, {
      threadId: options.threadId,
      routineId: input.routine_id as Id<"routines">,
      ...(input.name ? { name: input.name } : {}),
      ...(input.instruction ? { prompt: input.instruction } : {}),
      ...(when ?? {}),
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
