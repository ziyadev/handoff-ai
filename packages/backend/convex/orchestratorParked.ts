import type { ToolSet } from "ai";
import { tool as aiTool } from "ai";
import { v } from "convex/values";
import { z } from "zod";
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { clearAgentDraft } from "./agentLive";
import { toolByName } from "./handoffTools/index";
import type { HandoffGrant } from "./mcpGrants";
import type { HandoffAccess } from "./orchestratorHandoff";
import type { ToolResult, ToolScope } from "./orchestratorTools";
import {
  ALREADY_POSTED,
  normalizeMessage,
  orchestratorToolDescriptions,
  toolErrorMessage,
} from "./orchestratorTools";
import { leadKey } from "./threadCore";
import { checkOrchestratorMessage, threadError } from "./threadModel";

// Parked turns (orchestratorWake.ts): a person's message on a thread parked
// in Backlog wakes the lead for a planning conversation. Nothing in such a
// turn may start work, so the restriction is enforced here, on the server,
// not by the prompt:
// - the model only receives the tools in PARKED_TOOL_NAMES (parkedToolset);
//   no delegate, worker, PR, merge, hand-off or integration MCP tools;
// - handoff_call only runs registry READ tools (a write is refused before it
//   is previewed), and the turn's Handoff access is narrowed to a read-only
//   grant in Plan only mode (parkedHandoff), so a write is refused again inside
//   runHandoffCall whatever the thread's permission mode;
// - the lead's replies (post_message, a set_status note, the trailing text,
//   the action note) go through `postReply`: a plain message that creates no
//   inbox item and leaves `attention` alone. Only request_human pulls a
//   person in (threadAttention.ts).
// threadOps keeps refusing delegate / message_worker / hand_off / leaving
// Backlog by set_status on a parked thread as a second layer, and
// threadPlanning.startByRequest only moves it to Todo right after a
// member's message.

/** Tools the lead may use in a parked turn (native + planning). */
export const PARKED_TOOL_NAMES: ReadonlySet<string> = new Set([
  "post_message",
  "wait",
  "thread_state",
  "note_decision",
  // Only files a card a person accepts or dismisses; it notifies nobody.
  "update_todos",
  "search_threads",
  "read_thread",
  "suggest_owner",
  "assign_thread",
  "link",
  "request_human",
  "set_status",
  "handoff_search_tools",
  "handoff_call",
  // Planning tools (orchestratorPlanning.ts).
  "update_thread",
  "schedule_start",
  "cancel_scheduled_start",
  "set_priority",
  "start_thread",
]);

/**
 * Lead tools a parked turn never gets (they start, change or ship work).
 * Every lead tool is in exactly one of the two lists (tested), so a new
 * tool has to be classified.
 */
export const PARKED_BLOCKED_TOOL_NAMES: ReadonlySet<string> = new Set([
  "delegate",
  "update_role",
  "message_worker",
  "stop_worker",
  "open_pull_request",
  "mark_pr_ready",
  "request_approval",
  "hand_off",
  "handoff_to_agent",
  "recall_specialist",
  "merge_pull_request",
  // A parked thread runs no long job anyone waits on.
  "notify_user",
]);

export const PARKED_HANDOFF_REFUSAL =
  "Workspace changes are off while this thread is parked in Backlog: handoff_call only runs read tools here. Tell the person what you'd change; it can be done once the thread starts.";

export const PARKED_IDLE_NUDGE =
  "System: your turn ended without any tool call. This thread is parked in Backlog: answer the person in one short message with post_message (and do only what they asked: update_thread, schedule_start, set_priority, ...), then call wait.";

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/** Who wrote the message the parked turn answers. */
export interface ParkedRequester {
  handle?: string;
  name: string;
  /** IANA zone from their profile; absent = unknown. */
  timezone?: string;
}

/**
 * The per-turn rules of a parked turn (sent with the turn state, never in
 * the cached system prompt). They override the general rules about
 * delegating; the toolset enforces them.
 */
