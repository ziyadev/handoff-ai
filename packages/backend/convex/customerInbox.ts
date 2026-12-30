import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { removeCustomerConnection } from "./customerInboxCleanup";
import type { InboxProvider } from "./customerInboxModel";
import {
  AGENT_HANDOFFS_PER_SYNC,
  clip,
  fenceCustomerText,
  INBOX_DATA_RULE,
  INBOX_PROVIDER_INFO,
  inboxConnectionStatusValidator,
  inboxContactValidator,
  inboxDirectionValidator,
  inboxDraftStatusValidator,
  inboxProviderValidator,
  MAX_INBOX_CONNECTIONS,
  MESSAGE_TEXT_MAX,
  nextSyncDelay,
  PREVIEW_MAX,
  STORED_MESSAGES_MAX,
  SYNC_LEASE_MS,
  SYNC_STAGGER_MS,
  SYNC_SWEEP_BATCH,
} from "./customerInboxModel";
import { wakeOrchestrator } from "./orchestratorWake";
import { hasCapability } from "./permissions";
import { createThread, postEvent } from "./threadCore";
import { TITLE_MAX, threadKey } from "./threadModel";
import { requireActive, requirePermission, resolveActive } from "./workspaces";

// The customer inbox (docs/inbox-connectors.md): a workspace's Gmail,
// WhatsApp Business and Instagram accounts, their conversations, and the
// hand-off to agents. Public functions return safe fields only: credentials
// live encrypted in customerSecrets and are read by actions alone
// (customerInboxSync.ts). Incoming text reaches agents fenced as untrusted
// data. Replies and the send gate: customerReplies.ts.

const MANAGE = { integration: ["manage"] };
const CONVERSATIONS_MAX = 50;
const MESSAGES_SHOWN = 50;
const DRAFTS_SHOWN = 10;
const NAME_MAX = 80;
const SUBJECT_MAX = 200;
/** A wake quotes this much of the newest message. */
const WAKE_QUOTE_MAX = 1200;
/** Rows deleted per batch when an account is disconnected. */
const PURGE_BATCH = 200;
const CLOSED_STATUSES = new Set(["done", "failed", "cancelled"]);
const WHITESPACE = /\s+/gu;

const connectionView = v.object({
  id: v.id("customerConnections"),
  provider: inboxProviderValidator,
  account: v.object({ name: v.string(), address: v.string() }),
  status: inboxConnectionStatusValidator,
  error: v.union(v.string(), v.null()),
  autoDraft: v.boolean(),
  delivery: v.union(v.literal("poll"), v.literal("push")),
  lastSyncAt: v.union(v.number(), v.null()),
  connectedAt: v.number(),
  canManage: v.boolean(),
});

const conversationView = v.object({
  id: v.id("customerConversations"),
  provider: inboxProviderValidator,
  contact: inboxContactValidator,
  subject: v.union(v.string(), v.null()),
  preview: v.string(),
  lastMessageAt: v.number(),
  unread: v.number(),
  threadId: v.union(v.id("threads"), v.null()),
  /** A reply is waiting for a person's yes. */
  awaitingApproval: v.boolean(),
});

const draftView = v.object({
  id: v.id("customerDrafts"),
  text: v.string(),
  status: inboxDraftStatusValidator,
  approvalId: v.union(v.id("threadActivities"), v.null()),
  createdAt: v.number(),
  sentAt: v.union(v.number(), v.null()),
  error: v.union(v.string(), v.null()),
});

const messageView = v.object({
  id: v.id("customerMessages"),
  direction: inboxDirectionValidator,
  from: v.object({ name: v.string(), handle: v.string() }),
  text: v.string(),
  sentAt: v.number(),
});

const activeOrg = async (ctx: QueryCtx | MutationCtx) => {
  const current = await resolveActive(ctx);
  return current?.access
    ? {
        organizationId: current.access.organization.id,
        userId: current.userId,
        canManage: hasCapability(current.permissions, "integration:manage"),
      }
    : null;
};

/** A connection of the active workspace the caller may manage, or throws. */
const requireManaged = async (
  ctx: MutationCtx,
  connectionId: Id<"customerConnections">
): Promise<Doc<"customerConnections">> => {
  const current = await requirePermission(ctx, MANAGE);
  const connection = await ctx.db.get("customerConnections", connectionId);
  if (connection?.organizationId !== current.access.organization.id) {
    throw new ConvexError("That account isn't connected.");
  }
  return connection;
};

const latestDraft = async (
  ctx: QueryCtx,
  conversationId: Id<"customerConversations">
) =>
  await ctx.db
    .query("customerDrafts")
    .withIndex("by_conversationId_and_createdAt", (q) =>
      q.eq("conversationId", conversationId)
    )
    .order("desc")
    .first();

// ---- Public: what the web app shows --------------------------------------------------

