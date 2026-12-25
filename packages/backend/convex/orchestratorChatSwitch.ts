/**
 * The Home chat's switch_chat_to tool (chatTargets.ts): when the person
 * asks to talk to one of their own orchestrators or agents ("where is
 * Trend Scout? I want to talk to him"), the one answering hands the chat
 * over. It posts its short handover line, then the chat talks to that one
 * by default (`chatWith`) and it answers from the next message. "handoff"
 * (the lead's slug) switches back.
 */
import type { ToolSet } from "ai";
import { tool as aiTool } from "ai";
import { v } from "convex/values";
import { z } from "zod";
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import {
  applyChatTarget,
  resolveChatTarget,
  storedTarget,
} from "./chatTargets";
import { checkChatMessage } from "./orchestratorChat";
import type { McpBridgeOptions } from "./orchestratorMcp";
import { toolErrorMessage } from "./orchestratorTools";
import { insertActivity, leadKey } from "./threadCore";
import type { ChatTarget } from "./threadModel";
import { isChatThread, threadError } from "./threadModel";

export const SWITCH_CHAT_TOOL_DESCRIPTION =
  "Hand this chat to another of the person's own orchestrators or agents (by slug, from \"Who they can talk to\"; the workspace lead's slug goes back to Handoff). Posts your one short handover line, then that one answers their next messages. Use it whenever they ask to talk to someone; after it, your turn is over.";

const SLUG_MAX = 80;
const HANDOVER_MAX = 280;

export const switchChatToolSchema = z.object({
  to: z
    .string()
    .min(1)
    .max(SLUG_MAX)
    .describe("The slug of the orchestrator or agent to talk to."),
  message: z
    .string()
    .max(HANDOVER_MAX)
    .optional()
    .describe(
      'Your one short handover line ("Here\'s Trend Scout."). Default: that.'
    ),
});

export type SwitchChatInput = z.infer<typeof switchChatToolSchema>;

const SLUG_PREFIX = /^@/u;

/**
 * Switches chat `chatId` to the orchestrator or agent role `to` (slug):
 * posts the handover line as the one answering now, then makes it the
 * chat's default (chatWith) and lead. Refuses unknown or archived slugs.
 */
export const switchChatTo = internalMutation({
  args: {
    chatId: v.id("threads"),
    to: v.string(),
    message: v.optional(v.string()),
  },
  returns: v.object({ name: v.string(), slug: v.string() }),
  handler: async (ctx, { chatId, to, message }) => {
    const chat = await ctx.db.get("threads", chatId);
    if (!(chat && isChatThread(chat))) {
      throw threadError("invalid", "switch_chat_to works only in a chat.");
    }
    const slug = to.trim().replace(SLUG_PREFIX, "").toLowerCase();
    const orchestrator = await ctx.db
      .query("orchestrators")
      .withIndex("by_organizationId_and_slug", (q) =>
        q.eq("organizationId", chat.organizationId).eq("slug", slug)
      )
      .first();
    const role = orchestrator
      ? null
      : await ctx.db
          .query("agentRoles")
          .withIndex("by_organizationId_and_slug", (q) =>
            q.eq("organizationId", chat.organizationId).eq("slug", slug)
          )
          .first();
    let target: ChatTarget | null = null;
    if (orchestrator) {
      target = { kind: "orchestrator", orchestratorId: orchestrator._id };
    } else if (role) {
      target = { kind: "role", roleId: role._id };
    } else {
      throw threadError(
        "not_found",
        `switch_chat_to: no orchestrator or agent "${slug.slice(0, SLUG_MAX)}". Use a slug from "Who they can talk to".`
      );
    }
    const resolved = await resolveChatTarget(ctx, chat.organizationId, target);
    const name = resolved.role?.name ?? resolved.orchestrator.name;
    if (
      chat.leadOrchestratorId === resolved.orchestrator._id &&
      chat.chatRoleId === resolved.role?._id
    ) {
      throw threadError(
        "invalid",
        `switch_chat_to: the chat already talks to you (${name}). Just answer.`
      );
    }
    const author = await leadKey(ctx, chat);
    await insertActivity(ctx, chat, {
      type: "message",
      authorKey: author,
      authorId: author,
      body: checkChatMessage(message?.trim() || `Here's ${name}.`),
    });
    const chatWith = storedTarget(resolved);
    await ctx.db.patch("threads", chat._id, {
      chatWith: chatWith ?? undefined,
    });
    await applyChatTarget(ctx, chat, chatWith);
    return { name, slug };
  },
});

const runSwitch = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: SwitchChatInput
): Promise<Record<string, unknown>> => {
  options.turn.toolCalls.push("switch_chat_to");
  try {
    const switched = await ctx.runMutation(
      internal.orchestratorChatSwitch.switchChatTo,
      {
        chatId: options.threadId,
        to: input.to,
        ...(input.message ? { message: input.message } : {}),
      }
    );
    // The handover line is this turn's message.
    options.turn.posted += 1;
    options.turn.actions.push(`Handed the chat to ${switched.name}.`);
    // Over right here: no further step keeps this one "working" while the
    // new one answers.
    options.turn.waited = true;
    options.turn.waitReason = `handed the chat to ${switched.name}`;
    return {
      ok: true,
      next: `${switched.name} answers the person from their next message. Your turn is over: don't post anything else.`,
    };
  } catch (error) {
    return { ok: false, error: toolErrorMessage(error) };
  }
};

/** The chat lead's switch_chat_to tool, in a chat only. */
export const buildChatSwitchTools = (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  chat: boolean
): ToolSet => {
  if (options.agentKey || !chat) {
    return {};
  }
  return {
    switch_chat_to: aiTool({
      description: SWITCH_CHAT_TOOL_DESCRIPTION,
      inputSchema: switchChatToolSchema,
      execute: async (input) => await runSwitch(ctx, options, input),
    }),
  };
};