export const parkedRules = (input: {
  now: number;
  requester?: ParkedRequester;
}): string => {
  const now = new Date(input.now);
  const weekday = WEEKDAYS[now.getUTCDay()] ?? "";
  const who = input.requester?.name ?? "The person";
  const zone = input.requester?.timezone
    ? `${who}'s time zone: ${input.requester.timezone}.`
    : `${who}'s time zone is unknown: use UTC and say so.`;
  return [
    "This thread is parked in Backlog. Nothing here starts work: you have no delegate, worker, pull request, merge or hand-off tools this turn, handoff_call only reads, and these rules override anything above about delegating or planning work with workers.",
    "A person wrote to you: answer in one short message (post_message) and do only what they asked: update_thread (title, brief), schedule_start / cancel_scheduled_start, set_priority, assign_thread, update_todos to draft a plan, note_decision. Use request_human only if you truly can't answer without someone else.",
    "Call start_thread ONLY when the person's latest message explicitly asks to start now or to move it to To do; otherwise never. Suggesting a start time is fine; scheduling needs their ask.",
    `Now: ${now.toISOString()} (${weekday}, UTC). ${zone} Pass schedule_start a wall time with their zone and repeat the resolved time in your reply.`,
    "Then call wait.",
  ].join("\n");
};

/** The member whose message this turn answers: the latest human message's sender. */
export const lastRequester = (
  events: readonly { kind: string; payload?: { userId?: string } }[]
): string | undefined => {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.kind === "human-message" && event.payload?.userId) {
      return event.payload.userId;
    }
  }
};

/** A grant that keeps only the read tools of `grant`. */
export const readOnlyGrant = (grant: HandoffGrant): HandoffGrant => {
  if (grant.mode === "off") {
    return { mode: "off", tools: [] };
  }
  if (grant.mode === "custom") {
    return {
      mode: "custom",
      tools: grant.tools.filter((name) => toolByName(name)?.kind === "read"),
    };
  }
  return { mode: "read", tools: [] };
};

/**
 * The turn's Handoff access while parked: read-only grant, Plan only mode (every
 * workspace write refused), never autonomous.
 */
export const parkedHandoff = (
  access: HandoffAccess | undefined
): HandoffAccess | undefined =>
  access
    ? {
        ...access,
        grant: readOnlyGrant(access.grant),
        autonomous: false,
        planMode: true,
      }
    : undefined;

/** Whether handoff_call may run `name` in a parked turn (registry reads only). */
export const parkedHandoffCallAllowed = (name: unknown): boolean =>
  typeof name === "string" && toolByName(name.trim())?.kind === "read";

type Execute = (this: unknown, input: unknown, options: unknown) => unknown;

/** `tool` with its execute replaced by `run` (which may call the original). */
const withExecute = (
  tool: ToolSet[string],
  run: (input: unknown, original: (input: unknown) => unknown) => unknown
): ToolSet[string] => {
  const original = tool.execute as Execute | undefined;
  if (!original) {
    return tool;
  }
  return {
    ...tool,
    // A method, not an arrow: @convex-dev/agent tools read `this.ctx`.
    execute(this: unknown, input: unknown, options: unknown) {
      return run(input, (next) => original.call(this, next, options));
    },
  } as ToolSet[string];
};

const parkedPostSchema = z.object({
  text: z.string().describe("The message (<= 280 characters, plain prose)."),
});

/** Posts the lead's reply in a parked turn (no inbox row, no attention). */
export const postParkedReply = async (
  ctx: ActionCtx,
  threadId: ToolScope["threadId"],
  text: string
): Promise<void> => {
  await ctx.runMutation(internal.orchestratorParked.postReply, {
    threadId,
    text,
  });
};

const runParkedPost = async (
  ctx: ActionCtx,
  scope: ToolScope,
  input: { text: string }
): Promise<ToolResult> => {
  scope.turn.toolCalls.push("post_message");
  scope.onTool?.("post_message", input);
  if (scope.turn.posted > 0) {
    return { ok: false, error: ALREADY_POSTED };
  }
  try {
    const body = checkOrchestratorMessage(normalizeMessage(input.text));
    await scope.beforePost?.();
    await postParkedReply(ctx, scope.threadId, body);
    scope.turn.posted += 1;
    return { ok: true, posted: true };
  } catch (error) {
    return { ok: false, error: toolErrorMessage(error) };
  }
};