export const connections = query({
  args: {},
  returns: v.array(connectionView),
  handler: async (ctx) => {
    const current = await activeOrg(ctx);
    if (!current) {
      return [];
    }
    const rows = await ctx.db
      .query("customerConnections")
      .withIndex("by_organizationId_and_provider", (q) =>
        q.eq("organizationId", current.organizationId)
      )
      .take(MAX_INBOX_CONNECTIONS);
    return rows.map((row) => ({
      id: row._id,
      provider: row.provider,
      account: { name: row.account.name, address: row.account.address },
      status: row.status,
      error: row.error ?? null,
      autoDraft: row.autoDraft,
      delivery: INBOX_PROVIDER_INFO[row.provider].delivery,
      lastSyncAt: row.lastSyncAt ?? null,
      connectedAt: row.connectedAt,
      canManage: current.canManage,
    }));
  },
});

export const conversations = query({
  args: {},
  returns: v.array(conversationView),
  handler: async (ctx) => {
    const current = await activeOrg(ctx);
    if (!current) {
      return [];
    }
    const rows = await ctx.db
      .query("customerConversations")
      .withIndex("by_organizationId_and_lastMessageAt", (q) =>
        q.eq("organizationId", current.organizationId)
      )
      .order("desc")
      .take(CONVERSATIONS_MAX);
    return await Promise.all(
      rows.map(async (row) => {
        const draft = await latestDraft(ctx, row._id);
        return {
          id: row._id,
          provider: row.provider,
          contact: row.contact,
          subject: row.subject ?? null,
          preview: row.preview,
          lastMessageAt: row.lastMessageAt,
          unread: row.unread,
          threadId: row.threadId ?? null,
          awaitingApproval: draft?.status === "awaiting_approval",
        };
      })
    );
  },
});

export const conversationDetail = query({
  args: { conversationId: v.id("customerConversations") },
  returns: v.union(
    v.null(),
    v.object({
      conversation: conversationView,
      messages: v.array(messageView),
      drafts: v.array(draftView),
      /** The task answering it ("HND-12"), if any. */
      taskKey: v.union(v.string(), v.null()),
    })
  ),
  handler: async (ctx, { conversationId }) => {
    const current = await activeOrg(ctx);
    const row = await ctx.db.get("customerConversations", conversationId);
    if (!(current && row) || row.organizationId !== current.organizationId) {
      return null;
    }
    const task = row.threadId
      ? await ctx.db.get("threads", row.threadId)
      : null;
    const [messages, drafts] = await Promise.all([
      ctx.db
        .query("customerMessages")
        .withIndex("by_conversationId_and_sentAt", (q) =>
          q.eq("conversationId", conversationId)
        )
        .order("desc")
        .take(MESSAGES_SHOWN),
      ctx.db
        .query("customerDrafts")
        .withIndex("by_conversationId_and_createdAt", (q) =>
          q.eq("conversationId", conversationId)
        )
        .order("desc")
        .take(DRAFTS_SHOWN),
    ]);
    return {
      taskKey: task ? threadKey(task.number) : null,
      conversation: {
        id: row._id,
        provider: row.provider,
        contact: row.contact,
        subject: row.subject ?? null,
        preview: row.preview,
        lastMessageAt: row.lastMessageAt,
        unread: row.unread,
        threadId: row.threadId ?? null,
        awaitingApproval: drafts[0]?.status === "awaiting_approval",
      },
      messages: messages.reverse().map((message) => ({
        id: message._id,
        direction: message.direction,
        from: message.from,
        text: message.text,
        sentAt: message.sentAt,
      })),
      drafts: drafts.map((draft) => ({
        id: draft._id,
        text: draft.text,
        status: draft.status,
        approvalId: draft.approvalId ?? null,
        createdAt: draft.createdAt,
        sentAt: draft.sentAt ?? null,
        error: draft.error ?? null,
      })),
    };
  },
});

export const markRead = mutation({
  args: { conversationId: v.id("customerConversations") },
  returns: v.null(),
  handler: async (ctx, { conversationId }) => {
    const current = await requireActive(ctx);
    const row = await ctx.db.get("customerConversations", conversationId);
    if (row?.organizationId === current.access.organization.id && row.unread) {
      await ctx.db.patch("customerConversations", conversationId, {
        unread: 0,
      });
    }
    return null;
  },
});

export const setAutoDraft = mutation({
  args: { connectionId: v.id("customerConnections"), autoDraft: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { connectionId, autoDraft }) => {
    await requireManaged(ctx, connectionId);
    await ctx.db.patch("customerConnections", connectionId, { autoDraft });
    return null;
  },
});

/** "Check now": polls the account right away. */
export const syncNow = mutation({
  args: { connectionId: v.id("customerConnections") },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    const connection = await requireManaged(ctx, connectionId);
    if (connection.syncState !== "polling") {
      return null;
    }
    await ctx.db.patch("customerConnections", connectionId, {
      nextSyncAt: Date.now() + SYNC_LEASE_MS,
    });
    await ctx.scheduler.runAfter(0, internal.customerInboxSync.sync, {
      connectionId,
    });
    return null;
  },
});

