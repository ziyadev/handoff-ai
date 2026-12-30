import type { Infer } from "convex/values";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";

// Agents hand work to each other (handoff_to_agent): the Sales team hands a
// confirmed order to the Ops team, Ops ships it and reports back. Each
// hand-off opens a task for the target team, linked to the task it came
// from; the target's `report` (or its task closing) is the result, and it
// goes back to the agent that handed the work over. Pure module: fields,
// the guard, and the plain words (the web app imports the labels).
//
// Guards, all enforced in code (agentHandoffProblem):
// - the target is a real, active teammate that takes hand-offs and isn't
//   paused (archived or missing: a clear error naming the real teammates);
// - never to yourself, never back to a team already up the chain (a loop);
// - at most MAX_AGENT_HANDOFF_CHAIN teams in one chain;
// - at most MAX_OPEN_AGENT_HANDOFFS open hand-offs from one task.
// The target runs with its own roles, permissions and Ask me first list,
// under the source task's permission mode (never more than a person allowed
// there).

/** Teams in one chain, the first source included: Sales → Ops → Shipping → Billing. */
export const MAX_AGENT_HANDOFF_CHAIN = 4;
/** Open hand-offs from one task at once. */
export const MAX_OPEN_AGENT_HANDOFFS = 6;
/** The task line ("Ship order #12"): the target task's title. */
export const AGENT_HANDOFF_TASK_MAX = 120;
export const AGENT_HANDOFF_CONTEXT_MAX = 4000;
export const AGENT_HANDOFF_EXPECTED_MAX = 500;
/** The result summary kept on the hand-off and sent back. */
export const AGENT_HANDOFF_RESULT_MAX = 600;
/** Hand-offs one task's chain query reads at most, each way. */
export const AGENT_HANDOFF_LIST_MAX = 20;

export const AGENT_HANDOFF_STATUSES = [
  "working",
  "done",
  "blocked",
  "failed",
  "cancelled",
] as const;
export type AgentHandoffStatus = (typeof AGENT_HANDOFF_STATUSES)[number];

export const agentHandoffStatusValidator = v.union(
  v.literal("working"),
  v.literal("done"),
  v.literal("blocked"),
  v.literal("failed"),
  v.literal("cancelled")
);

export const agentHandoffVerdictValidator = v.union(
  v.literal("clear"),
  v.literal("action-needed"),
  v.literal("blocked")
);
export type AgentHandoffVerdict = Infer<typeof agentHandoffVerdictValidator>;

export const agentHandoffFields = {
  organizationId: v.string(),
  /** The task the work came from, and the agent there that handed it over. */
  fromThreadId: v.id("threads"),
  fromAgentKey: v.string(),
  fromOrchestratorId: v.id("orchestrators"),
  /** The target team, the task opened for it, and its agent there. */
  toOrchestratorId: v.id("orchestrators"),
  toThreadId: v.id("threads"),
  toAgentKey: v.string(),
  task: v.string(),
  context: v.string(),
  expectedResult: v.string(),
  /** The source waits for the result (it's woken with it). */
  wait: v.boolean(),
  /**
   * The teams holding this work up the chain, first source first, this
   * hand-off's source last: the loop and depth guards read it.
   */
  chain: v.array(v.id("orchestrators")),
  status: agentHandoffStatusValidator,
  result: v.optional(
    v.object({
      verdict: v.optional(agentHandoffVerdictValidator),
      summary: v.string(),
    })
  ),
  createdAt: v.number(),
  finishedAt: v.optional(v.number()),
};

/** Plain status words, for the chain in the UI and the source's context. */
export const AGENT_HANDOFF_STATUS_LABEL: Record<AgentHandoffStatus, string> = {
  working: "Working",
  done: "Done",
  blocked: "Couldn't finish",
  failed: "Failed",
  cancelled: "Cancelled",
};

/** How a hand-off card's work ended, read from where it is recorded. */
export interface SettledHandoffCard {
  /** The result summary, when the hand-off recorded one. */
  detail?: string;
  status: Exclude<AgentHandoffStatus, "working">;
}

/** Task statuses that end the work handed into the task, as hand-off words. */
const CLOSED_TASK_OUTCOME: Partial<
  Record<string, SettledHandoffCard["status"]>
> = {
  done: "done",
  failed: "failed",
  cancelled: "cancelled",
};

/**
 * What a hand-off card in a conversation says once its work is over, from
 * the sources of truth rather than what was posted: the hand-off between
 * teams (agentHandoffs, settled by a report, its task closing or the task
 * that handed it over being cancelled), else the task the work was handed
 * into, once closed. Null while the work is still open: the card then shows
 * its agent's live state.
 */
