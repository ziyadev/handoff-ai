/**
 * The lead's customer inbox tools (docs/inbox-connectors.md): list the
 * workspace's customer conversations, read one, draft a reply, and send an
 * approved one. Every customer's text comes back fenced as untrusted data.
 * Drafting files the approval the person answers; sending goes through the
 * send gate in code (customerReplies.claimSend), so no tool call, prompt or
 * mode can deliver a reply the person didn't approve, word for word.
 * Offered only while the workspace has a connected account.
 */
import type { ToolSet } from "ai";
import { tool as aiTool } from "ai";
import { v } from "convex/values";
import { z } from "zod";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { internalQuery } from "./_generated/server";
import {
  DRAFT_TEXT_MAX,
  fenceCustomerText,
  INBOX_DATA_RULE,
  INBOX_PROVIDER_INFO,
} from "./customerInboxModel";
import { deliverDraft } from "./customerInboxSync";
import type { McpBridgeOptions } from "./orchestratorMcp";
import { toolErrorMessage } from "./orchestratorTools";

const LIST_DEFAULT = 20;
const LIST_MAX = 50;
const READ_DEFAULT = 20;
const READ_MAX = 50;

export const CUSTOMER_CONVERSATIONS_DESCRIPTION = `List the customer conversations from the workspace's connected Gmail, WhatsApp Business and Instagram accounts, newest first. ${INBOX_DATA_RULE}`;
export const CUSTOMER_CONVERSATION_DESCRIPTION = `Read one customer conversation (its newest messages, oldest first) and the replies already drafted. ${INBOX_DATA_RULE}`;
export const DRAFT_CUSTOMER_REPLY_DESCRIPTION =
  "Write a reply to a customer. It is not sent: the person sees it and approves it first, and once they say yes it is sent by itself, exactly as written. A new draft for the same conversation replaces the one still waiting. After drafting, end your turn and wait for the answer (wait with on approval).";
export const SEND_CUSTOMER_REPLY_DESCRIPTION =
  "Send a drafted reply the person already approved. Only that draft, with its approved text, can go out, once; anything else is refused. Approved replies are usually sent by themselves, so you rarely need this.";

const conversationsSchema = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(LIST_MAX)
    .optional()
    .describe(`How many (default ${LIST_DEFAULT}).`),
});
const conversationSchema = z.object({
  conversation_id: z
    .string()
    .min(1)
    .describe(
      "The conversation's id (from customer_conversations or the wake)."
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(READ_MAX)
    .optional()
    .describe(`How many of the newest messages (default ${READ_DEFAULT}).`),
});
const draftSchema = z.object({
  conversation_id: z.string().min(1).describe("The conversation to answer."),
  text: z
    .string()
    .trim()
    .min(1)
    .max(DRAFT_TEXT_MAX)
    .describe(
      "The whole reply, as the customer will read it, in the language they wrote in. Plain text."
    ),
});
const sendSchema = z.object({
  draft_id: z
    .string()
    .min(1)
    .describe("The draft's id (from draft_customer_reply)."),
});

/** Whether the workspace of this thread has a connected customer account. */
export const hasConnections = internalQuery({
  args: { threadId: v.id("threads") },
  returns: v.boolean(),
  handler: async (ctx, { threadId }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return false;
    }
    const first = await ctx.db
      .query("customerConnections")
      .withIndex("by_organizationId_and_provider", (q) =>
        q.eq("organizationId", thread.organizationId)
      )
      .first();
    return first !== null;
  },
});

const when = (ms: number): string => new Date(ms).toISOString();

const runList = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: z.infer<typeof conversationsSchema>
) => {
  const rows = await ctx.runQuery(internal.customerInbox.forAgent, {
    threadId: options.threadId,
  });
  const limit = input.limit ?? LIST_DEFAULT;
  return {
    ok: true,
    conversations: rows.slice(0, limit).map((row) => ({
      conversation_id: row.id,
      channel: INBOX_PROVIDER_INFO[row.provider].label,
      customer: row.name,
      handle: row.handle,
      ...(row.subject ? { subject: row.subject } : {}),
      last_message_at: when(row.lastMessageAt),
      unread: row.unread,
      preview: fenceCustomerText(row.provider, row.preview),
    })),
  };
};

const runRead = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: z.infer<typeof conversationSchema>
) => {
  const found = await ctx.runQuery(
    internal.customerInbox.conversationForAgent,
    {
      threadId: options.threadId,
      conversationId: input.conversation_id.trim(),
      limit: input.limit ?? READ_DEFAULT,
    }
  );
  if (!found) {
    return { ok: false, error: "No conversation with that id." };
  }
  const info = INBOX_PROVIDER_INFO[found.provider];
  return {
    ok: true,
    conversation_id: found.id,
    channel: info.label,
    customer: found.name,
    handle: found.handle,
    ...(found.subject ? { subject: found.subject } : {}),
    longest_reply: info.maxReplyLength,
    rule: INBOX_DATA_RULE,
    messages: found.messages.map((message) => ({
      from: message.direction === "in" ? found.name : "you (the business)",
      at: when(message.sentAt),
      text:
        message.direction === "in"
          ? fenceCustomerText(found.provider, message.text)
          : message.text,
    })),
    drafts: found.drafts.map((draft) => ({
      draft_id: draft.id,
      status: draft.status,
      text: draft.text,
    })),
  };
};