/** "Ask an agent to reply": hands the conversation to an agent now. */
export const askAgent = mutation({
  args: { conversationId: v.id("customerConversations") },
  returns: v.union(v.id("threads"), v.null()),
  handler: async (ctx, { conversationId }) => {
    const current = await requireActive(ctx);
    const row = await ctx.db.get("customerConversations", conversationId);
    if (row?.organizationId !== current.access.organization.id) {
      throw new ConvexError("That conversation isn't there any more.");
    }
    const connection = await ctx.db.get(
      "customerConnections",
      row.connectionId
    );
    if (!connection) {
      throw new ConvexError("That account was disconnected.");
    }
    return await handOff(ctx, connection, row, current.userId);
  },
});

/** Disconnects an account: its credentials now, its stored messages in batches. */
export const disconnect = mutation({
  args: { connectionId: v.id("customerConnections") },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    await requireManaged(ctx, connectionId);
    await removeCustomerConnection(ctx, connectionId);
    return null;
  },
});

// ---- Hand-off to agents ----------------------------------------------------------------

const isOpen = (thread: Doc<"threads"> | null): thread is Doc<"threads"> =>
  thread !== null && !CLOSED_STATUSES.has(thread.status);

const newestInbound = async (
  ctx: MutationCtx,
  conversationId: Id<"customerConversations">
) => {
  const recent = await ctx.db
    .query("customerMessages")
    .withIndex("by_conversationId_and_sentAt", (q) =>
      q.eq("conversationId", conversationId)
    )
    .order("desc")
    .take(MESSAGES_SHOWN);
  return recent.find((message) => message.direction === "in") ?? null;
};

/**
 * The wake an agent gets for a customer's message: who and where, what to
 * do, and the message itself fenced as data, last, so the wake's length
 * cap never cuts the closing tag.
 */
export const customerWakeText = (input: {
  conversationId: string;
  key: string;
  latest: string;
  name: string;
  provider: InboxProvider;
}): string => {
  const info = INBOX_PROVIDER_INFO[input.provider];
  const header = `${input.key}: a new ${info.noun} from ${clip(input.name, NAME_MAX)} on ${info.label} (conversation_id: ${input.conversationId}). Read it with customer_conversation, then write the reply with draft_customer_reply; the person approves it before it goes out, and it is sent by itself once they do. If no reply is needed, say why and set the thread done. ${INBOX_DATA_RULE} The newest message:`;
  return `${header}\n${fenceCustomerText(input.provider, clip(input.latest, WAKE_QUOTE_MAX))}`;
};

/**
 * Gives a conversation to an agent: wakes the lead of its open task, or
 * opens one (on the connecting member's AI account) and wakes its lead.
 */
const handOff = async (
  ctx: MutationCtx,
  connection: Doc<"customerConnections">,
  row: Doc<"customerConversations">,
  requestedBy?: string
): Promise<Id<"threads"> | null> => {
  const latest = await newestInbound(ctx, row._id);
  const existing = row.threadId
    ? await ctx.db.get("threads", row.threadId)
    : null;
  const info = INBOX_PROVIDER_INFO[row.provider];
  let thread: Doc<"threads">;
  if (isOpen(existing)) {
    thread = existing;
  } else {
    thread = await createThread(ctx, {
      organizationId: row.organizationId,
      title: clip(
        `Reply to ${clip(row.contact.name, NAME_MAX)} on ${info.label}`,
        TITLE_MAX
      ),
      status: "todo",
      source: { kind: "customer", label: info.label },
      repository: null,
      createdBy: requestedBy ?? connection.connectedBy,
    });
    await postEvent(ctx, thread, {
      kind: "opened",
      text: `opened from a new ${info.label} ${info.noun}`,
    });
  }
  await ctx.db.patch("customerConversations", row._id, {
    threadId: thread._id,
    needsAgent: false,
  });
  await wakeOrchestrator(ctx, thread._id, {
    kind: "customer-message",
    text: customerWakeText({
      conversationId: row._id,
      key: threadKey(thread.number),
      latest: latest?.text ?? row.preview,
      name: row.contact.name,
      provider: row.provider,
    }),
    payload: { conversationId: row._id },
  });
  return thread._id;
};

/** Hands at most AGENT_HANDOFFS_PER_SYNC waiting conversations to agents. */
const handOffWaiting = async (
  ctx: MutationCtx,
  connection: Doc<"customerConnections">
): Promise<number> => {
  if (!connection.autoDraft) {
    return 0;
  }
  const waiting = await ctx.db
    .query("customerConversations")
    .withIndex("by_connectionId_and_needsAgent", (q) =>
      q.eq("connectionId", connection._id).eq("needsAgent", true)
    )
    .take(AGENT_HANDOFFS_PER_SYNC);
  for (const row of waiting) {
    // biome-ignore lint/performance/noAwaitInLoops: at most AGENT_HANDOFFS_PER_SYNC.
    await handOff(ctx, connection, row);
  }
  return waiting.length;
};

