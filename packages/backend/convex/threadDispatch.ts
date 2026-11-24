import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { clearAgentLive } from "./agentLive";
import { wakeOrchestrator } from "./orchestratorWake";
import { setActingUser } from "./runAs";
import type { SignalSourceKind } from "./signalModel";
import { SOURCE_KIND_LABELS } from "./signalModel";
import {
  addHumanUser,
  attachLink,
  createThread,
  findAgent,
  followSignalStatus,
  insertActivity,
  memberName,
  pickRepository,
  postEvent,
  setAgentStatus,
  workspaceRepositories,
} from "./threadCore";
import type { LinkKind, LinkProvider, WakePayload } from "./threadModel";
import {
  agentStatusValidator,
  clipLine,
  PRIORITY_FOR_SEVERITY,
  TITLE_MAX,
  threadKey,
  userKey,
} from "./threadModel";
import { fenceUntrusted } from "./untrusted";

// Signal -> thread (docs/threads-runtime-design.md, Triggers 1). Called when
// routing matched a rule that opens work (`signalIngest` schedules
// `fromSignal`) and when a person opens a thread from a signal
// (`signals.openThread`). One thread per signal: a signal with `threadId`
// returns that thread.

const KIND_NOUNS: Record<string, string> = {
  error: "error",
  "ci.failed": "CI failure",
  "deploy.failed": "failed deploy",
  issue: "issue",
  alert: "alert",
  test: "test event",
  event: "event",
};

const capitalize = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

const signalLabel = (signal: Doc<"signals">) =>
  `${SOURCE_KIND_LABELS[signal.source]} ${KIND_NOUNS[signal.kind] ?? signal.kind}`;

const attributeText = (signal: Doc<"signals">, key: string) => {
  const value = signal.attributes[key];
  return value === undefined ? undefined : String(value);
};

/** Short provider reference ("STOREFRONT-4F2", "#12", the run id...). */
const issueKeyOf = (signal: Doc<"signals">) =>
  clipLine(
    attributeText(signal, "issueId") ??
      signal.externalId ??
      signal.subject ??
      signal.fingerprint,
    64
  );

/** Card stats: up to four facts, most useful first. */
export const signalStats = (signal: Doc<"signals">) => {
  const stats: { label: string; mono?: boolean; value: string }[] = [
    { label: "Severity", value: capitalize(signal.severity) },
    { label: "Occurrences", value: String(signal.occurrenceCount) },
  ];
  const branch = attributeText(signal, "branch");
  if (branch) {
    stats.push({ label: "Branch", value: branch, mono: true });
  } else if (signal.environment) {
    stats.push({ label: "Environment", value: signal.environment });
  }
  if (signal.repo) {
    stats.push({ label: "Repository", value: signal.repo, mono: true });
  } else if (signal.subject) {
    stats.push({ label: "Subject", value: signal.subject, mono: true });
  }
  return stats.slice(0, 4);
};

const environmentOf = (signal: Doc<"signals">) => {
  if (signal.environment) {
    return signal.environment;
  }
  return signal.kind === "ci.failed" ? "ci" : signal.severity;
};

const LINK_PROVIDERS: Record<SignalSourceKind, LinkProvider> = {
  sentry: "sentry",
  github: "github",
  linear: "linear",
  vercel: "vercel",
  posthog: "posthog",
  grafana: "grafana",
  webhook: "webhook",
};

const linkKindOf = (signal: Doc<"signals">): LinkKind => {
  if (signal.source === "linear") {
    return "ticket";
  }
  if (signal.source === "github" && signal.kind === "issue") {
    return "issue";
  }
  return "signal";
};

const wakePayloadOf = (signal: Doc<"signals">): WakePayload => {
  const { decision } = signal;
  const payload: WakePayload = { signalId: signal._id };
  const optional = {
    ruleId: decision.ruleId,
    action: decision.action,
    assignRoleId: decision.assignRoleId,
    routeToOrchestratorId: decision.routeToOrchestratorId,
    ruleCondition: decision.ruleSnapshot?.condition,
  };
  for (const [key, value] of Object.entries(optional)) {
    if (value !== undefined) {
      payload[key] = value;
    }
  }
  return payload;
};

