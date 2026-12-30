import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import type { SendGateResult } from "./customerInboxModel";
import {
  clip,
  DRAFT_TEXT_MAX,
  draftContentHash,
  INBOX_PROVIDER_INFO,
  PREVIEW_MAX,
  SEND_GATE_MESSAGES,
  sendGate,
} from "./customerInboxModel";
import { resolveInboxApproval } from "./inboxNotify";
import { wakeOrchestrator } from "./orchestratorWake";
import { postEvent } from "./threadCore";

// Replies to customers (docs/inbox-connectors.md): an agent's draft, the
// approval a person answers, and the send gate in code. A draft is written
// once and never edited; its approval (purpose `customer_reply`) names the
// draft and the hash of its recipient and text. Sending claims the draft
// in one transaction (customerInboxModel.sendGate, then `sending` and the
// approval marked used), so one yes delivers one message, and a changed
// or different draft can't ride on it. Imports nothing from threads.ts:
// threads.ts calls settleCustomerReply when a person answers.

/** Pending drafts read per conversation when a new one replaces them. */
const MAX_PENDING_DRAFTS = 10;
/** An approval card's headline names the contact in at most this much. */
const CONTACT_NAME_MAX = 60;
/** The approval card shows this much of the reply (the full text is in the Inbox). */
const APPROVAL_DETAIL_MAX = 1000;
const NAME_MAX = 80;

const supersedePending = async (
  ctx: MutationCtx,
  conversationId: Id<"customerConversations">
): Promise<void> => {
  const recent = await ctx.db
    .query("customerDrafts")
    .withIndex("by_conversationId_and_createdAt", (q) =>
      q.eq("conversationId", conversationId)
    )
    .order("desc")
    .take(MAX_PENDING_DRAFTS);
  const now = Date.now();
  for (const draft of recent) {
    if (draft.status !== "awaiting_approval") {
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: a few drafts per conversation.
    await ctx.db.patch("customerDrafts", draft._id, { status: "superseded" });
    const approval = draft.approvalId
      ? await ctx.db.get("threadActivities", draft.approvalId)
      : null;
    if (approval?.type === "approval" && approval.state === "pending") {
      await ctx.db.patch("threadActivities", approval._id, {
        state: "superseded",
        resolvedAt: now,
      });
      await resolveInboxApproval(ctx, approval._id, draft.authorKey);
    }
  }
};

export type CreateDraftResult =
  | {
      ok: true;
      approvalId: Id<"threadActivities">;
      draftId: Id<"customerDrafts">;
    }
  | { ok: false; message: string };

/**
 * An agent's reply: the draft row, then its approval in the thread (the
 * card the person answers, also in their Inbox). The question and detail
 * are written here from the stored draft, never by the model.
 */
export const createDraft = internalMutation({
  args: {
    threadId: v.id("threads"),
    conversationId: v.id("customerConversations"),
    text: v.string(),
    /** The asking agent; unset = the thread's lead. */
    authorKey: v.optional(v.string()),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      draftId: v.id("customerDrafts"),
      approvalId: v.id("threadActivities"),
    }),
    v.object({ ok: v.literal(false), message: v.string() })
  ),
  handler: async (ctx, args): Promise<CreateDraftResult> => {
    const thread = await ctx.db.get("threads", args.threadId);
    const conversation = await ctx.db.get(
      "customerConversations",
      args.conversationId
    );
    if (!(thread && conversation)) {
      return { ok: false, message: "That conversation isn't there any more." };
    }
    if (conversation.organizationId !== thread.organizationId) {
      return { ok: false, message: "That conversation isn't there any more." };
    }
    const connection = await ctx.db.get(
      "customerConnections",
      conversation.connectionId
    );
    if (!connection) {
      return {
        ok: false,
        message: "That account was disconnected, so it can't send replies.",
      };
    }
    const info = INBOX_PROVIDER_INFO[conversation.provider];
    const text = args.text.trim();
    const max = Math.min(DRAFT_TEXT_MAX, info.maxReplyLength);
    if (text.length === 0) {
      return { ok: false, message: "The reply is empty." };
    }
    if (text.length > max) {
      return {
        ok: false,
        message: `${info.label} takes at most ${max} characters in one reply; this one has ${text.length}. Make it shorter.`,
      };
    }
    await supersedePending(ctx, conversation._id);
    const draftId = await ctx.db.insert("customerDrafts", {
      organizationId: conversation.organizationId,
      connectionId: conversation.connectionId,
      conversationId: conversation._id,
      threadId: thread._id,
      authorKey: args.authorKey ?? "",
      text,
      replyTo: conversation.contact.replyTo,
      contentHash: "",
      status: "awaiting_approval",
      createdAt: Date.now(),
    });
    const contentHash = await draftContentHash({
      draftId,
      connectionId: conversation.connectionId,
      conversationId: conversation._id,
      replyTo: conversation.contact.replyTo,
      text,
    });
    const name = clip(conversation.contact.name, CONTACT_NAME_MAX);
    const asked: { activityId: Id<"threadActivities"> } = await ctx.runMutation(
      internal.threadOps.requestApproval,
      {
        threadId: thread._id,
        question: `I'm about to send this ${info.noun} to ${name} on ${info.label}.`,
        detail: clip(text, APPROVAL_DETAIL_MAX),
        ...(args.authorKey ? { authorKey: args.authorKey } : {}),
        purpose: { kind: "customer_reply", draftId, contentHash },
        canUndo: false,
      }
    );
    const approval = await ctx.db.get("threadActivities", asked.activityId);
    await ctx.db.patch("customerDrafts", draftId, {
      contentHash,
      approvalId: asked.activityId,
      authorKey: approval?.type === "approval" ? approval.authorId : "",
    });
    return { ok: true, draftId, approvalId: asked.activityId };
  },
});