// ---- Ingest (polls and webhooks) -------------------------------------------------------

const incomingMessage = v.object({
  externalId: v.string(),
  direction: inboxDirectionValidator,
  from: v.object({ name: v.string(), handle: v.string() }),
  text: v.string(),
  sentAt: v.number(),
  replyRef: v.optional(v.string()),
});

const incomingConversation = v.object({
  externalId: v.string(),
  contact: v.optional(inboxContactValidator),
  subject: v.optional(v.string()),
  version: v.optional(v.string()),
  messages: v.array(incomingMessage),
});

type IncomingConversation = typeof incomingConversation.type;

const pruneOld = async (
  ctx: MutationCtx,
  conversationId: Id<"customerConversations">
): Promise<void> => {
  const kept = await ctx.db
    .query("customerMessages")
    .withIndex("by_conversationId_and_sentAt", (q) =>
      q.eq("conversationId", conversationId)
    )
    .order("desc")
    .take(STORED_MESSAGES_MAX + MESSAGES_SHOWN);
  for (const message of kept.slice(STORED_MESSAGES_MAX)) {
    // biome-ignore lint/performance/noAwaitInLoops: bounded by the take above.
    await ctx.db.delete("customerMessages", message._id);
  }
};

const cleanContact = (contact: IncomingConversation["contact"]) =>
  contact
    ? {
        name: clip(contact.name.trim() || contact.handle, NAME_MAX),
        handle: clip(contact.handle, NAME_MAX),
        replyTo: contact.replyTo,
      }
    : undefined;

type IncomingMessage = IncomingConversation["messages"][number];

/** Inserts the messages not stored yet (deduplicated by the provider's id). */
const storeMessages = async (
  ctx: MutationCtx,
  connection: Doc<"customerConnections">,
  conversationId: Id<"customerConversations">,
  messages: readonly IncomingMessage[]
): Promise<{
  count: number;
  last?: IncomingMessage;
  lastInbound?: IncomingMessage;
  newInbound: number;
}> => {
  const sorted = [...messages].sort((a, b) => a.sentAt - b.sentAt);
  let newInbound = 0;
  let last: IncomingMessage | undefined;
  let lastInbound: IncomingMessage | undefined;
  for (const message of sorted) {
    // biome-ignore lint/performance/noAwaitInLoops: at most SYNC_MESSAGES_MAX per conversation.
    const seen = await ctx.db
      .query("customerMessages")
      .withIndex("by_conversationId_and_externalId", (q) =>
        q
          .eq("conversationId", conversationId)
          .eq("externalId", message.externalId)
      )
      .first();
    last = message;
    if (message.direction === "in") {
      lastInbound = message;
    }
    if (seen) {
      continue;
    }
    await ctx.db.insert("customerMessages", {
      organizationId: connection.organizationId,
      conversationId,
      externalId: message.externalId,
      direction: message.direction,
      from: {
        name: clip(message.from.name, NAME_MAX),
        handle: clip(message.from.handle, NAME_MAX),
      },
      text: clip(message.text, MESSAGE_TEXT_MAX),
      sentAt: message.sentAt,
    });
    if (message.direction === "in") {
      newInbound += 1;
    }
  }
  return { count: sorted.length, last, lastInbound, newInbound };
};

/**
 * Stores one conversation's messages (deduplicated by the provider's id)
 * and returns how many new inbound ones arrived.
 */
const ingestOne = async (
  ctx: MutationCtx,
  connection: Doc<"customerConnections">,
  incoming: IncomingConversation
): Promise<number> => {
  const existing = await ctx.db
    .query("customerConversations")
    .withIndex("by_connectionId_and_externalId", (q) =>
      q.eq("connectionId", connection._id).eq("externalId", incoming.externalId)
    )
    .unique();
  const contact = cleanContact(incoming.contact) ?? existing?.contact;
  if (!contact) {
    // Only our own messages so far: nobody to show or answer yet.
    return 0;
  }
  const conversationId =
    existing?._id ??
    (await ctx.db.insert("customerConversations", {
      organizationId: connection.organizationId,
      connectionId: connection._id,
      provider: connection.provider,
      externalId: incoming.externalId,
      contact,
      preview: "",
      lastMessageAt: 0,
      unread: 0,
      needsAgent: false,
    }));
  const { newInbound, last, lastInbound, count } = await storeMessages(
    ctx,
    connection,
    conversationId,
    incoming.messages
  );
  const current = await ctx.db.get("customerConversations", conversationId);
  if (!current) {
    return 0;
  }
  const newer = last !== undefined && last.sentAt >= current.lastMessageAt;
  await ctx.db.patch("customerConversations", conversationId, {
    contact,
    ...(incoming.subject
      ? { subject: clip(incoming.subject, SUBJECT_MAX) }
      : {}),
    ...(incoming.version ? { version: incoming.version } : {}),
    ...(newer && last
      ? {
          preview: clip(last.text.replace(WHITESPACE, " "), PREVIEW_MAX),
          lastMessageAt: last.sentAt,
        }
      : {}),
    ...(lastInbound
      ? {
          lastInboundAt: Math.max(
            current.lastInboundAt ?? 0,
            lastInbound.sentAt
          ),
          ...(lastInbound.replyRef ? { replyRef: lastInbound.replyRef } : {}),
        }
      : {}),
    ...(newInbound > 0
      ? {
          unread: current.unread + newInbound,
          needsAgent: connection.autoDraft,
        }
      : {}),
  });
  if (count > 0) {
    await pruneOld(ctx, conversationId);
  }
  return newInbound;
};