/**
 * The orchestrator's wake text for a new signal thread. The title and summary
 * are written by whoever triggered the signal, so they are fenced as data and
 * come last: the closing tag is never cut by the wake text cap.
 */
export const signalWakeText = (input: {
  key: string;
  label: string;
  signal: Pick<
    Doc<"signals">,
    "occurrenceCount" | "severity" | "source" | "summary" | "title"
  >;
  rule?: string;
  roleNote?: string;
}): string => {
  const { key, label, signal, rule, roleNote } = input;
  const count = `${signal.occurrenceCount} occurrence${signal.occurrenceCount === 1 ? "" : "s"}`;
  const header = `${key} opened from ${label} (${signal.severity}, ${count})${rule ? `. Rule: ${clipLine(rule, 300)}` : ""}${roleNote ?? ""}. Signal:`;
  const title = clipLine(signal.title, TITLE_MAX);
  const content = signal.summary
    ? `${title}\n${clipLine(signal.summary, 1000)}`
    : title;
  return `${header}\n${fenceUntrusted(`signal-${signal.source}`, content)}`;
};

/**
 * Opens the signal's thread (status `todo`, priority from the signal's
 * severity) with its `signal` activity and source link, marks the signal
 * dispatched and wakes the orchestrator with the signal and the rule. Returns the existing thread when there is one.
 */
export const openThreadForSignal = async (
  ctx: MutationCtx,
  signal: Doc<"signals">,
  openedBy?: string
): Promise<Doc<"threads">> => {
  if (signal.threadId) {
    const existing = await ctx.db.get("threads", signal.threadId);
    if (existing) {
      return existing;
    }
  }
  const repositories = await workspaceRepositories(ctx, signal.organizationId);
  const repository = pickRepository(repositories, signal.repo);
  const issueKey = issueKeyOf(signal);
  const label = signalLabel(signal);
  const thread = await createThread(ctx, {
    organizationId: signal.organizationId,
    title: clipLine(signal.title, TITLE_MAX),
    status: "todo",
    // People own priority; the signal's severity is only the starting point.
    priority: PRIORITY_FOR_SEVERITY[signal.severity],
    source: {
      kind: signal.source,
      signalId: signal._id,
      issueKey,
      label,
      url: signal.url,
    },
    repository,
    createdBy: openedBy,
  });
  await insertActivity(ctx, thread, {
    type: "signal",
    source: signal.source,
    label,
    title: signal.title,
    issueKey,
    context: clipLine(signal.subject ?? signal.repo ?? signal.kind, 120),
    environment: environmentOf(signal),
    stats: signalStats(signal),
    signalId: signal._id,
  });
  if (openedBy) {
    await postEvent(ctx, thread, {
      actorId: userKey(openedBy),
      kind: "opened",
      text: "opened the thread from a signal",
    });
  }
  if (signal.url) {
    await attachLink(
      ctx,
      thread,
      {
        kind: linkKindOf(signal),
        provider: LINK_PROVIDERS[signal.source],
        ref: issueKey,
        title: signal.title,
        url: signal.url,
        detail:
          signal.occurrenceCount > 1
            ? `${signal.occurrenceCount} events`
            : undefined,
      },
      { how: "opened the thread", source: true, silent: true }
    );
  }
  await ctx.db.patch("signals", signal._id, {
    threadId: thread._id,
    dispatch: "dispatched",
  });
  await followSignalStatus(ctx, thread, "acknowledged");
  const rule = signal.decision.ruleSnapshot?.condition;
  const assigned = signal.decision.assignRoleId
    ? await ctx.db.get("agentRoles", signal.decision.assignRoleId)
    : null;
  const roleNote = assigned
    ? `. The rule assigns role "${assigned.slug}" (${assigned.name}): delegate to it unless it clearly can't do the job`
    : "";
  await wakeOrchestrator(ctx, thread._id, {
    kind: "signal",
    text: signalWakeText({
      key: threadKey(thread.number),
      label,
      signal,
      rule,
      roleNote,
    }),
    payload: wakePayloadOf(signal),
  });
  return thread;
};

