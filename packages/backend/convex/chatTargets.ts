import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { clearAgentLive } from "./agentLive";
import { isCatalogModel } from "./orchestratorModels";
import { findLead } from "./teamModel";
import {
  orchestratorModelFields,
  reloadThread,
  threadAgents,
  uniqueAgentKey,
} from "./threadCore";
import type { ChatTarget } from "./threadModel";
import {
  isChatThread,
  isLeadAgent,
  parseMentions,
  threadError,
} from "./threadModel";

// Who a Home chat talks to (docs: the Home chat contract). By default the
// workspace's lead (Handoff); the person can pick any of their own
// orchestrators or agent roles instead: for the whole chat (the composer's
// "Talking to" switcher, chats.setOrchestrator, or the lead's
// switch_chat_to tool) or for one message (an @mention of it).
//
// The one answering is the chat's lead: `leadOrchestratorId`, and for an
// agent role `chatRoleId` too. Each gets its own orchestrator agent row in
// the chat (an agent role's has `roleId`: a persona row run by the turn
// machinery of the orchestrator that owns the role), so its replies,
// drafts and live state carry its own name and avatar
// (threadModel.isLeadAgent). The rows of whoever it talked to before stay,
// resting, so their messages keep their author.

/** Who answers in a chat, resolved: its orchestrator, and the role it speaks as. */
export interface ResolvedChatTarget {
  orchestrator: Doc<"orchestrators">;
  role: Doc<"agentRoles"> | null;
}

/** The agent role label on a persona row (the people list, the context). */
const PERSONA_ROLE_LABEL = "Agent";
const ORCHESTRATOR_ROLE_LABEL = "Orchestrator";

export const chatTargetsEqual = (
  a: ChatTarget | null,
  b: ChatTarget | null
): boolean => {
  if (a === null || b === null) {
    return a === b;
  }
  if (a.kind === "orchestrator" && b.kind === "orchestrator") {
    return a.orchestratorId === b.orchestratorId;
  }
  return a.kind === "role" && b.kind === "role" && a.roleId === b.roleId;
};

/** The orchestrator an agent role's chat turns run on: its owner, else the lead. */
const roleOwner = async (
  ctx: QueryCtx | MutationCtx,
  role: Doc<"agentRoles">
): Promise<Doc<"orchestrators"> | null> => {
  const owner = await ctx.db.get("orchestrators", role.orchestratorId);
  if (
    owner &&
    owner.organizationId === role.organizationId &&
    owner.archivedAt === undefined
  ) {
    return owner;
  }
  return await findLead(ctx, role.organizationId);
};

/**
 * Checks `target` belongs to the workspace and is active (`not_found`
 * otherwise, so another workspace's ids say nothing); null = the lead.
 */
export const resolveChatTarget = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  target: ChatTarget | null
): Promise<ResolvedChatTarget> => {
  if (target === null) {
    const lead = await findLead(ctx, organizationId);
    if (!lead) {
      throw threadError("not_found", "This workspace has no lead yet.");
    }
    return { orchestrator: lead, role: null };
  }
  if (target.kind === "orchestrator") {
    const orchestrator = await ctx.db.get(
      "orchestrators",
      target.orchestratorId
    );
    if (
      !orchestrator ||
      orchestrator.organizationId !== organizationId ||
      orchestrator.archivedAt !== undefined
    ) {
      throw threadError("not_found", "That orchestrator isn't available.");
    }
    return { orchestrator, role: null };
  }
  const role = await ctx.db.get("agentRoles", target.roleId);
  if (
    !role ||
    role.organizationId !== organizationId ||
    role.archivedAt !== undefined
  ) {
    throw threadError("not_found", "That agent isn't available.");
  }
  const orchestrator = await roleOwner(ctx, role);
  if (!orchestrator) {
    throw threadError("not_found", "This workspace has no lead yet.");
  }
  return { orchestrator, role };
};

/** The target as stored: the workspace's lead reads as null. */
export const storedTarget = (
  resolved: ResolvedChatTarget
): ChatTarget | null => {
  if (resolved.role) {
    return { kind: "role", roleId: resolved.role._id };
  }
  return resolved.orchestrator.isLead
    ? null
    : { kind: "orchestrator", orchestratorId: resolved.orchestrator._id };
};

/** Who answers the chat right now (its lead and persona), as a target. */
export const currentChatTarget = (chat: Doc<"threads">): ChatTarget =>
  chat.chatRoleId
    ? { kind: "role", roleId: chat.chatRoleId }
    : { kind: "orchestrator", orchestratorId: chat.leadOrchestratorId };

/**
 * The first @handle in `text` that names one of the workspace's active
 * orchestrators (by slug) or agent roles (by slug, after orchestrators);
 * null when none does (people, unknown names).
 */
