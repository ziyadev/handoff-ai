import type { ToolSet } from "ai";
import { tool as aiTool } from "ai";
import { z } from "zod";
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import type { McpBridgeOptions } from "./orchestratorMcp";
import { toolErrorMessage } from "./orchestratorTools";
import { THREAD_PRIORITIES, THREAD_PRIORITY_LABELS } from "./threadModel";

// The lead's native planning tools on its own thread (threadPlanning.ts
// does the work). `update_thread` is offered in every lead turn; the rest
// only in a parked turn (Backlog, orchestratorParked.ts). `requestedBy` is
// the sender of this turn's latest human message, taken from the wake
// events (never from model input): scheduling, priority and start_thread
// run on their behalf and are refused without one.

const TITLE_MAX = 200;
const BRIEF_MAX = 4000;

export interface PlanningOptions extends McpBridgeOptions {
  parked: boolean;
  /** The member whose message this turn answers (orchestratorParked.lastRequester). */
  requestedBy?: string;
}

type PlanningResult =
  | ({ ok: true } & Record<string, unknown>)
  | { error: string; ok: false };

const updateSchema = z.object({
  title: z
    .string()
    .max(TITLE_MAX)
    .optional()
    .describe("The new title (short, specific)."),
  brief: z
    .string()
    .max(BRIEF_MAX)
    .optional()
    .describe(
      "The new brief (the goal and what done looks like); replaces the old one."
    ),
});

const scheduleSchema = z.object({
  at: z
    .string()
    .describe(
      'When to start: a wall time like "2026-12-01T09:00" (read in `timezone`) or an exact ISO instant with Z or an offset.'
    ),
  timezone: z
    .string()
    .optional()
    .describe(
      'IANA zone for a wall time, e.g. "Europe/Paris"; defaults to the requester\'s profile zone, else UTC.'
    ),
});

const prioritySchema = z.object({
  priority: z.enum(THREAD_PRIORITIES).describe("none clears it."),
});

const emptySchema = z.object({});

export const PLANNING_TOOL_DESCRIPTIONS = {
  update_thread:
    "Change this thread's title and/or brief (the goal people read first). Only when a person asks, or the brief is clearly out of date after what they told you.",
  schedule_start:
    "Schedule this Backlog thread to start (move to Todo) at a time the person asked for. Runs as them. Repeat the resolved local time in your reply.",
  cancel_scheduled_start: "Cancel this thread's scheduled start.",
  set_priority:
    "Set this Backlog thread's priority when the person asks (urgent, high, medium, low; none clears it).",
  start_thread:
    "Move this Backlog thread to Todo so work starts now, as the person who asked. ONLY when their latest message explicitly asks to start now or move it to Todo.",
} as const;

/** Runs one planning mutation and records the move for the turn. */
const runPlanning = async (
  options: PlanningOptions,
  name: string,
  call: () => Promise<Record<string, unknown>>,
  note: (result: Record<string, unknown>) => string | null
): Promise<PlanningResult> => {
  options.turn.toolCalls.push(name);
  try {
    await options.report(`Planning · ${name}`);
  } catch {
    // Live progress is best effort.
  }
  try {
    const result = await call();
    const line = note(result);
    if (line) {
      options.turn.actions.push(line);
    }
    return { ok: true, ...result };
  } catch (error) {
    return { ok: false, error: toolErrorMessage(error) };
  }
};

/** Who the mutation runs for: the lead (no agentKey) and the requester. */
const callArgs = (options: PlanningOptions) => ({
  threadId: options.threadId,
  ...(options.requestedBy ? { requestedBy: options.requestedBy } : {}),
});

const updateNote = (result: Record<string, unknown>) => {
  const parts = [
    ...(result.renamed === true ? ["renamed the thread"] : []),
    ...(result.briefUpdated === true ? ["updated the brief"] : []),
  ];
  const [first = "", ...rest] = parts;
  return parts.length > 0
    ? `${first.charAt(0).toUpperCase()}${first.slice(1)}${rest.map((part) => ` and ${part}`).join("")}.`
    : null;
};

/**
 * The lead's planning tools for this turn: none for a specialist,
 * `update_thread` in a normal turn, all five in a parked turn.
 */
export const buildPlanningTools = (
  ctx: ActionCtx,
  options: PlanningOptions
): ToolSet => {
  if (options.agentKey) {
    return {};
  }
  const tools: ToolSet = {
    update_thread: aiTool({
      description: PLANNING_TOOL_DESCRIPTIONS.update_thread,
      inputSchema: updateSchema,
      execute: async (input) =>
        await runPlanning(
          options,
          "update_thread",
          async () =>
            await ctx.runMutation(internal.threadPlanning.update, {
              ...callArgs(options),
              ...(input.title === undefined ? {} : { title: input.title }),
              ...(input.brief === undefined ? {} : { brief: input.brief }),
            }),
          updateNote
        ),
    }),
  };
  if (!options.parked) {
    return tools;
  }
  return {
    ...tools,
    schedule_start: aiTool({
      description: PLANNING_TOOL_DESCRIPTIONS.schedule_start,
      inputSchema: scheduleSchema,
      execute: async (input) =>
        await runPlanning(
          options,
          "schedule_start",
          async () =>
            await ctx.runMutation(internal.threadPlanning.schedule, {
              ...callArgs(options),
              at: input.at,
              ...(input.timezone ? { timezone: input.timezone } : {}),
            }),
          (result) => `Scheduled the start for ${String(result.local)}.`
        ),
    }),
    cancel_scheduled_start: aiTool({
      description: PLANNING_TOOL_DESCRIPTIONS.cancel_scheduled_start,
      inputSchema: emptySchema,
      execute: async () =>
        await runPlanning(
          options,
          "cancel_scheduled_start",
          async () =>
            await ctx.runMutation(
              internal.threadPlanning.cancelSchedule,
              callArgs(options)
            ),
          (result) =>
            result.cancelled === true ? "Cancelled the scheduled start." : null
        ),
    }),
    set_priority: aiTool({
      description: PLANNING_TOOL_DESCRIPTIONS.set_priority,
      inputSchema: prioritySchema,
      execute: async (input) =>
        await runPlanning(
          options,
          "set_priority",
          async () =>
            await ctx.runMutation(internal.threadPlanning.setPriority, {
              ...callArgs(options),
              priority: input.priority,
            }),
          (result) =>
            result.changed === true
              ? `Set the priority to ${THREAD_PRIORITY_LABELS[input.priority]}.`
              : null
        ),
    }),
    start_thread: aiTool({
      description: PLANNING_TOOL_DESCRIPTIONS.start_thread,
      inputSchema: emptySchema,
      execute: async () =>
        await runPlanning(
          options,
          "start_thread",
          async () =>
            await ctx.runMutation(
              internal.threadPlanning.startByRequest,
              callArgs(options)
            ),
          () => "Moved the thread to Todo."
        ),
    }),
  };
};
