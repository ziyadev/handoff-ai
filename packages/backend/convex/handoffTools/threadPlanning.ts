import { z } from "zod";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { hasCapability } from "../permissions";
import { threadKey } from "../threadModel";
import {
  briefText,
  profileZone,
  renameThread,
  resolveStartTime,
  updateThreadBrief,
} from "../threadPlanning";
import { clearThreadSchedule, scheduleThreadStart } from "../threadSchedule";
import { handoffError, memberPermissions } from "./actor";
import { writeTool } from "./define";
import { resolveThread } from "./refs";
import { threadRef } from "./schemas";
import type { ToolScope } from "./types";

// Planning another thread without starting it (backlog-schedule plan 1.3):
// schedule or cancel its start, rename it, rewrite its brief. People call
// these over MCP (thread:create, a read-and-write token); an orchestrator
// calls them for another thread through handoff_call (approval policy),
// its own thread has native tools (orchestratorPlanning.ts).

const TITLE_INPUT_MAX = 200;
const BRIEF_INPUT_MAX = 4000;
const BRIEF_PREVIEW = 200;
const AT_MAX = 64;
const ZONE_MAX = 64;

/** The thread to plan; an orchestrator's own thread has native tools. */
const otherThread = async (
  ctx: QueryCtx,
  scope: ToolScope,
  ref: string
): Promise<Doc<"threads">> => {
  const thread = await resolveThread(ctx, scope.organizationId, ref);
  if (scope.actor.kind !== "user" && scope.actor.threadId === thread._id) {
    throw handoffError(
      "invalid",
      "This is your own thread: use schedule_start / update_thread."
    );
  }
  return thread;
};

const requireBacklog = (thread: Doc<"threads">) => {
  if (thread.status !== "backlog") {
    throw handoffError(
      "invalid",
      "Only a backlog thread can be scheduled to start."
    );
  }
};

/**
 * The member a scheduled start runs as (threads.fireScheduledStart
 * re-checks their thread:create): the token owner, else the member who
 * approved the orchestrator's call, else whoever drives its thread.
 */
const startAs = async (ctx: QueryCtx, scope: ToolScope): Promise<string> => {
  if (scope.actor.kind === "user") {
    return scope.userId;
  }
  let member = scope.memberId;
  if (!member) {
    const source = await ctx.db.get("threads", scope.actor.threadId);
    member = source?.actingUserId ?? undefined;
  }
  if (!member) {
    throw handoffError(
      "invalid",
      "No member to start it for: ask a person to schedule it."
    );
  }
  const permissions = await memberPermissions(
    ctx,
    scope.organizationId,
    member
  );
  if (!(permissions && hasCapability(permissions, "thread:create"))) {
    throw handoffError(
      "forbidden",
      "The member it would start as can't start threads: ask a person to schedule it."
    );
  }
  return member;
};

const isoOf = (at: number | undefined) =>
  at === undefined ? null : new Date(at).toISOString();

const scheduleInput = z.object({
  thread: threadRef,
  at: z
    .string()
    .trim()
    .min(1)
    .max(AT_MAX)
    .describe(
      'ISO date and time. "2026-12-01T09:00" is wall time in `timezone` (else the member\'s profile zone, else UTC); "2026-12-01T08:00:00Z" or "+01:00" is exact.'
    ),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(ZONE_MAX)
    .optional()
    .describe('IANA zone for an `at` without offset, e.g. "Europe/Paris".'),
});
type ScheduleInput = z.output<typeof scheduleInput>;

/** Thread, member and resolved time of a schedule (preview and apply). */
const planSchedule = async (
  ctx: QueryCtx,
  scope: ToolScope,
  input: ScheduleInput
) => {
  const thread = await otherThread(ctx, scope, input.thread);
  requireBacklog(thread);
  const member = await startAs(ctx, scope);
  const resolved = resolveStartTime(
    input.at,
    input.timezone,
    await profileZone(ctx, scope.organizationId, member),
    Date.now()
  );
  return { thread, member, resolved };
};

