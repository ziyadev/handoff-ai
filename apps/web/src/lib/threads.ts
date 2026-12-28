import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Doc, Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  agentDisplayName,
  changeRows,
  TIMELINE_PAGE,
} from "@handoff/backend/convex/threadModel";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { partsOf } from "#/lib/artifacts.ts";
import { toolLabel } from "#/lib/auto-approve.ts";
import {
  formatDateTimeValue,
  formatDateValue,
  formatTimeValue,
} from "#/lib/format-date.ts";
import { getHarness, getModelsForHarness } from "#/lib/models.ts";
import { colorFor } from "#/lib/person-color.ts";
import { presentedFilesOf } from "#/lib/presented-files.ts";
import type { OrchestratorView } from "#/lib/team-types.ts";
import { NO_REPO } from "#/lib/thread-kind.ts";
import type {
  Activity,
  AgentParticipant,
  HumanParticipant,
  LiveState,
  SessionItem,
  SignalCardSource,
  ThreadLink,
  ThreadStatus,
} from "#/lib/thread-types.ts";
import { YOU_ID } from "#/lib/thread-types.ts";

// Threads from Convex (api.threads.*, api.sessions.*; see
// docs/threads-runtime-design.md). Reads are reactive queries any member can
// run; writes need `thread:create` (driving sessions: `thread:handoff`). This
// module holds the queries and the adapters that turn Convex rows into the UI
// shapes in lib/thread-types.ts: participant ids are agent keys, humans are
// `user:<id>` except the viewer, who becomes `YOU_ID`.

export type ThreadId = Id<"threads">;
export type ThreadListRow = FunctionReturnType<typeof api.threads.list>[number];
export type ThreadBundle = NonNullable<
  FunctionReturnType<typeof api.threads.get>
>;
export type TimelineRow = FunctionReturnType<
  typeof api.threads.timeline
>[number];
export type SessionView = FunctionReturnType<
  typeof api.sessions.listForThread
>[number];
export type SessionBundle = NonNullable<
  FunctionReturnType<typeof api.sessions.get>
>;
export type SessionItemRow = SessionBundle["items"][number];
export type OrchestratorModelOption = FunctionReturnType<
  typeof api.orchestratorModels.list
>[number];

// ---- Queries ------------------------------------------------------------------------

export const threadListQuery = convexQuery(api.threads.list, {});
export const threadByKeyQuery = (key: string) =>
  convexQuery(api.threads.get, { key });
export const threadByIdQuery = (id: ThreadId) =>
  convexQuery(api.threads.get, { id });
/** Orchestrators mid-turn in one thread (their live step). */
export const threadLiveQuery = (threadId: ThreadId) =>
  convexQuery(api.threads.liveFor, { threadId });
/** Orchestrators mid-turn anywhere in the workspace (list typing dots). */
export const workspaceLiveQuery = convexQuery(api.threads.liveForWorkspace, {});
const KEEP_OPEN_MS = 15 * 60 * 1000;

/**
 * A thread page's query, kept live for a while after leaving it: going back to
 * a recent thread paints it at once, already up to date.
 */
export const keepOpen = <Q extends object>(
  query: Q
): Q & { gcTime: number } => ({ ...query, gcTime: KEEP_OPEN_MS });

/** The newest page of the timeline, as the thread page opens it (use-timeline.ts). */
export const threadTimelineQuery = (threadId: ThreadId) =>
  convexQuery(api.threads.timeline, { threadId, limit: TIMELINE_PAGE });
/** Approvals still waiting and PRs, wherever they sit in the timeline. */
export const threadCardsQuery = (threadId: ThreadId) =>
  convexQuery(api.threads.timelineCards, { threadId });
export const threadLinksQuery = (threadId: ThreadId) =>
  convexQuery(api.threads.links, { threadId });
export const threadSessionsQuery = (threadId: ThreadId) =>
  convexQuery(api.sessions.listForThread, { threadId });
export const sessionQuery = (sessionId: Id<"sessions">) =>
  convexQuery(api.sessions.get, { sessionId });