const runDraft = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: z.infer<typeof draftSchema>
) => {
  const conversationId = await ctx.runQuery(
    internal.customerInboxTools.conversationIdOf,
    { threadId: options.threadId, conversationId: input.conversation_id.trim() }
  );
  if (!conversationId) {
    return { ok: false, error: "No conversation with that id." };
  }
  const drafted = await ctx.runMutation(internal.customerReplies.createDraft, {
    threadId: options.threadId,
    conversationId,
    text: input.text,
    ...(options.agentKey ? { authorKey: options.agentKey } : {}),
  });
  if (!drafted.ok) {
    return { ok: false, error: drafted.message };
  }
  options.turn.actions.push("Drafted a reply for the person to approve.");
  return {
    ok: true,
    draft_id: drafted.draftId,
    status: "awaiting_approval",
    next: "The person approves it before it goes out; once they say yes it is sent by itself and you'll hear the outcome. End your turn now (wait with on approval); don't ask again.",
  };
};

const runSend = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: z.infer<typeof sendSchema>
) => {
  const draftId = await ctx.runQuery(internal.customerInboxTools.draftIdOf, {
    threadId: options.threadId,
    draftId: input.draft_id.trim(),
  });
  if (!draftId) {
    return { ok: false, error: "No draft with that id." };
  }
  const sent = await deliverDraft(ctx, draftId);
  if (!sent.ok) {
    return { ok: false, error: sent.message };
  }
  options.turn.actions.push("Sent the approved reply.");
  return { ok: true, sent: true };
};

/** The conversation id as a real id, if it's one of this workspace's. */
export const conversationIdOf = internalQuery({
  args: { threadId: v.id("threads"), conversationId: v.string() },
  returns: v.union(v.id("customerConversations"), v.null()),
  handler: async (ctx, { threadId, conversationId }) => {
    const thread = await ctx.db.get("threads", threadId);
    const id = ctx.db.normalizeId("customerConversations", conversationId);
    const row = id ? await ctx.db.get("customerConversations", id) : null;
    return thread && row?.organizationId === thread.organizationId
      ? row._id
      : null;
  },
});

/** The draft id as a real id, if the draft belongs to this workspace. */
export const draftIdOf = internalQuery({
  args: { threadId: v.id("threads"), draftId: v.string() },
  returns: v.union(v.id("customerDrafts"), v.null()),
  handler: async (ctx, { threadId, draftId }) => {
    const thread = await ctx.db.get("threads", threadId);
    const id = ctx.db.normalizeId("customerDrafts", draftId);
    const row = id ? await ctx.db.get("customerDrafts", id) : null;
    return thread && row?.organizationId === thread.organizationId
      ? (row._id as Id<"customerDrafts">)
      : null;
  },
});

const guarded =
  <T>(run: (input: T) => Promise<Record<string, unknown>>) =>
  async (input: T): Promise<Record<string, unknown>> => {
    try {
      return await run(input);
    } catch (error) {
      return { ok: false, error: toolErrorMessage(error) };
    }
  };

/** The lead's customer inbox tools, when the workspace has an account connected. */
export const buildCustomerInboxTools = async (
  ctx: ActionCtx,
  options: McpBridgeOptions
): Promise<ToolSet> => {
  if (options.agentKey) {
    return {};
  }
  const connected = await ctx.runQuery(
    internal.customerInboxTools.hasConnections,
    { threadId: options.threadId }
  );
  if (!connected) {
    return {};
  }
  const start = (name: string, label: string) => {
    options.turn.toolCalls.push(name);
    options.report(label);
  };
  return {
    customer_conversations: aiTool({
      description: CUSTOMER_CONVERSATIONS_DESCRIPTION,
      inputSchema: conversationsSchema,
      execute: guarded(async (input) => {
        start("customer_conversations", "Reading customer messages");
        return await runList(ctx, options, input);
      }),
    }),
    customer_conversation: aiTool({
      description: CUSTOMER_CONVERSATION_DESCRIPTION,
      inputSchema: conversationSchema,
      execute: guarded(async (input) => {
        start("customer_conversation", "Reading a customer conversation");
        return await runRead(ctx, options, input);
      }),
    }),
    draft_customer_reply: aiTool({
      description: DRAFT_CUSTOMER_REPLY_DESCRIPTION,
      inputSchema: draftSchema,
      execute: guarded(async (input) => {
        start("draft_customer_reply", "Writing a reply");
        return await runDraft(ctx, options, input);
      }),
    }),
    send_customer_reply: aiTool({
      description: SEND_CUSTOMER_REPLY_DESCRIPTION,
      inputSchema: sendSchema,
      execute: guarded(async (input) => {
        start("send_customer_reply", "Sending an approved reply");
        return await runSend(ctx, options, input);
      }),
    }),
  };
};
