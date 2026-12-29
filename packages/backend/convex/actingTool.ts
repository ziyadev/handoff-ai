import type { FlexibleSchema, Tool } from "ai";
import { tool as aiTool } from "ai";
import type { z } from "zod";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import type { ActivityEntry } from "./activityModel";

// The tool layer every acting tool goes through (activityModel.ts): its
// `run` must say what it changed, as an activity entry with the way back
// (`inverse`) or why there is none. That is a required field of the
// result type, not a line in a prompt, so a tool can't change something
// for the person without a timeline row. A call that changed nothing
// (refused, failed) returns `{ changed: false }` and records nothing.

export type ActingOutcome<R> =
  | { changed: false; result: R }
  | { activity: ActivityEntry; changed: true; result: R };

export interface ActingContext {
  agentKey?: string;
  threadId: Id<"threads">;
}

export interface ActingToolSpec<S extends z.ZodType, R> {
  description: string;
  inputSchema: S;
  name: string;
  run: (input: z.output<S>) => Promise<ActingOutcome<R>>;
}

/** Writes the outcome's entry; best effort, never masks the tool's result. */
export const recordOutcome = async <R>(
  ctx: ActionCtx,
  acting: ActingContext,
  tool: string,
  outcome: ActingOutcome<R>
): Promise<R> => {
  if (!outcome.changed) {
    return outcome.result;
  }
  const { activity } = outcome;
  try {
    await ctx.runMutation(internal.activity.record, {
      threadId: acting.threadId,
      ...(acting.agentKey ? { agentKey: acting.agentKey } : {}),
      tool,
      kind: activity.kind,
      summary: activity.summary,
      ...(activity.detail ? { detail: activity.detail } : {}),
      inverse: activity.inverse,
    });
  } catch (error) {
    console.error("activity: record failed", tool, error);
  }
  return outcome.result;
};

/** An AI SDK tool whose every change lands on the Activity timeline. */
export const actingTool = <S extends z.ZodType, R>(
  ctx: ActionCtx,
  acting: ActingContext,
  spec: ActingToolSpec<S, R>
): Tool => {
  // The AI SDK parses the input with the schema before `execute` runs.
  const inputSchema = spec.inputSchema as unknown as FlexibleSchema<
    Record<string, unknown>
  >;
  const execute = async (input: Record<string, unknown>): Promise<unknown> =>
    await recordOutcome(
      ctx,
      acting,
      spec.name,
      await spec.run(input as z.output<S>)
    );
  return aiTool({
    description: spec.description,
    inputSchema,
    execute,
  }) as Tool;
};