export const mentionedChatTarget = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  text: string
): Promise<ChatTarget | null> => {
  for (const handle of parseMentions(text)) {
    // biome-ignore lint/performance/noAwaitInLoops: first match wins, a few handles at most.
    const orchestrator = await ctx.db
      .query("orchestrators")
      .withIndex("by_organizationId_and_slug", (q) =>
        q.eq("organizationId", organizationId).eq("slug", handle)
      )
      .first();
    if (orchestrator && orchestrator.archivedAt === undefined) {
      return { kind: "orchestrator", orchestratorId: orchestrator._id };
    }
    const role = await ctx.db
      .query("agentRoles")
      .withIndex("by_organizationId_and_slug", (q) =>
        q.eq("organizationId", organizationId).eq("slug", handle)
      )
      .first();
    if (role && role.archivedAt === undefined) {
      return { kind: "role", roleId: role._id };
    }
  }
  return null;
};

/** Adds the chat's agent row for `resolved` when it has none yet. */
const ensureAgentRow = async (
  ctx: MutationCtx,
  chat: Doc<"threads">,
  { orchestrator, role }: ResolvedChatTarget
): Promise<void> => {
  const agents = await threadAgents(ctx, chat._id);
  const exists = agents.some(
    (agent) =>
      agent.kind === "orchestrator" &&
      agent.orchestratorId === orchestrator._id &&
      agent.roleId === role?._id
  );
  if (exists) {
    return;
  }
  const key = await uniqueAgentKey(
    ctx,
    chat._id,
    role?.slug ?? orchestrator.slug
  );
  const model =
    role && isCatalogModel(role.modelId)
      ? { modelId: role.modelId }
      : undefined;
  await ctx.db.insert("threadAgents", {
    threadId: chat._id,
    organizationId: chat.organizationId,
    key,
    kind: "orchestrator",
    orchestratorId: orchestrator._id,
    ...(role ? { roleId: role._id } : {}),
    ...orchestratorModelFields(orchestrator.modelId, model),
    name: role?.name ?? orchestrator.name,
    roleLabel: role ? PERSONA_ROLE_LABEL : ORCHESTRATOR_ROLE_LABEL,
    // Resting until a turn shows it working (orchestratorWake).
    status: "done",
    costUsd: 0,
    lastActiveAt: Date.now(),
  });
};

/**
 * Makes `target` (null = the workspace's lead) the one answering in `chat`
 * from its next turn: its agent row joins when new, and the chat's lead
 * (and persona) point at it. Returns the chat as it is now.
 */
export const applyChatTarget = async (
  ctx: MutationCtx,
  chat: Doc<"threads">,
  target: ChatTarget | null
): Promise<Doc<"threads">> => {
  if (!isChatThread(chat)) {
    throw threadError("invalid", "Only a chat can switch who it talks to.");
  }
  const resolved = await resolveChatTarget(ctx, chat.organizationId, target);
  const roleId = resolved.role?._id;
  if (
    chat.leadOrchestratorId === resolved.orchestrator._id &&
    chat.chatRoleId === roleId
  ) {
    return chat;
  }
  await restFormerSpeaker(ctx, chat);
  await ensureAgentRow(ctx, chat, resolved);
  await ctx.db.patch("threads", chat._id, {
    leadOrchestratorId: resolved.orchestrator._id,
    chatRoleId: roleId,
  });
  return await reloadThread(ctx, chat._id);
};

/**
 * The one answering until now stops showing as working, in the same
 * mutation that hands the chat over: its turn may still be wrapping up in
 * the background, but only the new speaker is live from here on
 * (threadOps.setLive and setDraft drop a former speaker's later writes).
 */
const restFormerSpeaker = async (ctx: MutationCtx, chat: Doc<"threads">) => {
  const former = (await threadAgents(ctx, chat._id)).find((agent) =>
    isLeadAgent(agent, chat)
  );
  if (!former) {
    return;
  }
  await clearAgentLive(ctx, chat._id, former.key);
  if (former.status === "working") {
    await ctx.db.patch("threadAgents", former._id, {
      status: "done",
      activity: undefined,
      activityStartedAt: undefined,
    });
  }
};

/**
 * The agent key an unmentioned message reaches: the row of the chat's
 * default (`chatWith`, else the lead); null when it hasn't joined or is gone.
 */
export const replyAgentKey = async (
  ctx: QueryCtx | MutationCtx,
  chat: Doc<"threads">
): Promise<string | null> => {
  let resolved: ResolvedChatTarget;
  try {
    resolved = await resolveChatTarget(
      ctx,
      chat.organizationId,
      chat.chatWith ?? null
    );
  } catch {
    return null;
  }
  const row = (await threadAgents(ctx, chat._id)).find(
    (agent) =>
      agent.kind === "orchestrator" &&
      agent.orchestratorId === resolved.orchestrator._id &&
      agent.roleId === resolved.role?._id
  );
  return row?.key ?? null;
};

/** The chat's lead agent row right now (the one answering). */
export const answeringAgent = async (
  ctx: QueryCtx | MutationCtx,
  chat: Doc<"threads">
): Promise<Doc<"threadAgents"> | null> =>
  (await threadAgents(ctx, chat._id)).find((agent) =>
    isLeadAgent(agent, chat)
  ) ?? null;