/** set_status in a parked turn: its note is posted as a parked reply. */
const parkedSetStatus = (
  ctx: ActionCtx,
  scope: ToolScope,
  tool: ToolSet[string]
) =>
  withExecute(tool, async (input, original) => {
    const { note, ...rest } = (input ?? {}) as {
      note?: string;
      status?: string;
    };
    if (!note?.trim()) {
      return await original(input);
    }
    if (scope.turn.posted > 0) {
      scope.turn.toolCalls.push("set_status");
      return {
        ok: false,
        error: `${ALREADY_POSTED} Call set_status again without a note.`,
      };
    }
    let body: string;
    try {
      body = checkOrchestratorMessage(normalizeMessage(note));
    } catch (error) {
      scope.turn.toolCalls.push("set_status");
      return { ok: false, error: toolErrorMessage(error) };
    }
    const result = (await original(rest)) as ToolResult;
    if (result.ok) {
      await scope.beforePost?.();
      await postParkedReply(ctx, scope.threadId, body);
      scope.turn.posted += 1;
    }
    return result;
  });

/** handoff_call in a parked turn: registry reads only. */
const parkedHandoffCall = (scope: ToolScope, tool: ToolSet[string]) =>
  withExecute(tool, (input, original) => {
    const name = (input as { tool?: unknown } | null)?.tool;
    if (!parkedHandoffCallAllowed(name)) {
      scope.turn.toolCalls.push("handoff_call");
      return { ok: false, error: PARKED_HANDOFF_REFUSAL };
    }
    return original(input);
  });

/**
 * The toolset of a parked turn: only PARKED_TOOL_NAMES, with post_message
 * and set_status notes posted without inbox rows, and handoff_call limited
 * to reads. Anything else in `tools` (delegate, MCP integration tools,
 * merge...) is dropped, so the model never sees it.
 */
export const parkedToolset = (
  ctx: ActionCtx,
  scope: ToolScope,
  tools: ToolSet
): ToolSet => {
  const kept: ToolSet = {};
  for (const [name, tool] of Object.entries(tools)) {
    if (!PARKED_TOOL_NAMES.has(name)) {
      continue;
    }
    if (name === "post_message") {
      kept[name] = aiTool({
        description: orchestratorToolDescriptions.post_message,
        inputSchema: parkedPostSchema,
        execute: async (input) => await runParkedPost(ctx, scope, input),
      });
    } else if (name === "set_status") {
      kept[name] = parkedSetStatus(ctx, scope, tool);
    } else if (name === "handoff_call") {
      kept[name] = parkedHandoffCall(scope, tool);
    } else {
      kept[name] = tool;
    }
  }
  return kept;
};

/**
 * The lead's message in a parked turn: like threadOps.postMessage (same
 * checks, draft cleared, last update bumped) but without the inbox
 * notification an @mention would create. A parked conversation never puts
 * anything in an inbox on its own; request_human does when needed.
 */
export const postReply = internalMutation({
  args: { threadId: v.id("threads"), text: v.string() },
  returns: v.id("threadActivities"),
  handler: async (ctx, { threadId, text }) => {
    const body = checkOrchestratorMessage(text);
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      throw threadError("not_found", "Thread not found.");
    }
    const author = await leadKey(ctx, thread);
    const at = Date.now();
    const id = await ctx.db.insert("threadActivities", {
      type: "message",
      threadId,
      organizationId: thread.organizationId,
      at,
      authorKey: author,
      authorId: author,
      body,
    });
    await ctx.db.patch("threads", threadId, {
      updatedAt: at,
      lastUpdate: { authorKey: author, text: body, at },
    });
    await clearAgentDraft(ctx, threadId, author);
    return id;
  },
});