/** Scheduled by signal routing; a no-op for signals that already have a thread. */
export const fromSignal = internalMutation({
  args: { signalId: v.id("signals") },
  returns: v.union(v.id("threads"), v.null()),
  handler: async (ctx, { signalId }): Promise<Id<"threads"> | null> => {
    const signal = await ctx.db.get("signals", signalId);
    if (!signal || signal.status === "ignored") {
      return null;
    }
    const thread = await openThreadForSignal(ctx, signal);
    return thread._id;
  },
});

/**
 * Dev/test helper: a manual thread like `threads.create`, without auth
 * (internal only; `bunx convex run threadDispatch:devCreate`). `createdBy`
 * is the member whose harness login runs the sessions.
 */
export const devCreate = internalMutation({
  args: {
    organizationId: v.string(),
    createdBy: v.string(),
    title: v.string(),
    brief: v.string(),
    repoFullName: v.optional(v.string()),
  },
  returns: v.object({ threadId: v.id("threads"), key: v.string() }),
  handler: async (ctx, args) => {
    const repository = pickRepository(
      await workspaceRepositories(ctx, args.organizationId),
      args.repoFullName
    );
    const title = clipLine(args.title, TITLE_MAX);
    const thread = await createThread(ctx, {
      organizationId: args.organizationId,
      title,
      status: "todo",
      source: { kind: "manual", label: "Manual" },
      repository,
      createdBy: args.createdBy,
    });
    const author = userKey(args.createdBy);
    await postEvent(ctx, thread, {
      actorId: author,
      kind: "opened",
      text: "opened the thread",
    });
    const brief = args.brief.trim();
    if (brief) {
      await insertActivity(ctx, thread, {
        type: "message",
        authorKey: author,
        authorId: author,
        body: brief,
      });
    }
    const key = threadKey(thread.number);
    await wakeOrchestrator(ctx, thread._id, {
      kind: "thread-created",
      text: `A teammate opened ${key} "${title}"${brief ? `: ${brief}` : "."}`,
      payload: { userId: args.createdBy },
    });
    return { threadId: thread._id, key };
  },
});

/**
 * Dev/test helper: a member's message in a thread that wakes the lead (no
 * mention routing; internal only).
 */
export const devMessage = internalMutation({
  args: { threadId: v.id("threads"), userId: v.string(), body: v.string() },
  returns: v.null(),
  handler: async (ctx, { threadId, userId, body }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return null;
    }
    const author = userKey(userId);
    await insertActivity(ctx, thread, {
      type: "message",
      authorKey: author,
      authorId: author,
      body,
    });
    await addHumanUser(ctx, thread, userId);
    await setActingUser(ctx, thread, userId);
    await wakeOrchestrator(ctx, threadId, {
      kind: "human-message",
      text: `${await memberName(ctx, thread.organizationId, userId)}: ${body}`,
      payload: { userId },
    });
    return null;
  },
});

/**
 * Dev/ops helper: settles an agent stuck in a stale state (e.g. a specialist
 * left "Picking up the hand-off" from before specialist turns existed).
 * Clears its live progress and turn state. Internal only.
 */
export const devSettleAgent = internalMutation({
  args: {
    threadId: v.id("threads"),
    agentKey: v.string(),
    status: agentStatusValidator,
    activity: v.optional(v.string()),
  },
  returns: v.boolean(),
  handler: async (ctx, { threadId, agentKey, status, activity }) => {
    const agent = await findAgent(ctx, threadId, agentKey);
    if (!agent) {
      return false;
    }
    await setAgentStatus(ctx, agent, status, activity);
    await clearAgentLive(ctx, threadId, agentKey);
    if (agent.turn) {
      await ctx.db.patch("threadAgents", agent._id, {
        turn: {
          running: false,
          pendingWakes: 0,
          turnSeq: agent.turn.turnSeq,
        },
      });
    }
    return true;
  },
});