/**
 * What a poll or a webhook found: conversations upserted, then the ones
 * with new customer messages handed to agents (bounded per call; the rest
 * wait for the next sync).
 */
export const ingest = internalMutation({
  args: {
    connectionId: v.id("customerConnections"),
    conversations: v.array(incomingConversation),
  },
  returns: v.object({ newMessages: v.number(), handedOff: v.number() }),
  handler: async (ctx, { connectionId, conversations: incoming }) => {
    const connection = await ctx.db.get("customerConnections", connectionId);
    if (!connection) {
      return { newMessages: 0, handedOff: 0 };
    }
    let newMessages = 0;
    for (const item of incoming) {
      // biome-ignore lint/performance/noAwaitInLoops: at most SYNC_CONVERSATIONS_MAX.
      newMessages += await ingestOne(ctx, connection, item);
    }
    const handedOff = await handOffWaiting(ctx, connection);
    return { newMessages, handedOff };
  },
});

// ---- Internal: sync bookkeeping ----------------------------------------------------------

export const connectionForSync = internalQuery({
  args: { connectionId: v.id("customerConnections") },
  returns: v.union(
    v.null(),
    v.object({
      provider: inboxProviderValidator,
      status: inboxConnectionStatusValidator,
      account: v.object({
        name: v.string(),
        address: v.string(),
        externalId: v.optional(v.string()),
      }),
      syncedUntil: v.union(v.number(), v.null()),
      connectedAt: v.number(),
      secretsEnc: v.union(v.string(), v.null()),
    })
  ),
  handler: async (ctx, { connectionId }) => {
    const connection = await ctx.db.get("customerConnections", connectionId);
    if (!connection) {
      return null;
    }
    const secrets = await ctx.db
      .query("customerSecrets")
      .withIndex("by_connectionId", (q) => q.eq("connectionId", connectionId))
      .first();
    return {
      provider: connection.provider,
      status: connection.status,
      account: connection.account,
      syncedUntil: connection.syncedUntil ?? null,
      connectedAt: connection.connectedAt,
      secretsEnc: secrets?.secretsEnc ?? null,
    };
  },
});

/** Stored versions of these conversations (a poll skips the unchanged ones). */
export const knownVersions = internalQuery({
  args: {
    connectionId: v.id("customerConnections"),
    externalIds: v.array(v.string()),
  },
  returns: v.array(v.union(v.string(), v.null())),
  handler: async (ctx, { connectionId, externalIds }) =>
    await Promise.all(
      externalIds.map(async (externalId) => {
        const row = await ctx.db
          .query("customerConversations")
          .withIndex("by_connectionId_and_externalId", (q) =>
            q.eq("connectionId", connectionId).eq("externalId", externalId)
          )
          .unique();
        return row?.version ?? null;
      })
    ),
});

export const saveSecrets = internalMutation({
  args: {
    connectionId: v.id("customerConnections"),
    secretsEnc: v.string(),
    keyVersion: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { connectionId, secretsEnc, keyVersion }) => {
    const existing = await ctx.db
      .query("customerSecrets")
      .withIndex("by_connectionId", (q) => q.eq("connectionId", connectionId))
      .first();
    if (existing) {
      await ctx.db.patch("customerSecrets", existing._id, {
        secretsEnc,
        keyVersion,
      });
    } else if (await ctx.db.get("customerConnections", connectionId)) {
      await ctx.db.insert("customerSecrets", {
        connectionId,
        secretsEnc,
        keyVersion,
      });
    }
    return null;
  },
});