export const workspaceSessionsQuery = convexQuery(
  api.sessions.listForWorkspace,
  {}
);
export const orchestratorModelsQuery = convexQuery(
  api.orchestratorModels.list,
  {}
);

// ---- Keys and route params ---------------------------------------------------------------

/** Route param for a thread key: `HND-12` -> `hnd-12`. */
export const threadParam = (key: string) => key.toLowerCase();

const THREAD_PARAM = /^hnd-\d{1,9}$/iu;

/** Thread key for a route param (`hnd-12` -> `HND-12`); null if it isn't one. */
export const keyFromParam = (param: string): string | null =>
  THREAD_PARAM.test(param) ? param.toUpperCase() : null;

// ---- Time --------------------------------------------------------------------------------

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 1440;
const DAYS_PER_WEEK = 7;

/** Compact relative time from minutes: "now", "12m", "3h", "Yesterday", "4d", "2w". */
export const formatAgo = (minutes: number): string => {
  if (minutes < 1) {
    return "now";
  }
  if (minutes < MINUTES_PER_HOUR) {
    return `${minutes}m`;
  }
  if (minutes < MINUTES_PER_DAY) {
    return `${Math.round(minutes / MINUTES_PER_HOUR)}h`;
  }
  const days = Math.round(minutes / MINUTES_PER_DAY);
  if (days === 1) {
    return "Yesterday";
  }
  if (days < DAYS_PER_WEEK) {
    return `${days}d`;
  }
  return `${Math.round(days / DAYS_PER_WEEK)}w`;
};

/** Whole minutes from `at` to `now` (never negative). */
export const minutesSince = (at: number, now: number) =>
  Math.max(0, Math.floor((now - at) / MINUTE_MS));

/** `formatAgo` for a timestamp. */
export const formatAgoAt = (at: number, now: number) =>
  formatAgo(minutesSince(at, now));

const sameDay = (a: number, b: number) =>
  new Date(a).toDateString() === new Date(b).toDateString();

/** Timeline time: "2:05 PM" today, "Nov 20, 2:05 PM" before (user's format). */
export const formatClock = (at: number, now: number = Date.now()) =>
  sameDay(at, now) ? formatTimeValue(at) : formatDateTimeValue(at);

/** "Opened" label in the thread header: "today at 2:05 PM", "Nov 20, 2026". */
export const formatOpened = (at: number, now: number = Date.now()) =>
  sameDay(at, now)
    ? `today at ${formatTimeValue(at)}`
    : formatDateValue(at, { withYear: true });

// ---- Labels --------------------------------------------------------------------------------

/** Where a thread came from: a signal source kind, or opened by hand. */
export type ThreadSource = SignalCardSource | "manual" | "routine";

export const sourceLabel: Record<ThreadSource, string> = {
  sentry: "Sentry",
  posthog: "PostHog",
  clickhouse: "ClickHouse",
  github: "GitHub",
  vercel: "Vercel",
  linear: "Linear",
  grafana: "Grafana",
  webhook: "Webhook",
  manual: "Manual",
  routine: "Routine",
};

/** List-level state; "needs-you" is work blocked on a human, "backlog" is parked. */
export type ThreadListStatus =
  | "backlog"
  | "running"
  | "needs-you"
  | "review"
  | "done"
  | "failed"
  | "queued"
  | "cancelled";

export const listStatusLabel: Record<ThreadListStatus, string> = {
  backlog: "Backlog",
  running: "In progress",
  "needs-you": "Needs you",
  review: "Ready for you",
  done: "Done",
  failed: "Failed",
  queued: "To do",
  cancelled: "Cancelled",
};

/** Glyph for the DESIGN.md 2.3 status icon. */
export const listStatusGlyph: Record<ThreadListStatus, ThreadStatus> = {
  backlog: "backlog",
  running: "progress",
  "needs-you": "progress",
  review: "review",
  done: "done",
  failed: "failed",
  queued: "todo",
  cancelled: "cancelled",
};