/** What a claimed draft is sent with. */
export interface ClaimedSend {
  connectionId: Id<"customerConnections">;
  draftId: Id<"customerDrafts">;
  target: {
    conversationExternalId: string;
    replyRef?: string;
    replyTo: string;
    subject?: string;
  };
  text: string;
}

const claimedValidator = v.object({
  connectionId: v.id("customerConnections"),
  draftId: v.id("customerDrafts"),
  target: v.object({
    conversationExternalId: v.string(),
    replyRef: v.optional(v.string()),
    replyTo: v.string(),
    subject: v.optional(v.string()),
  }),
  text: v.string(),
});

type GateRefusal = Exclude<SendGateResult, { ok: true }>["reason"];
const gateReasonValidator = v.union(
  v.literal("no_approval"),
  v.literal("waiting"),
  v.literal("denied"),
  v.literal("used"),
  v.literal("wrong_draft"),
  v.literal("changed"),
  v.literal("not_sendable")
);

export type ClaimResult =
  | { ok: true; send: ClaimedSend }
  | { ok: false; message: string; reason: GateRefusal | "missing" };

/**
 * The send gate, in one transaction: the draft's approval must be this
 * draft's, for its current text and recipient, approved and unused
 * (customerInboxModel.sendGate). On a pass the draft becomes `sending` and
 * the approval is used, so a second claim (the scheduled send and the
 * agent's tool racing) finds nothing to send.
 */
export const claimSend = internalMutation({
  args: { draftId: v.id("customerDrafts") },
  returns: v.union(
    v.object({ ok: v.literal(true), send: claimedValidator }),
    v.object({
      ok: v.literal(false),
      reason: v.union(gateReasonValidator, v.literal("missing")),
      message: v.string(),
    })
  ),
  handler: async (ctx, { draftId }): Promise<ClaimResult> => {
    const draft = await ctx.db.get("customerDrafts", draftId);
    const conversation = draft
      ? await ctx.db.get("customerConversations", draft.conversationId)
      : null;
    if (!(draft && conversation)) {
      return {
        ok: false,
        reason: "missing",
        message: "That draft isn't there any more.",
      };
    }
    const approval = draft.approvalId
      ? await ctx.db.get("threadActivities", draft.approvalId)
      : null;
    const hash = await draftContentHash({
      draftId: draft._id,
      connectionId: draft.connectionId,
      conversationId: draft.conversationId,
      replyTo: draft.replyTo,
      text: draft.text,
    });
    const gate = sendGate({
      approval:
        approval?.type === "approval"
          ? {
              _id: approval._id,
              type: approval.type,
              state: approval.state,
              consumedAt: approval.consumedAt,
              purpose: approval.purpose,
            }
          : null,
      draft: { _id: draft._id, status: draft.status },
      hash,
    });
    if (!gate.ok) {
      return {
        ok: false,
        reason: gate.reason,
        message: SEND_GATE_MESSAGES[gate.reason],
      };
    }
    const now = Date.now();
    await ctx.db.patch("customerDrafts", draft._id, { status: "sending" });
    if (approval) {
      await ctx.db.patch("threadActivities", approval._id, { consumedAt: now });
    }
    return {
      ok: true,
      send: {
        draftId: draft._id,
        connectionId: draft.connectionId,
        text: draft.text,
        target: {
          conversationExternalId: conversation.externalId,
          replyTo: draft.replyTo,
          ...(conversation.subject ? { subject: conversation.subject } : {}),
          ...(conversation.replyRef ? { replyRef: conversation.replyRef } : {}),
        },
      },
    };
  },
});