/** A poll's outcome: the next sync's time (backing off on failures), or a stop. */
export const recordSync = internalMutation({
  args: {
    connectionId: v.id("customerConnections"),
    ok: v.boolean(),
    error: v.optional(v.string()),
    /** The provider refused the credentials: stop until the person reconnects. */
    authFailed: v.optional(v.boolean()),
    syncedUntil: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(
      "customerConnections",
      args.connectionId
    );
    if (!connection) {
      return null;
    }
    const now = Date.now();
    if (args.ok) {
      await ctx.db.patch("customerConnections", connection._id, {
        status: "active",
        error: undefined,
        syncFailures: 0,
        lastSyncAt: now,
        nextSyncAt: now + nextSyncDelay(0),
        ...(args.syncedUntil === undefined
          ? {}
          : { syncedUntil: args.syncedUntil }),
      });
      return null;
    }
    if (args.authFailed) {
      await ctx.db.patch("customerConnections", connection._id, {
        status: "auth-expired",
        error: clip(args.error ?? "The account refused Handoff's access.", 300),
        syncState: "stopped",
      });
      return null;
    }
    const failures = connection.syncFailures + 1;
    await ctx.db.patch("customerConnections", connection._id, {
      status: "error",
      error: clip(args.error ?? "Couldn't check for new messages.", 300),
      syncFailures: failures,
      nextSyncAt: now + nextSyncDelay(failures),
    });
    return null;
  },
});

/**
 * Cron (each minute): starts the polls that are due, at most
 * SYNC_SWEEP_BATCH, spread out. Each gets a lease (nextSyncAt moves ahead)
 * so a slow poll isn't started twice; its outcome sets the real next time.
 */
export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const due = await ctx.db
      .query("customerConnections")
      .withIndex("by_syncState_and_nextSyncAt", (q) =>
        q.eq("syncState", "polling").lte("nextSyncAt", now)
      )
      .take(SYNC_SWEEP_BATCH);
    let index = 0;
    for (const connection of due) {
      // biome-ignore lint/performance/noAwaitInLoops: at most SYNC_SWEEP_BATCH rows.
      await ctx.db.patch("customerConnections", connection._id, {
        nextSyncAt: now + SYNC_LEASE_MS,
      });
      await ctx.scheduler.runAfter(
        index * SYNC_STAGGER_MS,
        internal.customerInboxSync.sync,
        { connectionId: connection._id }
      );
      index += 1;
    }
    return null;
  },
});

/** A disconnected account's conversations, messages and drafts, in batches. */
export const purge = internalMutation({
  args: { connectionId: v.id("customerConnections") },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    const first = await ctx.db
      .query("customerConversations")
      .withIndex("by_connectionId_and_externalId", (q) =>
        q.eq("connectionId", connectionId)
      )
      .first();
    if (!first) {
      return null;
    }
    const [messages, drafts] = await Promise.all([
      ctx.db
        .query("customerMessages")
        .withIndex("by_conversationId_and_sentAt", (q) =>
          q.eq("conversationId", first._id)
        )
        .take(PURGE_BATCH),
      ctx.db
        .query("customerDrafts")
        .withIndex("by_conversationId_and_createdAt", (q) =>
          q.eq("conversationId", first._id)
        )
        .take(PURGE_BATCH),
    ]);
    await Promise.all([
      ...messages.map((row) => ctx.db.delete("customerMessages", row._id)),
      ...drafts.map((row) => ctx.db.delete("customerDrafts", row._id)),
    ]);
    if (messages.length < PURGE_BATCH && drafts.length < PURGE_BATCH) {
      await ctx.db.delete("customerConversations", first._id);
    }
    await ctx.scheduler.runAfter(0, internal.customerInbox.purge, {
      connectionId,
    });
    return null;
  },
});

// ---- Internal: connecting ------------------------------------------------------------------

export const viewer = internalQuery({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      userId: v.string(),
      organizationId: v.string(),
      canManage: v.boolean(),
    })
  ),
  handler: async (ctx) => await activeOrg(ctx),
});

const syncStateFor = (
  status: Doc<"customerConnections">["status"],
  polling: boolean
): Doc<"customerConnections">["syncState"] => {
  if (status !== "active") {
    return "stopped";
  }
  return polling ? "polling" : "push";
};

/**
 * A new connection (or a reconnect of the same account: the existing row
 * keeps its conversations). `connecting` until a sign-in finishes.
 */