const statusToList: Record<ThreadStatus, ThreadListStatus> = {
  backlog: "backlog",
  todo: "queued",
  progress: "running",
  review: "review",
  done: "done",
  failed: "failed",
  cancelled: "cancelled",
};

/** List status: attention wins over the thread status while it's open. */
export const toListStatus = (
  status: ThreadStatus,
  attention: "none" | "needs-you"
): ThreadListStatus => {
  const closed =
    status === "done" || status === "failed" || status === "cancelled";
  return attention === "needs-you" && !closed
    ? "needs-you"
    : statusToList[status];
};

/** Statuses a person can move a thread to from the header. */
export const THREAD_STATUSES: readonly ThreadStatus[] = [
  "backlog",
  "todo",
  "progress",
  "review",
  "done",
  "failed",
  "cancelled",
];

// ---- Harnesses and models -------------------------------------------------------------------

/** Display name of a harness id (`claude-code` -> "Claude Agent"). */
export const harnessName = (harnessId: string): string =>
  getHarness(harnessId)?.name ?? harnessId;

/** Display name of an agent's model: orchestrator catalog, else the harness's models. */
export const modelLabel = (
  modelId: string,
  harnessId: string | undefined,
  orchestratorModels: readonly OrchestratorModelOption[]
): string => {
  if (harnessId) {
    return (
      getModelsForHarness(harnessId).find((model) => model.id === modelId)
        ?.name ?? modelId
    );
  }
  return (
    orchestratorModels.find((model) => model.id === modelId)?.label ?? modelId
  );
};

/** models.dev provider id for an orchestrator catalog provider ("Z.ai" -> "zai"). */
export const providerIconId = (provider: string) =>
  provider.toLowerCase().replace(/[^a-z0-9-]/gu, "");

// ---- Participants -----------------------------------------------------------------------------

/** Maps backend participant keys to UI ids: the viewer's key becomes `YOU_ID`. */
export const participantIdMapper =
  (viewerKey: string | undefined) =>
  (key: string): string =>
    key === viewerKey ? YOU_ID : key;

export const toHuman = (
  human: ThreadBundle["humans"][number]
): HumanParticipant => ({
  kind: "human",
  id: human.isYou ? YOU_ID : human.key,
  name: human.name,
  handle: human.handle,
  image: human.image,
  isYou: human.isYou,
  color: colorFor(human.userId),
  presence: human.isYou ? "online" : undefined,
});

interface AgentContext {
  /** Thread's lead orchestrator. */
  leadOrchestratorId: Id<"orchestrators">;
  now: number;
  orchestratorModels: readonly OrchestratorModelOption[];
  orchestrators: readonly OrchestratorView[];
  /** Agent key of the orchestrator agent for each Convex orchestrator id. */
  ownerKeys: Map<string, string>;
}

const SECOND_MS = 1000;

/** One `agentLive` row (api.threads.liveFor / liveForWorkspace). */
export type LiveRow = FunctionReturnType<typeof api.threads.liveFor>[number];

const liveRowKey = (threadId: string, agentKey: string) =>
  `${threadId}:${agentKey}`;

/** Live steps by `threadId:agentKey`, for withLive. */
export const liveIndex = (
  rows: readonly LiveRow[] | undefined
): Map<string, LiveState> =>
  new Map(
    (rows ?? []).map((row) => [
      liveRowKey(row.threadId, row.agentKey),
      row.draft ? { ...row.live, draft: row.draft } : row.live,
    ])
  );

/**
 * Orchestrators get their live step from the separate live query (agent rows
 * don't carry it, so live writes don't re-run threads.get / list).
 */
export const withLive = (
  agents: AgentParticipant[],
  threadId: string,
  live: ReadonlyMap<string, LiveState>
): AgentParticipant[] => {
  if (live.size === 0) {
    return agents;
  }
  return agents.map((agent) => {
    const step =
      agent.kind === "orchestrator"
        ? live.get(liveRowKey(threadId, agent.id))
        : undefined;
    return step ? { ...agent, live: step } : agent;
  });
};