export const settledHandoffCard = ({
  handoff,
  taskStatus,
}: {
  handoff?: { result?: { summary: string }; status: AgentHandoffStatus };
  taskStatus: string | undefined;
}): SettledHandoffCard | null => {
  if (handoff && handoff.status !== "working") {
    return {
      status: handoff.status,
      ...(handoff.result ? { detail: handoff.result.summary } : {}),
    };
  }
  const closed = taskStatus ? CLOSED_TASK_OUTCOME[taskStatus] : undefined;
  return closed ? { status: closed } : null;
};

/** A report's verdict as the hand-off's status. */
export const statusOfVerdict = (
  verdict: AgentHandoffVerdict
): AgentHandoffStatus => (verdict === "blocked" ? "blocked" : "done");

/** A team the guard looks at (an `orchestrators` row's fields). */
export interface HandoffTeam {
  _id: Id<"orchestrators">;
  acceptsHandoffs: boolean;
  archivedAt?: number;
  isLead: boolean;
  name: string;
  slug: string;
  status: "online" | "paused";
}

const LEADING_AT = /^@/u;

/** The team `wanted` names (its id, handle or name, any case, `@` optional). */
export const findTeam = <Team extends HandoffTeam>(
  teams: readonly Team[],
  wanted: string
): Team | null => {
  const raw = wanted.trim();
  const plain = raw.replace(LEADING_AT, "").toLowerCase();
  if (plain.length === 0) {
    return null;
  }
  const exact = (team: Team) =>
    team._id === raw ||
    team.slug.toLowerCase() === plain ||
    team.name.toLowerCase() === plain;
  // An active team wins over an archived one with the same name.
  return (
    teams.find((team) => team.archivedAt === undefined && exact(team)) ??
    teams.find(exact) ??
    null
  );
};

/** Teams `sourceId` can hand work to: active, taking hand-offs, not the lead. */
export const teammatesOf = <Team extends HandoffTeam>(
  teams: readonly Team[],
  sourceId: Id<"orchestrators">
): Team[] =>
  teams.filter(
    (team) =>
      team._id !== sourceId &&
      team.archivedAt === undefined &&
      !team.isLead &&
      team.acceptsHandoffs &&
      team.status === "online"
  );

const teammateList = (teammates: readonly HandoffTeam[]): string =>
  teammates.length > 0
    ? ` Teammates you can hand work to: ${teammates.map((team) => `${team.name} (${team.slug})`).join(", ")}.`
    : " No teammate takes hand-offs right now: do it yourself, or ask a person.";

export interface AgentHandoffGuardInput {
  /** The teams up the chain, first source first, the source last. */
  chain: readonly Id<"orchestrators">[];
  /** Team names by id (for the loop's path). */
  names: ReadonlyMap<Id<"orchestrators">, string>;
  /** Hand-offs from this task still working. */
  openFromThread: number;
  sourceId: Id<"orchestrators">;
  /** The team the call named, archived ones included; null = none. */
  target: HandoffTeam | null;
  /** Valid targets, for the error text. */
  teammates: readonly HandoffTeam[];
  /** What the call named. */
  wanted: string;
}

/**
 * Why this hand-off can't happen (null = it can). Plain words the model
 * reads and recovers from.
 */
export const agentHandoffProblem = ({
  chain,
  names,
  openFromThread,
  sourceId,
  target,
  teammates,
  wanted,
}: AgentHandoffGuardInput): string | null => {
  if (!target) {
    return `There's no teammate called "${wanted.trim().slice(0, 60)}".${teammateList(teammates)}`;
  }
  if (target.archivedAt !== undefined) {
    return `${target.name} is archived, so it can't take work.${teammateList(teammates)}`;
  }
  if (target._id === sourceId) {
    return "You can't hand work to yourself: do it, or report back.";
  }
  if (target.isLead) {
    return `${target.name} leads every task; hand the work to a team instead.${teammateList(teammates)}`;
  }
  if (!target.acceptsHandoffs) {
    return `${target.name} doesn't take hand-offs (turned off on its team page).${teammateList(teammates)}`;
  }
  if (target.status === "paused") {
    return `${target.name} is paused: a person has to turn it back on first.${teammateList(teammates)}`;
  }
  const at = chain.indexOf(target._id);
  if (at >= 0) {
    const path = [...chain.slice(at), target._id]
      .map((id) => names.get(id) ?? "a team")
      .join(" → ");
    return `Handing this to ${target.name} makes a loop (${path}): it handed this work on already. Finish your part and report back instead.`;
  }
  if (chain.length + 1 > MAX_AGENT_HANDOFF_CHAIN) {
    return `That chain is too long: work is handed on at most ${MAX_AGENT_HANDOFF_CHAIN - 1} times. Do this part yourself, or report back.`;
  }
  if (openFromThread >= MAX_OPEN_AGENT_HANDOFFS) {
    return `This task already has ${openFromThread} hand-offs working (at most ${MAX_OPEN_AGENT_HANDOFFS}). Wait for one to finish first.`;
  }
  return null;
};

