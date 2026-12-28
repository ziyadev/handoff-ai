import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import type { ArtifactRef } from "./artifactModel";
import type { ActivityInput } from "./threadModel";
import type { UiBlock } from "./uiBlockModel";
import { BLOCKS_MAX } from "./uiBlockModel";

// What an agent made this turn rides on the message it posts next: its
// artifacts as chips and its UI blocks (create_artifact, show_ui). Agents
// usually make things first and say so last, so the parts wait in
// `pendingMessageParts` until threadCore.insertActivity writes the agent's
// next message, update or report and takes them. Made after the turn's
// message (the model posted first), they join that message instead.

/** Chips one message carries at most. */
export const MESSAGE_ARTIFACTS_MAX = 8;
/** A message this old is not the turn's own any more: wait for the next one. */
const SAME_TURN_MS = 10 * 60 * 1000;

const CARRIERS = new Set(["message", "update", "report"]);

interface Parts {
  artifacts: ArtifactRef[];
  blocks: UiBlock[];
}

const merge = (into: Parts, add: Partial<Parts>): Parts => {
  const artifacts = [...into.artifacts];
  for (const ref of add.artifacts ?? []) {
    const at = artifacts.findIndex(
      (item) => item.artifactId === ref.artifactId
    );
    if (at === -1) {
      artifacts.push(ref);
    } else {
      artifacts[at] = ref;
    }
  }
  return {
    artifacts: artifacts.slice(-MESSAGE_ARTIFACTS_MAX),
    blocks: [...into.blocks, ...(add.blocks ?? [])].slice(-BLOCKS_MAX),
  };
};

const pendingRow = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  authorKey: string
) =>
  await ctx.db
    .query("pendingMessageParts")
    .withIndex("by_threadId_and_authorKey", (q) =>
      q.eq("threadId", threadId).eq("authorKey", authorKey)
    )
    .unique();

/** The agent's newest message this turn, if it already posted one. */
const latestOwnMessage = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  authorKey: string,
  since: number
): Promise<Doc<"threadActivities"> | null> => {
  const recent = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", threadId).eq("type", "message").gte("at", since)
    )
    .order("desc")
    .take(20);
  return recent.find((row) => row.authorKey === authorKey) ?? null;
};

/**
 * Hands artifacts or blocks to the agent's next message, or (when
 * `afterPost`: it already posted this turn) to that message right away.
 */
export const queueMessageParts = async (
  ctx: MutationCtx,
  args: {
    afterPost?: boolean;
    authorKey: string;
    parts: Partial<Parts>;
    threadId: Id<"threads">;
  }
): Promise<void> => {
  const now = Date.now();
  if (args.afterPost) {
    const message = await latestOwnMessage(
      ctx,
      args.threadId,
      args.authorKey,
      now - SAME_TURN_MS
    );
    if (message?.type === "message") {
      const next = merge(
        { artifacts: message.artifacts ?? [], blocks: message.blocks ?? [] },
        args.parts
      );
      await ctx.db.patch("threadActivities", message._id, next);
      return;
    }
  }
  const row = await pendingRow(ctx, args.threadId, args.authorKey);
  if (row) {
    await ctx.db.patch("pendingMessageParts", row._id, {
      ...merge(row, args.parts),
      updatedAt: now,
    });
    return;
  }
  await ctx.db.insert("pendingMessageParts", {
    threadId: args.threadId,
    authorKey: args.authorKey,
    ...merge({ artifacts: [], blocks: [] }, args.parts),
    updatedAt: now,
  });
};

/**
 * The activity with the agent's waiting parts added (and the wait cleared):
 * agents' messages, updates and reports only.
 */
export const withPendingParts = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  activity: ActivityInput
): Promise<ActivityInput> => {
  const author = activity.authorKey;
  if (
    !(author && CARRIERS.has(activity.type)) ||
    author.startsWith("user:") ||
    !("authorId" in activity) ||
    activity.authorId.startsWith("user:")
  ) {
    return activity;
  }
  const row = await pendingRow(ctx, threadId, author);
  if (!row) {
    return activity;
  }
  await ctx.db.delete("pendingMessageParts", row._id);
  const own = activity as ActivityInput & Partial<Parts>;
  const parts = merge(
    { artifacts: own.artifacts ?? [], blocks: own.blocks ?? [] },
    row
  );
  return {
    ...activity,
    ...(parts.artifacts.length > 0 ? { artifacts: parts.artifacts } : {}),
    ...(parts.blocks.length > 0 ? { blocks: parts.blocks } : {}),
  } as ActivityInput;
};