export const toAgent = (
  agent: Doc<"threadAgents">,
  context: AgentContext
): AgentParticipant => {
  const orchestrator = context.orchestrators.find(
    (item) => item._id === agent.orchestratorId
  );
  const isOrchestrator = agent.kind === "orchestrator";
  // An agent role a chat talks to answers on an orchestrator row (roleId
  // set): never the lead. In a chat that switched orchestrators, the
  // workspace's lead (Handoff) keeps its look.
  const isLead =
    isOrchestrator &&
    agent.roleId === undefined &&
    (orchestrator?.isLead ??
      agent.orchestratorId === context.leadOrchestratorId);
  const leadKey = context.ownerKeys.get(context.leadOrchestratorId);
  return {
    id: agent.key,
    handle: agent.key,
    // "Fixer 2" for @fixer-2 (older rows stored the plain role name).
    name: agentDisplayName(agent.name, agent.key),
    kind: agent.kind,
    role: agent.roleLabel,
    roleId: agent.roleId,
    status: agent.status,
    activity: agent.activity,
    activityElapsed:
      agent.status === "working" && agent.activityStartedAt !== undefined
        ? Math.max(
            0,
            Math.floor((context.now - agent.activityStartedAt) / SECOND_MS)
          )
        : undefined,
    activityStartedAt:
      agent.status === "working" ? agent.activityStartedAt : undefined,
    cost: agent.costUsd,
    delegatedById: agent.delegatedByKey,
    harness: agent.harnessId ? harnessName(agent.harnessId) : undefined,
    icon: isOrchestrator ? (orchestrator?.icon ?? "shield") : undefined,
    isLead,
    leadsThread:
      isOrchestrator &&
      !isLead &&
      agent.roleId === undefined &&
      agent.orchestratorId === context.leadOrchestratorId,
    orchestratorId: isOrchestrator
      ? agent.key
      : (context.ownerKeys.get(agent.orchestratorId) ?? leadKey ?? agent.key),
    lastActive:
      agent.lastActiveAt === undefined
        ? "—"
        : formatAgoAt(agent.lastActiveAt, context.now),
    model: modelLabel(
      agent.modelId,
      agent.harnessId,
      context.orchestratorModels
    ),
    sessionId: agent.sessionId,
    slug: isOrchestrator ? orchestrator?.slug : undefined,
  };
};

/** Agent key of each orchestrator agent, by its Convex orchestrator id. */
export const orchestratorKeys = (agents: readonly Doc<"threadAgents">[]) =>
  new Map(
    agents
      .filter((agent) => agent.kind === "orchestrator" && !agent.roleId)
      .map((agent) => [agent.orchestratorId as string, agent.key])
  );

// ---- Timeline -------------------------------------------------------------------------------

type IdMap = (key: string) => string;

type ApprovalPurpose = NonNullable<
  Extract<Doc<"threadActivities">, { type: "approval" }>["purpose"]
>;

/** "switch @fixer to Claude Haiku 5.5", "open @fixer's PR". */
const approvalPurposeText = (purpose: ApprovalPurpose): string => {
  switch (purpose.kind) {
    case "update_role": {
      const harness = purpose.harness ? harnessName(purpose.harness) : null;
      const model = purpose.model
        ? modelLabel(purpose.model, purpose.harness, [])
        : null;
      const target = [harness, model].filter(Boolean).join(" · ");
      return target
        ? `switch @${purpose.role} to ${target}`
        : `change @${purpose.role}`;
    }
    case "open_pr":
      return `open @${purpose.agent}'s pull request`;
    case "mark_ready":
      return `mark @${purpose.agent}'s pull request ready`;
    case "merge":
      return `merge @${purpose.agent}'s pull request`;
    case "mcp_write":
      return `use ${toolLabel(purpose.tool)}`;
    case "workspace_change":
      return "change the workspace";
    default:
      return "delegate work";
  }
};

const optionalId = (map: IdMap, key: string | undefined) =>
  key === undefined ? undefined : map(key);

/** The PR row's "how" phrase, once the backend sends one. */
const optionalHow = (row: object): string | undefined => {
  const how: unknown = Reflect.get(row, "how");
  return typeof how === "string" ? how : undefined;
};