const outcomeText = (
  draft: Doc<"customerDrafts">,
  contactName: string,
  label: string,
  approverName: string | undefined
): string => {
  const who = approverName ? `${approverName} approved, and ` : "";
  return draft.status === "sent"
    ? `${who}the reply to ${contactName} on ${label} was sent.`
    : `${who}the reply to ${contactName} on ${label} didn't go out: ${draft.error ?? "the send failed"}. Nothing was sent; write a new draft to try again.`;
};

/**
 * After the provider answered: the draft's outcome, the sent message in
 * the conversation, a line in the thread, and (when a person's yes sent
 * it) the asker woken with the outcome.
 */
export const finishSend = internalMutation({
  args: {
    draftId: v.id("customerDrafts"),
    externalId: v.optional(v.string()),
    error: v.optional(v.string()),
    /** Set when a person's yes sent it (the asker hears the outcome). */
    approverName: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { draftId, externalId, error, approverName }) => {
    const draft = await ctx.db.get("customerDrafts", draftId);
    if (draft?.status !== "sending") {
      return null;
    }
    const conversation = await ctx.db.get(
      "customerConversations",
      draft.conversationId
    );
    const connection = await ctx.db.get(
      "customerConnections",
      draft.connectionId
    );
    const now = Date.now();
    const sent = externalId !== undefined && error === undefined;
    await ctx.db.patch(
      "customerDrafts",
      draft._id,
      sent
        ? { status: "sent", sentAt: now, sentExternalId: externalId }
        : { status: "failed", error: clip(error ?? "The send failed.", 300) }
    );
    if (sent && conversation) {
      await ctx.db.insert("customerMessages", {
        organizationId: draft.organizationId,
        conversationId: conversation._id,
        externalId,
        direction: "out",
        from: {
          name: clip(connection?.account.name ?? "You", NAME_MAX),
          handle: connection?.account.address ?? "",
        },
        text: draft.text,
        sentAt: now,
        draftId: draft._id,
      });
      await ctx.db.patch("customerConversations", conversation._id, {
        preview: clip(draft.text, PREVIEW_MAX),
        lastMessageAt: Math.max(conversation.lastMessageAt, now),
        unread: 0,
      });
    }
    const thread = await ctx.db.get("threads", draft.threadId);
    const updated = await ctx.db.get("customerDrafts", draft._id);
    if (!(thread && updated && conversation)) {
      return null;
    }
    const { label } = INBOX_PROVIDER_INFO[conversation.provider];
    const name = clip(conversation.contact.name, CONTACT_NAME_MAX);
    await postEvent(ctx, thread, {
      actorId: draft.authorKey,
      kind: "status",
      text: sent
        ? `sent the reply to ${name} on ${label}`
        : `couldn't send the reply to ${name} on ${label}`,
    });
    if (approverName !== undefined) {
      await wakeOrchestrator(ctx, thread._id, {
        kind: "approval",
        text: outcomeText(updated, name, label, approverName),
        payload: {
          ...(draft.approvalId ? { activityId: draft.approvalId } : {}),
          approved: true,
        },
      });
    }
    return null;
  },
});

/**
 * A person answered a reply's approval (threads.answerApproval): a yes
 * schedules the send (the gate runs again there), a no marks the draft.
 */
export const settleCustomerReply = async (
  ctx: MutationCtx,
  approvalId: Id<"threadActivities">,
  purpose: { draftId: Id<"customerDrafts"> },
  outcome: { approve: boolean; approverName: string }
): Promise<void> => {
  const draft = await ctx.db.get("customerDrafts", purpose.draftId);
  if (draft?.approvalId !== approvalId) {
    return;
  }
  if (!outcome.approve) {
    if (draft.status === "awaiting_approval") {
      await ctx.db.patch("customerDrafts", draft._id, { status: "denied" });
    }
    return;
  }
  await ctx.scheduler.runAfter(0, internal.customerInboxSync.deliverApproved, {
    draftId: draft._id,
    approverName: outcome.approverName,
  });
};