/** The chain for a new hand-off from `sourceId`: what came before, then it. */
export const nextChain = (
  incoming: readonly Id<"orchestrators">[] | null,
  incomingTarget: Id<"orchestrators"> | null,
  sourceId: Id<"orchestrators">
): Id<"orchestrators">[] => {
  const chain = [...(incoming ?? [])];
  // The team the work was handed to is upstream of anything it hands on,
  // even when another agent on its task does the handing.
  if (incomingTarget && !chain.includes(incomingTarget)) {
    chain.push(incomingTarget);
  }
  if (!chain.includes(sourceId)) {
    chain.push(sourceId);
  }
  return chain;
};

export interface HandoffBriefInput {
  context: string;
  expectedResult: string;
  fromName: string;
  fromThreadKey: string;
  task: string;
}

/** The target task's brief: what to do, what's known, what to send back. */
export const handoffBrief = ({
  context,
  expectedResult,
  fromName,
  fromThreadKey,
  task,
}: HandoffBriefInput): string =>
  [
    `${fromName} handed this over from ${fromThreadKey}: ${task}`,
    context.trim() ? `\nWhat ${fromName} knows:\n${context.trim()}` : "",
    `\nSend back: ${expectedResult.trim()}`,
    `\nWhen it's done (or you can't finish), call report: your report goes back to ${fromName}.`,
  ]
    .filter((part) => part.length > 0)
    .join("\n");

/** The source's wake once the result is in. */
export const resultWakeText = (input: {
  status: AgentHandoffStatus;
  summary: string;
  task: string;
  toName: string;
  toThreadKey: string;
}): string => {
  const head = `${input.toName} (${input.toThreadKey})`;
  const what = `"${input.task}"`;
  const lines: Record<AgentHandoffStatus, string> = {
    working: `${head} is still working on ${what}.`,
    done: `${head} finished ${what}: ${input.summary}`,
    blocked: `${head} couldn't finish ${what}: ${input.summary}`,
    failed: `${head}'s task for ${what} failed: ${input.summary}`,
    cancelled: `${head}'s task for ${what} was cancelled: ${input.summary}`,
  };
  return lines[input.status];
};

/** One open or settled hand-off, as the source's context shows it. */
export interface ContextAgentHandoff {
  result?: string;
  status: AgentHandoffStatus;
  task: string;
  threadKey: string;
  toName: string;
}

/** handoff_to_agent's part of the turn context. */
export interface TeamHandoffContext {
  /** What this task's agents handed to other teams. */
  out: ContextAgentHandoff[];
  /** Teams the acting orchestrator can hand work to. */
  teammates: { charter: string; name: string; slug: string }[];
}

const CHARTER_LINE_MAX = 120;
const RESULT_LINE_MAX = 200;

const clip = (text: string, max: number): string => {
  const line = text.replace(/\s+/gu, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** The context lines: teammates to hand work to, and hand-offs so far. */
export const teamHandoffLines = (
  context: TeamHandoffContext | undefined
): string[] => {
  if (
    !context ||
    (context.teammates.length === 0 && context.out.length === 0)
  ) {
    return [];
  }
  const lines: string[] = [];
  if (context.teammates.length > 0) {
    lines.push(
      "",
      "Teammates you can hand work to with handoff_to_agent (each works in its own task and reports back):",
      ...context.teammates.map(
        (team) =>
          `- ${team.slug} (${team.name}): ${clip(team.charter, CHARTER_LINE_MAX)}`
      )
    );
  }
  if (context.out.length > 0) {
    lines.push(
      "",
      "Handed to teammates from this task:",
      ...context.out.map(
        (row) =>
          `- ${row.toName}, ${row.threadKey}: "${row.task}" — ${AGENT_HANDOFF_STATUS_LABEL[row.status]}${row.result ? `: ${clip(row.result, RESULT_LINE_MAX)}` : ""}`
      )
    );
  }
  return lines;
};