/** A Convex timeline row as the UI `Activity` it mirrors. */
export const toActivity = (
  row: TimelineRow,
  map: IdMap,
  now: number
): Activity => {
  const base = {
    id: row._id,
    at: formatClock(row.at, now),
    time: row.at,
  };
  switch (row.type) {
    case "signal":
      return {
        ...base,
        type: "signal",
        context: row.context,
        environment: row.environment,
        issueKey: row.issueKey,
        label: row.label,
        source: row.source,
        stats: row.stats,
        title: row.title,
      };
    case "message":
      return {
        ...base,
        type: "message",
        ask: row.ask
          ? {
              state: row.ask.state,
              choices: row.ask.choices ?? [],
              askedIds: (row.ask.userIds ?? []).map((id) => map(`user:${id}`)),
              answeredById: optionalId(map, row.ask.answeredBy),
              answer: row.ask.answer,
              ...(row.ask.questions ? { questions: row.ask.questions } : {}),
              ...(row.ask.answers ? { answers: row.ask.answers } : {}),
            }
          : undefined,
        ...(row.answersAskId ? { answersAskId: row.answersAskId } : {}),
        attachments: presentedFilesOf(row),
        ...partsOf(row),
        authorId: map(row.authorId),
        body: row.body,
      };
    case "delegation":
      return {
        ...base,
        type: "delegation",
        fromId: map(row.fromId),
        toId: map(row.toId),
        summary: row.summary,
        task: row.task,
      };
    case "update":
      return {
        ...base,
        type: "update",
        attachments: presentedFilesOf(row),
        ...partsOf(row),
        authorId: map(row.authorId),
        facts: row.facts ?? [],
        summary: row.summary,
        sessionId: row.sessionId,
      };
    case "approval":
      return {
        ...base,
        type: "approval",
        authorId: map(row.authorId),
        question: row.question,
        detail: row.detail,
        state: row.state,
        supersededReason: row.supersededReason,
        resolvedBy: optionalId(map, row.resolvedBy),
        purpose: row.purpose ? approvalPurposeText(row.purpose) : undefined,
        canAlways: row.canAlways,
        used: row.consumedAt !== undefined,
        source: {
          question: row.question,
          detail: row.detail,
          purpose: row.purpose,
          change: row.change,
        },
        change:
          row.change && row.purpose?.kind === "workspace_change"
            ? {
                target: row.change.target.label,
                rows: changeRows(row.change.before, row.change.after),
                capability: row.purpose.capability,
              }
            : undefined,
      };
    case "pr":
      return {
        ...base,
        type: "pr",
        authorId: map(row.authorId),
        additions: row.additions,
        deletions: row.deletions,
        files: row.files,
        how: optionalHow(row),
        branch: row.branch,
        checks: row.checks,
        number: row.number,
        state: row.state,
        title: row.title,
        url: row.url,
        sessionId: row.sessionId,
      };
    case "event":
      return {
        ...base,
        type: "event",
        actorId: optionalId(map, row.actorId),
        kind: row.kind,
        plan: row.plan,
        team: row.team,
        text: row.text,
      };
    case "handoff":
      return {
        ...base,
        type: "handoff",
        fromId: map(row.fromId),
        reason: row.reason,
        scope: row.scope,
        summary: row.summary,
        task: row.task,
        toId: map(row.toId),
      };
    default:
      return {
        ...base,
        type: "report",
        attachments: presentedFilesOf(row),
        ...partsOf(row),
        authorId: map(row.authorId),
        cost: row.cost,
        findings: row.findings,
        summary: row.summary,
        toId: map(row.toId),
        verdict: row.verdict,
      };
  }
};

export const toThreadLink = (
  row: Doc<"threadLinks">,
  map: IdMap,
  now: number
): ThreadLink => ({
  id: row._id,
  at: formatClock(row.at, now),
  detail: row.detail,
  how: row.how,
  kind: row.kind,
  linkedById: optionalId(map, row.linkedByKey),
  prNumber: row.prNumber,
  provider: row.provider,
  ref: row.ref,
  source: row.source,
  state: row.state,
  title: row.title,
  url: row.url,
});