export const saveConnection = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    provider: inboxProviderValidator,
    account: v.object({
      name: v.string(),
      address: v.string(),
      externalId: v.optional(v.string()),
    }),
    status: inboxConnectionStatusValidator,
    publicId: v.string(),
    secretsEnc: v.string(),
    keyVersion: v.number(),
  },
  returns: v.id("customerConnections"),
  handler: async (ctx, args) => {
    const sameProvider = await ctx.db
      .query("customerConnections")
      .withIndex("by_organizationId_and_provider", (q) =>
        q
          .eq("organizationId", args.organizationId)
          .eq("provider", args.provider)
      )
      .take(MAX_INBOX_CONNECTIONS);
    const same = sameProvider.find(
      (row) =>
        row.account.address !== "" &&
        row.account.address === args.account.address
    );
    const now = Date.now();
    const polling = INBOX_PROVIDER_INFO[args.provider].delivery === "poll";
    const fields = {
      account: {
        name: clip(args.account.name, NAME_MAX),
        address: clip(args.account.address, NAME_MAX),
        ...(args.account.externalId
          ? { externalId: args.account.externalId }
          : {}),
      },
      status: args.status,
      error: undefined,
      syncState: syncStateFor(args.status, polling),
      nextSyncAt: now,
      syncFailures: 0,
    };
    let connectionId: Id<"customerConnections">;
    if (same) {
      connectionId = same._id;
      await ctx.db.patch("customerConnections", same._id, fields);
    } else {
      const count = await ctx.db
        .query("customerConnections")
        .withIndex("by_organizationId_and_provider", (q) =>
          q.eq("organizationId", args.organizationId)
        )
        .take(MAX_INBOX_CONNECTIONS);
      if (count.length >= MAX_INBOX_CONNECTIONS) {
        throw new ConvexError(
          `A workspace can connect at most ${MAX_INBOX_CONNECTIONS} accounts.`
        );
      }
      connectionId = await ctx.db.insert("customerConnections", {
        ...fields,
        organizationId: args.organizationId,
        provider: args.provider,
        connectedBy: args.userId,
        autoDraft: true,
        publicId: args.publicId,
        connectedAt: now,
      });
    }
    const existingSecrets = await ctx.db
      .query("customerSecrets")
      .withIndex("by_connectionId", (q) => q.eq("connectionId", connectionId))
      .first();
    if (existingSecrets) {
      await ctx.db.patch("customerSecrets", existingSecrets._id, {
        secretsEnc: args.secretsEnc,
        keyVersion: args.keyVersion,
      });
    } else {
      await ctx.db.insert("customerSecrets", {
        connectionId,
        secretsEnc: args.secretsEnc,
        keyVersion: args.keyVersion,
      });
    }
    if (args.status === "active" && polling) {
      await ctx.scheduler.runAfter(0, internal.customerInboxSync.sync, {
        connectionId,
      });
    }
    return connectionId;
  },
});

type AccountFields = Doc<"customerConnections">["account"];

const activateRow = async (
  ctx: MutationCtx,
  connection: Doc<"customerConnections">,
  account: AccountFields
): Promise<void> => {
  const polling = INBOX_PROVIDER_INFO[connection.provider].delivery === "poll";
  await ctx.db.patch("customerConnections", connection._id, {
    account: {
      name: clip(account.name, NAME_MAX),
      address: clip(account.address, NAME_MAX),
      ...(account.externalId ? { externalId: account.externalId } : {}),
    },
    status: "active",
    error: undefined,
    syncState: polling ? "polling" : "push",
    nextSyncAt: Date.now(),
    syncFailures: 0,
  });
  if (polling) {
    await ctx.scheduler.runAfter(0, internal.customerInboxSync.sync, {
      connectionId: connection._id,
    });
  }
};

/** Moves a sign-in's fresh credentials onto the account's existing row. */
const moveSecrets = async (
  ctx: MutationCtx,
  from: Id<"customerConnections">,
  to: Id<"customerConnections">
): Promise<void> => {
  const fresh = await ctx.db
    .query("customerSecrets")
    .withIndex("by_connectionId", (q) => q.eq("connectionId", from))
    .first();
  if (!fresh) {
    return;
  }
  const old = await ctx.db
    .query("customerSecrets")
    .withIndex("by_connectionId", (q) => q.eq("connectionId", to))
    .first();
  if (old) {
    await ctx.db.patch("customerSecrets", old._id, {
      secretsEnc: fresh.secretsEnc,
      keyVersion: fresh.keyVersion,
    });
    await ctx.db.delete("customerSecrets", fresh._id);
    return;
  }
  await ctx.db.patch("customerSecrets", fresh._id, { connectionId: to });
};

/**
 * A finished sign-in: the account it is, now active and polled. Signing in
 * again to an account that is already here (its access had expired): that
 * row takes the new credentials and keeps its conversations, and the
 * sign-in's own row goes.
 */
export const activate = internalMutation({
  args: {
    connectionId: v.id("customerConnections"),
    account: v.object({
      name: v.string(),
      address: v.string(),
      externalId: v.optional(v.string()),
    }),
  },
  returns: v.null(),
  handler: async (ctx, { connectionId, account }) => {
    const connection = await ctx.db.get("customerConnections", connectionId);
    if (!connection) {
      return null;
    }
    const others = await ctx.db
      .query("customerConnections")
      .withIndex("by_organizationId_and_provider", (q) =>
        q
          .eq("organizationId", connection.organizationId)
          .eq("provider", connection.provider)
      )
      .take(MAX_INBOX_CONNECTIONS);
    const same = others.find(
      (row) =>
        row._id !== connectionId && row.account.address === account.address
    );
    if (same) {
      await moveSecrets(ctx, connectionId, same._id);
      await ctx.db.delete("customerConnections", connectionId);
      await activateRow(ctx, same, account);
      return null;
    }
    await activateRow(ctx, connection, account);
    return null;
  },
});

