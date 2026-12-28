import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { chainPath, isNestedTeam } from "./handOffChain";
import { REQUEST_QUESTION_MAX } from "./inboxModel";
import { isSpecialistAgent, wakeOrchestrator } from "./orchestratorWake";
import {
  postEvent,
  reloadThread,
  setAgentStatus,
  threadAgents,
} from "./threadCore";
import { clipLine, isLeadAgent } from "./threadModel";

// Asks bubble up (the business manager, orgChartModel.ts): a team under
// another team never asks the person itself. Its question goes to the
// thread's lead (the manager), which asks the person ONE question covering
// every team that's waiting; the answer goes back down to each of them.
//
// - askUp: a team's request_human. Keeps the question on its agent row
//   (pendingAsk), marks it "Needs you" and wakes the thread's lead.
// - forwardTeamAsks: the lead's request_human carries every open team
//   question (forwardedId = its ask).
// - answeredTeamAsks: a person answered the lead's ask: those teams are
//   woken with the reply too (threads.ts wakes them like any asker).

const CHOICE_MAX = 4;

/** Teams of the thread that wait on a person's answer through the lead. */
export const openTeamAsks = (
  agents: readonly Doc<"threadAgents">[]
): Doc<"threadAgents">[] =>
  agents.filter(
    (agent) => agent.kind === "orchestrator" && agent.pendingAsk !== undefined
  );

/**
 * Whether a team's request_human goes up instead of to the person: a team
 * under another team (a department), or any team on a thread a business
 * manager leads. Specialists of a plain workspace keep asking directly.
 */
const asksUp = async (
  ctx: QueryCtx | MutationCtx,
  thread: Doc<"threads">,
  agent: Doc<"threadAgents">
): Promise<boolean> => {
  if (await isNestedTeam(ctx, agent.orchestratorId)) {
    return true;
  }
  const lead = await ctx.db.get("orchestrators", thread.leadOrchestratorId);
  return lead?.manager === true;
};

export const askUp = internalMutation({
  args: {
    threadId: v.id("threads"),
    agentKey: v.string(),
    question: v.string(),
    choices: v.optional(v.array(v.string())),
  },
  returns: v.union(
    v.object({ bubbled: v.literal(true), to: v.string() }),
    v.object({ bubbled: v.literal(false) })
  ),
  handler: async (ctx, { threadId, agentKey, question, choices }) => {
    const thread = await reloadThread(ctx, threadId);
    const agents = await threadAgents(ctx, threadId);
    const agent = agents.find((row) => row.key === agentKey);
    if (
      !(isSpecialistAgent(agent, thread) && (await asksUp(ctx, thread, agent)))
    ) {
      return { bubbled: false as const };
    }
    const lead = agents.find((row) => isLeadAgent(row, thread));
    const text = clipLine(question, REQUEST_QUESTION_MAX);
    const cleanChoices = (choices ?? [])
      .map((choice) => choice.trim())
      .filter((choice) => choice.length > 0)
      .slice(0, CHOICE_MAX);
    await ctx.db.patch("threadAgents", agent._id, {
      pendingAsk: {
        question: text,
        ...(cleanChoices.length > 0 ? { choices: cleanChoices } : {}),
        at: Date.now(),
      },
    });
    const leadName = lead?.name ?? "the lead";
    await setAgentStatus(
      ctx,
      agent,
      "needs-you",
      clipLine(`Question for you, via ${leadName}`, 60)
    );
    await postEvent(ctx, thread, {
      actorId: agent.key,
      kind: "escalated",
      text: `asked ${leadName} to check with you`,
    });
    const path = chainPath(agents, thread, agent);
    await wakeOrchestrator(ctx, threadId, {
      kind: "team-question",
      text: `@${agent.key} (${path}) needs the person to answer: ${text}${cleanChoices.length > 0 ? ` (options: ${cleanChoices.join(" / ")})` : ""}. Answer it yourself if the thread already says, by handing it back with hand_off; else ask the person with ONE request_human covering every open team question (see "Questions from your teams"). Their answer goes back to each team.`,
      payload: { agentKey: agent.key },
    });
    return { bubbled: true as const, to: leadName };
  },
});

/**
 * The lead asked the person (request_human `activityId`): every team
 * question still open rides on that ask.
 */
export const forwardTeamAsks = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  activityId: Id<"threadActivities">
): Promise<number> => {
  const open = openTeamAsks(await threadAgents(ctx, threadId));
  for (const agent of open) {
    if (agent.pendingAsk) {
      // biome-ignore lint/performance/noAwaitInLoops: a few teams per thread.
      await ctx.db.patch("threadAgents", agent._id, {
        pendingAsk: { ...agent.pendingAsk, forwardedId: activityId },
      });
    }
  }
  return open.length;
};

/**
 * A person answered: teams whose question rode on an answered ask get the
 * reply too. Returns their keys (they're woken with the reply).
 */
export const answeredTeamAsks = async (
  ctx: MutationCtx,
  threadId: Id<"threads">
): Promise<string[]> => {
  const agents = await threadAgents(ctx, threadId);
  const keys: string[] = [];
  for (const agent of openTeamAsks(agents)) {
    const forwarded = agent.pendingAsk?.forwardedId
      ? // biome-ignore lint/performance/noAwaitInLoops: a few teams per thread.
        await ctx.db.get("threadActivities", agent.pendingAsk.forwardedId)
      : null;
    const answered =
      forwarded?.type === "message" && forwarded.ask?.state === "answered";
    if (!answered) {
      continue;
    }
    await ctx.db.patch("threadAgents", agent._id, { pendingAsk: undefined });
    await setAgentStatus(ctx, agent, "working", "Got your answer");
    keys.push(agent.key);
  }
  return keys;
};

/** Drops a team's open question (recalled, handed new work, removed). */
export const clearPendingAsk = async (
  ctx: MutationCtx,
  agent: Doc<"threadAgents">
): Promise<void> => {
  if (agent.pendingAsk) {
    await ctx.db.patch("threadAgents", agent._id, { pendingAsk: undefined });
  }
};