/** A transcript row as the UI `SessionItem` (author keys mapped like the timeline). */
export const toSessionItem = (row: SessionItemRow, map: IdMap): SessionItem => {
  switch (row.type) {
    case "thought":
      return { id: row._id, type: "thought", text: row.text };
    case "tool-call":
      return {
        id: row._id,
        type: "tool-call",
        tool: row.tool,
        command: row.command,
        at: row.at,
      };
    case "tool-result":
      return {
        id: row._id,
        type: "tool-result",
        output: row.output,
        exitCode: row.exitCode,
        at: row.at,
      };
    case "message":
      return {
        id: row._id,
        type: "message",
        authorId: map(row.authorId),
        text: row.text,
      };
    default:
      return {
        id: row._id,
        type: "review",
        authorId: map(row.authorId),
        comments: row.comments,
        text: row.text,
        verdict: row.verdict,
      };
  }
};

// ---- Thread list -----------------------------------------------------------------------------

/** One row of /threads and /my-threads. */
export interface ThreadListItem {
  agents: AgentParticipant[];
  /** The member the thread is assigned to; unset = unassigned. */
  assigneeUserId?: string;
  cost: number;
  createdBy?: string;
  /** Works in a folder or repository; false = research (thread-kind.ts). */
  hasFolder: boolean;
  /** Route param (`hnd-12`). */
  id: string;
  /** The viewer opened, was @mentioned in, or was asked to approve in it. */
  involvesViewer?: boolean;
  key: string;
  lastUpdate?: { authorKey: string; text: string };
  priority: ThreadListRow["priority"];
  repo: string;
  /** Epoch ms a backlog thread is set to start on its own. */
  scheduledStartAt?: number;
  source: ThreadSource;
  sourceRef?: string;
  status: ThreadListStatus;
  threadId: ThreadId;
  title: string;
  updatedAt: number;
}

/** List agents carry less than thread agents: enough for the avatar stack. */
const toListAgent = (
  agent: ThreadListRow["agents"][number]
): AgentParticipant => ({
  id: agent.key,
  handle: agent.key,
  name: agentDisplayName(agent.name, agent.key),
  kind: agent.kind,
  status: agent.status,
  harness: agent.harnessId ? harnessName(agent.harnessId) : undefined,
  isLead: agent.isLead,
  icon: agent.icon,
  orchestratorId: agent.key,
  role: agent.kind === "orchestrator" ? "Orchestrator" : "Worker",
  cost: 0,
  lastActive: "",
  model: "",
});

export const toListItem = (row: ThreadListRow): ThreadListItem => ({
  id: threadParam(row.key),
  threadId: row._id,
  key: row.key,
  title: row.title,
  status: toListStatus(row.status, row.attention),
  source: row.source.kind,
  sourceRef: row.source.issueKey,
  repo: row.repoFullName ?? NO_REPO,
  hasFolder: row.hasFolder,
  agents: row.agents.map(toListAgent),
  assigneeUserId: row.assigneeUserId,
  cost: row.costUsd,
  createdBy: row.createdBy,
  involvesViewer: row.involvesViewer,
  lastUpdate: row.lastUpdate,
  priority: row.priority,
  scheduledStartAt: row.scheduledStartAt,
  updatedAt: row.updatedAt,
});

// ---- Errors -----------------------------------------------------------------------------------

/** The backend's user-facing message, or `fallback` for anything else. */
export const threadErrorMessage = (error: unknown, fallback: string) => {
  if (!(error instanceof ConvexError)) {
    return fallback;
  }
  if (typeof error.data === "string") {
    return error.data;
  }
  const message = (error.data as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : fallback;
};

/** Shown when a message on a Backlog thread isn't answered right away (planning chat only; no work starts). */
export const QUEUED_IN_BACKLOG =
  "Saved — Handoff will reply when it can. No work starts until you say so.";
