import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { StoredActor } from "./inboxModel";
import { agentDisplayName, isLeadAgent, userIdOfKey } from "./threadModel";

// The denormalized parts of an inbox row (inboxModel.inboxItemFields): its
// thread's number and title and its agent actor, written with the row so the
// inbox list never reads threads or thread agents, which change at every
// agent step and would re-run every open inbox on each one.

/** `actorKey`'s agent on the thread as it is now (undefined: a person, the system or gone). */
export const agentActorOf = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  actorKey: string | undefined
): Promise<StoredActor | undefined> => {
  if (!actorKey || userIdOfKey(actorKey)) {
    return;
  }
  const agent = await ctx.db
    .query("threadAgents")
    .withIndex("by_threadId_and_key", (q) =>
      q.eq("threadId", thread._id).eq("key", actorKey)
    )
    .unique();
  if (!agent) {
    return;
  }
  if (agent.kind === "orchestrator") {
    const orchestrator = await ctx.db.get(
      "orchestrators",
      agent.orchestratorId
    );
    return {
      kind: "orchestrator",
      key: agent.key,
      name: agent.name,
      ...(orchestrator?.icon ? { icon: orchestrator.icon } : {}),
      isLead: isLeadAgent(agent, thread),
    };
  }
  return {
    kind: "worker",
    key: agent.key,
    name: agentDisplayName(agent.name, agent.key),
    ...(agent.harnessId ? { harnessId: agent.harnessId } : {}),
  };
};

/** What a new or refreshed row stores about its thread and actor. */
export const rowSnapshot = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  actorKey: string | undefined
): Promise<{
  actorView?: StoredActor;
  threadNumber: number;
  threadTitle: string;
}> => {
  const actorView = await agentActorOf(ctx, thread, actorKey);
  return {
    threadNumber: thread.number,
    threadTitle: thread.title,
    ...(actorView ? { actorView } : {}),
  };
};

/** Most rows a rename rewrites in one go (a thread's rows across members). */
const RENAME_ROWS_MAX = 500;

/** Keeps a thread's inbox rows' title in step with a rename. */
export const renameInboxRows = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  title: string
): Promise<void> => {
  const rows = await ctx.db
    .query("inboxItems")
    .withIndex("by_threadId_and_kind_and_resolvedAt", (q) =>
      q.eq("threadId", threadId)
    )
    .take(RENAME_ROWS_MAX);
  await Promise.all(
    rows
      .filter((row) => row.threadTitle !== undefined)
      .map((row) => ctx.db.patch("inboxItems", row._id, { threadTitle: title }))
  );
};