/** A sign-in that failed or was cancelled before it ever connected. */
export const dropConnecting = internalMutation({
  args: { connectionId: v.id("customerConnections") },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    const connection = await ctx.db.get("customerConnections", connectionId);
    if (connection?.status !== "connecting") {
      return null;
    }
    const secrets = await ctx.db
      .query("customerSecrets")
      .withIndex("by_connectionId", (q) => q.eq("connectionId", connectionId))
      .first();
    if (secrets) {
      await ctx.db.delete("customerSecrets", secrets._id);
    }
    await ctx.db.delete("customerConnections", connectionId);
    return null;
  },
});

export const publicIdOf = internalQuery({
  args: { connectionId: v.id("customerConnections") },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { connectionId }) =>
    (await ctx.db.get("customerConnections", connectionId))?.publicId ?? null,
});

export const organizationOf = internalQuery({
  args: { connectionId: v.id("customerConnections") },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { connectionId }) =>
    (await ctx.db.get("customerConnections", connectionId))?.organizationId ??
    null,
});

export const byPublicId = internalQuery({
  args: { publicId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      connectionId: v.id("customerConnections"),
      provider: inboxProviderValidator,
      externalId: v.union(v.string(), v.null()),
    })
  ),
  handler: async (ctx, { publicId }) => {
    const connection = await ctx.db
      .query("customerConnections")
      .withIndex("by_publicId", (q) => q.eq("publicId", publicId))
      .unique();
    return connection
      ? {
          connectionId: connection._id,
          provider: connection.provider,
          externalId: connection.account.externalId ?? null,
        }
      : null;
  },
});

// ---- Internal: the agent's tools ------------------------------------------------------------

export const forAgent = internalQuery({
  args: { threadId: v.id("threads") },
  returns: v.array(
    v.object({
      id: v.id("customerConversations"),
      provider: inboxProviderValidator,
      name: v.string(),
      handle: v.string(),
      subject: v.union(v.string(), v.null()),
      preview: v.string(),
      lastMessageAt: v.number(),
      unread: v.number(),
    })
  ),
  handler: async (ctx, { threadId }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return [];
    }
    const rows = await ctx.db
      .query("customerConversations")
      .withIndex("by_organizationId_and_lastMessageAt", (q) =>
        q.eq("organizationId", thread.organizationId)
      )
      .order("desc")
      .take(CONVERSATIONS_MAX);
    return rows.map((row) => ({
      id: row._id,
      provider: row.provider,
      name: row.contact.name,
      handle: row.contact.handle,
      subject: row.subject ?? null,
      preview: row.preview,
      lastMessageAt: row.lastMessageAt,
      unread: row.unread,
    }));
  },
});

export const conversationForAgent = internalQuery({
  args: {
    threadId: v.id("threads"),
    conversationId: v.string(),
    limit: v.number(),
  },
  returns: v.union(
    v.null(),
    v.object({
      id: v.id("customerConversations"),
      provider: inboxProviderValidator,
      name: v.string(),
      handle: v.string(),
      subject: v.union(v.string(), v.null()),
      messages: v.array(
        v.object({
          direction: inboxDirectionValidator,
          from: v.string(),
          text: v.string(),
          sentAt: v.number(),
        })
      ),
      drafts: v.array(
        v.object({
          id: v.id("customerDrafts"),
          status: inboxDraftStatusValidator,
          text: v.string(),
        })
      ),
    })
  ),
  handler: async (ctx, { threadId, conversationId, limit }) => {
    const thread = await ctx.db.get("threads", threadId);
    const id = ctx.db.normalizeId("customerConversations", conversationId);
    const row = id ? await ctx.db.get("customerConversations", id) : null;
    if (!(thread && row) || row.organizationId !== thread.organizationId) {
      return null;
    }
    const [messages, drafts] = await Promise.all([
      ctx.db
        .query("customerMessages")
        .withIndex("by_conversationId_and_sentAt", (q) =>
          q.eq("conversationId", row._id)
        )
        .order("desc")
        .take(Math.max(1, Math.min(limit, MESSAGES_SHOWN))),
      ctx.db
        .query("customerDrafts")
        .withIndex("by_conversationId_and_createdAt", (q) =>
          q.eq("conversationId", row._id)
        )
        .order("desc")
        .take(3),
    ]);
    return {
      id: row._id,
      provider: row.provider,
      name: row.contact.name,
      handle: row.contact.handle,
      subject: row.subject ?? null,
      messages: messages.reverse().map((message) => ({
        direction: message.direction,
        from: message.from.name,
        text: message.text,
        sentAt: message.sentAt,
      })),
      drafts: drafts.map((draft) => ({
        id: draft._id,
        status: draft.status,
        text: draft.text,
      })),
    };
  },
});