export const threadsScheduleStart = writeTool({
  name: "threads_schedule_start",
  area: "threads",
  title: "Schedule a thread's start",
  description:
    "Schedule a backlog thread to move to Todo at a time (reschedules if set). Returns the resolved time: say it back so a wrong time zone is caught.",
  capability: "thread:create",
  backs: ["threads:scheduleStart"],
  idempotent: true,
  input: scheduleInput,
  preview: async (ctx, scope, input) => {
    const { thread, resolved } = await planSchedule(ctx, scope, input);
    const key = threadKey(thread.number);
    return {
      target: { kind: "thread", ref: key, label: thread.title },
      summary: `Start ${key} at ${resolved.local}`,
      before: { scheduledStart: isoOf(thread.scheduledStartAt) },
      after: { scheduledStart: isoOf(resolved.at), local: resolved.local },
    };
  },
  apply: async (ctx, scope, input) => {
    const { thread, member, resolved } = await planSchedule(ctx, scope, input);
    const rescheduled = thread.scheduledStartAt !== undefined;
    await scheduleThreadStart(
      ctx,
      thread,
      resolved.at,
      member,
      scope.authorKey
    );
    return {
      thread: threadKey(thread.number),
      startsAt: new Date(resolved.at).toISOString(),
      local: resolved.local,
      timezone: resolved.zone,
      rescheduled,
    };
  },
});

export const threadsCancelScheduledStart = writeTool({
  name: "threads_cancel_scheduled_start",
  area: "threads",
  title: "Cancel a thread's scheduled start",
  description:
    "Cancel a thread's scheduled start; it stays in Backlog. A no-op when none is set.",
  capability: "thread:create",
  backs: ["threads:clearScheduledStart"],
  idempotent: true,
  input: z.object({ thread: threadRef }),
  preview: async (ctx, scope, input) => {
    const thread = await otherThread(ctx, scope, input.thread);
    const key = threadKey(thread.number);
    return {
      target: { kind: "thread", ref: key, label: thread.title },
      summary: `Cancel ${key}'s scheduled start`,
      before: { scheduledStart: isoOf(thread.scheduledStartAt) },
      after: { scheduledStart: null },
    };
  },
  apply: async (ctx, scope, input) => {
    const thread = await otherThread(ctx, scope, input.thread);
    const cancelled = await clearThreadSchedule(ctx, thread, scope.authorKey);
    return { thread: threadKey(thread.number), cancelled };
  },
});

const updateInput = z.object({
  thread: threadRef,
  title: z.string().trim().min(1).max(TITLE_INPUT_MAX).optional(),
  brief: z
    .string()
    .trim()
    .min(1)
    .max(BRIEF_INPUT_MAX)
    .optional()
    .describe(
      "The new brief (what needs doing, the goal); the previous one stays in the timeline."
    ),
});
type UpdateInput = z.output<typeof updateInput>;

const requireChange = (input: UpdateInput) => {
  if (input.title === undefined && input.brief === undefined) {
    throw handoffError("invalid", "Give a new title, a new brief, or both.");
  }
};

/** "Update HND-3: rename to "X", new brief". */
const updateSummary = (key: string, input: UpdateInput): string => {
  const changes: string[] = [];
  if (input.title !== undefined) {
    changes.push(`rename to "${input.title}"`);
  }
  if (input.brief !== undefined) {
    changes.push("new brief");
  }
  return `Update ${key}: ${changes.join(", ")}`;
};

const clip = (text: string) =>
  text.length > BRIEF_PREVIEW ? `${text.slice(0, BRIEF_PREVIEW)}…` : text;

export const threadsUpdate = writeTool({
  name: "threads_update",
  area: "threads",
  title: "Rename a thread or edit its brief",
  description:
    "Change another thread's title and/or brief (goal, description). The previous brief stays readable in the thread's timeline.",
  capability: "thread:create",
  idempotent: true,
  input: updateInput,
  preview: async (ctx, scope, input) => {
    requireChange(input);
    const thread = await otherThread(ctx, scope, input.thread);
    const key = threadKey(thread.number);
    const brief =
      input.brief === undefined ? null : await briefText(ctx, thread);
    return {
      target: { kind: "thread", ref: key, label: thread.title },
      summary: updateSummary(key, input),
      before: {
        ...(input.title === undefined ? {} : { title: thread.title }),
        ...(brief === null ? {} : { brief: clip(brief) }),
      },
      after: {
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.brief === undefined ? {} : { brief: clip(input.brief) }),
      },
    };
  },
  apply: async (ctx, scope, input) => {
    requireChange(input);
    const thread = await otherThread(ctx, scope, input.thread);
    const renamed =
      input.title === undefined
        ? false
        : await renameThread(ctx, thread, input.title, scope.authorKey);
    const fresh = (await ctx.db.get("threads", thread._id)) ?? thread;
    const briefUpdated =
      input.brief === undefined
        ? false
        : await updateThreadBrief(ctx, fresh, input.brief, scope.authorKey);
    return { thread: threadKey(thread.number), renamed, briefUpdated };
  },
});

export const THREAD_PLANNING_TOOLS = [
  threadsScheduleStart,
  threadsCancelScheduledStart,
  threadsUpdate,
];
