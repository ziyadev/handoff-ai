import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { SignalView } from "@handoff/backend/convex/signalModel";
import type { QueryClient } from "@tanstack/react-query";
import { useQuery } from "@tanstack/react-query";
import type { FunctionReturnType } from "convex/server";
import { useMemo } from "react";
import type { PipTone } from "#/components/thread/thread-parts.tsx";
import { harnessConnectionsQuery, useHarnesses } from "#/lib/harnesses.ts";
import type { InboxView, ThreadInboxView } from "#/lib/inbox.ts";
import {
  actorParticipant,
  inboxCountsQuery,
  isPendingApproval,
  isThreadItem,
  recentInboxQuery,
} from "#/lib/inbox.ts";
import { integrationConnectionsQuery } from "#/lib/integrations.ts";
import type { SessionState } from "#/lib/sessions.ts";
import { sessionDisplay, toSessionSummary } from "#/lib/sessions.ts";
import { sourceLabel as signalSourceLabel, useNow } from "#/lib/signals.ts";
import { orchestratorsQuery, useOrchestrators } from "#/lib/team.ts";
import type {
  AgentParticipant,
  Participant,
  ParticipantColor,
} from "#/lib/thread-types.ts";
import type { ThreadListItem, ThreadSource } from "#/lib/threads.ts";
import {
  colorFor,
  formatAgoAt,
  formatClock,
  NO_REPO,
  threadListQuery,
  threadParam,
  sourceLabel as threadSourceLabel,
  toListItem,
} from "#/lib/threads.ts";
import { membersQuery } from "#/lib/workspace.ts";

// Adapters and hooks behind the Home cards (components/home/): each returns
// `{ items, isPending, isError }` shaped for its card, built from the same
// Convex queries /inbox, /threads, /sessions, /signals and /settings/harnesses
// read, so subscriptions are shared. Nothing here is mocked.

export interface CardState<T> {
  isError: boolean;
  isPending: boolean;
  items: T[];
}

const usd = (amount: number): string => `$${amount.toFixed(2)}`;

export const workspaceSessionsListQuery = convexQuery(
  api.sessions.listForWorkspace,
  {}
);

const SIGNALS_TODAY_LIMIT = 50;
export const signalsTodayQuery = convexQuery(api.signals.list, {
  paginationOpts: { numItems: SIGNALS_TODAY_LIMIT, cursor: null },
});

/** Preloads the cards' queries (never throws; each card shows its own error). */
export const prefetchHome = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.prefetchQuery(inboxCountsQuery),
    queryClient.prefetchQuery(recentInboxQuery),
    queryClient.prefetchQuery(threadListQuery),
    queryClient.prefetchQuery(workspaceSessionsListQuery),
    queryClient.prefetchQuery(signalsTodayQuery),
    queryClient.prefetchQuery(harnessConnectionsQuery),
    queryClient.prefetchQuery(integrationConnectionsQuery),
    queryClient.prefetchQuery(orchestratorsQuery),
  ]);

// ---- Needs you ---------------------------------------------------------------------

export type NeedsYouKind =
  | "approval"
  | "request"
  | "mention"
  | "pr"
  | "failure"
  | "assignment"
  | "connection";

export interface NeedsYouItem {
  from: Participant;
  fromName: string;
  id: string;
  kind: NeedsYouKind;
  link: { hash?: string; threadId: string };
  pr?: { additions: number; deletions: number; number: number };
  text: string;
  threadKey: string;
  time: string;
}

const kindOfItem = (item: ThreadInboxView): NeedsYouKind =>
  item.kind === "review" ? "pr" : item.kind;

const textOfItem = (item: InboxView): string => {
  const { detail } = item;
  if (detail?.kind === "approval") {
    return detail.question;
  }
  if (detail?.kind === "review") {
    return detail.title;
  }
  return item.preview || item.title;
};

/** Still waiting on the viewer: a pending approval, or unread and unresolved. */
const needsViewer = (item: InboxView): boolean => {
  if (item.archivedAt !== undefined || item.resolvedAt !== undefined) {
    return false;
  }
  if (item.kind === "approval") {
    return isPendingApproval(item);
  }
  return item.readAt === undefined;
};

const toNeedsYou = (item: ThreadInboxView, now: number): NeedsYouItem => {
  const { detail } = item;
  return {
    id: item._id,
    kind: kindOfItem(item),
    from: actorParticipant(item.actor),
    fromName: item.actor.name,
    text: textOfItem(item),
    threadKey: item.thread.key,
    link: {
      threadId: threadParam(item.thread.key),
      hash: item.activityId ? `activity-${item.activityId}` : undefined,
    },
    pr:
      detail?.kind === "review"
        ? {
            number: detail.number,
            additions: detail.additions,
            deletions: detail.deletions,
          }
        : undefined,
    time: formatAgoAt(item.createdAt, now),
  };
};

export const useNeedsYou = (): CardState<NeedsYouItem> & {
  approvalsPending: number;
} => {
  const now = useNow();
  const { data, isError } = useQuery(recentInboxQuery);
  const { data: counts } = useQuery(inboxCountsQuery);
  const items = useMemo(
    () =>
      // Routine rows have no thread; they live in the inbox only.
      (data?.page ?? [])
        .filter(isThreadItem)
        .filter(needsViewer)
        .map((item) => toNeedsYou(item, now)),
    [data, now]
  );
  return {
    items,
    isPending: data === undefined && !isError,
    isError,
    approvalsPending: counts?.approvalsPending ?? 0,
  };
};

// ---- Live threads ------------------------------------------------------------------

export interface HomeHuman {
  color: ParticipantColor;
  id: string;
  image: string | null;
  name: string;
}

export interface LiveThread {
  /** Workers (harness agents); the orchestrator leads the status line. */
  agents: AgentParticipant[];
  cost: string;
  humans: HomeHuman[];
  /** Route param (`hnd-12`). */
  id: string;
  key: string;
  /** The latest one-line update on the thread. */
  line?: string;
  /** Who wrote the latest one-line update, when it's a known participant. */
  lineAuthor?: Participant;
  lineAuthorName?: string;
  repo?: string;
  source?: { kind: ThreadSource; label: string };
  title: string;
  updated: string;
}

const LIVE_STATUSES = new Set<ThreadListItem["status"]>([
  "running",
  "needs-you",
  "review",
]);

type Members = FunctionReturnType<typeof api.workspaces.members>;

const USER_PREFIX = "user:";

const toLiveThread = (
  item: ThreadListItem,
  members: Members | null | undefined,
  now: number
): LiveThread => {
  const creator = members?.members.find(
    (member) => member.userId === item.createdBy
  );
  const authorKey = item.lastUpdate?.authorKey;
  const authorAgent = item.agents.find((agent) => agent.id === authorKey);
  const authorMember = members?.members.find(
    (member) => `${USER_PREFIX}${member.userId}` === authorKey
  );
  let lineAuthor: Participant | undefined = authorAgent;
  if (authorMember) {
    lineAuthor = {
      kind: "human",
      id: `${USER_PREFIX}${authorMember.userId}`,
      name: authorMember.name,
      handle: "",
      image: authorMember.image,
      isYou: authorMember.isViewer,
      color: colorFor(authorMember.userId),
    };
  }
  return {
    id: item.id,
    key: item.key,
    title: item.title,
    updated: formatAgoAt(item.updatedAt, now),
    line: item.lastUpdate?.text,
    lineAuthor,
    lineAuthorName: lineAuthor?.name,
    agents: item.agents.filter((agent) => agent.harness),
    humans: creator
      ? [
          {
            id: creator.userId,
            name: creator.name,
            image: creator.image,
            color: colorFor(creator.userId),
          },
        ]
      : [],
    repo: item.repo === NO_REPO ? undefined : item.repo,
    source: { kind: item.source, label: threadSourceLabel[item.source] },
    cost: usd(item.cost),
  };
};

export const useLiveThreads = (): CardState<LiveThread> & {
  /** Every thread in the workspace (first-run detection). */
  total: number;
} => {
  const now = useNow();
  const { data, isError } = useQuery(threadListQuery);
  const { data: members } = useQuery(membersQuery);
  const items = useMemo(
    () =>
      (data ?? [])
        .map(toListItem)
        .filter((item) => LIVE_STATUSES.has(item.status))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((item) => toLiveThread(item, members, now)),
    [data, members, now]
  );
  return {
    items,
    isPending: data === undefined && !isError,
    isError,
    total: data?.length ?? 0,
  };
};

// ---- Live sessions -----------------------------------------------------------------

export interface LiveSession {
  agent: string;
  agentKey: string;
  cost: number;
  harness: string;
  harnessId: string;
  id: string;
  label: string;
  model: string;
  /** What a waiting session last did. */
  note?: string;
  participant: AgentParticipant;
  /** Epoch ms; the row's clock counts from it. */
  startedAt: number;
  threadId: string;
  threadKey: string;
  tone: PipTone;
}

const LIVE_SESSION_STATES = new Set<SessionState>([
  "starting",
  "running",
  "waiting",
]);

const isActiveState = (state: SessionState) =>
  state === "starting" || state === "running";

export const useLiveSessions = (): CardState<LiveSession> & {
  running: number;
  spend: number;
} => {
  const now = useNow();
  const { data, isError } = useQuery(workspaceSessionsListQuery);
  const { data: members } = useQuery(membersQuery);
  const sessions = useMemo(
    () =>
      (data ?? [])
        .filter((view) => LIVE_SESSION_STATES.has(view.state))
        .map((view): LiveSession => {
          const summary = toSessionSummary(view, members, now);
          const display = sessionDisplay(summary);
          return {
            id: summary.id,
            agent: summary.agent,
            agentKey: summary.agentKey,
            harness: summary.harness,
            harnessId: summary.harnessId,
            model: summary.model,
            threadId: summary.thread.id,
            threadKey: summary.thread.key,
            label: display.label,
            tone: display.tone,
            note:
              summary.state === "waiting" ? summary.lastActivity : undefined,
            startedAt: view.startedAt,
            cost: summary.cost,
            participant: {
              kind: "worker",
              id: summary.agentKey,
              handle: summary.agentKey,
              name: summary.agent,
              harness: summary.harness,
              orchestratorId: summary.agentKey,
              status: isActiveState(summary.state) ? "working" : "paused",
              model: summary.model,
              role: summary.role,
              lastActive: summary.lastActive,
              cost: summary.cost,
            },
          };
        })
        // Running and starting first, then waiting; each keeps its recency.
        .sort(
          (a, b) => Number(b.tone === "working") - Number(a.tone === "working")
        ),
    [data, members, now]
  );
  return {
    items: sessions,
    isPending: data === undefined && !isError,
    isError,
    running: sessions.filter((session) => session.tone === "working").length,
    spend: sessions.reduce((sum, session) => sum + session.cost, 0),
  };
};

// ---- Signals today -----------------------------------------------------------------

export type SignalOutcome = "opened" | "grouped" | "ignored" | "pending";

export interface HomeSignal {
  /** What happened to it, in a few words. */
  action: string;
  id: string;
  outcome: SignalOutcome;
  /** Signal source kind (`sentry`, `posthog`, ...), also its icon name. */
  source: string;
  sourceLabel: string;
  /** The thread it opened or joined (`/threads/$threadId`). */
  threadId?: string;
  time: string;
  title: string;
}

const outcomeOf = (signal: SignalView): SignalOutcome => {
  if (signal.status === "ignored") {
    return "ignored";
  }
  if (signal.threadId && signal.dispatch === "dispatched") {
    return signal.occurrenceCount > 1 ? "grouped" : "opened";
  }
  return "pending";
};

const actionOf = (
  signal: SignalView,
  outcome: SignalOutcome,
  threadKey: string | undefined
): string => {
  const target = threadKey ?? "a thread";
  switch (outcome) {
    case "ignored":
      return "Ignored";
    case "opened":
      return `Opened ${target}`;
    case "grouped":
      return `${signal.occurrenceCount} occurrences, grouped into ${target}`;
    default:
      if (signal.dispatch === "none") {
        return "Not dispatched";
      }
      return signal.decision.kind === "unmatched"
        ? "No rule matched yet"
        : "Waiting for a thread";
  }
};

const startOfDay = (now: number): number => {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
};

export const useSignalsToday = (): CardState<HomeSignal> => {
  const now = useNow();
  const { data, isError } = useQuery(signalsTodayQuery);
  const { data: threads } = useQuery(threadListQuery);
  const items = useMemo(() => {
    const keys = new Map(
      (threads ?? []).map((thread) => [thread._id as string, thread.key])
    );
    const since = startOfDay(now);
    return (data?.page ?? [])
      .filter((signal) => signal.lastSeenAt >= since)
      .map((signal): HomeSignal => {
        const outcome = outcomeOf(signal);
        const threadKey = signal.threadId
          ? keys.get(signal.threadId)
          : undefined;
        return {
          id: signal._id,
          source: signal.source,
          sourceLabel: signalSourceLabel(signal.source),
          title: signal.title,
          time: formatClock(signal.lastSeenAt, now),
          outcome,
          action: actionOf(signal, outcome, threadKey),
          threadId: threadKey ? threadParam(threadKey) : undefined,
        };
      });
  }, [data, threads, now]);
  return { items, isPending: data === undefined && !isError, isError };
};

// ---- Harness health ----------------------------------------------------------------

export interface BrokenHarness {
  /** Catalog id (`claude-code`), also the logo key. */
  id: string;
  name: string;
  state: "auth-expired" | "error";
}

export const useHarnessHealth = (): CardState<BrokenHarness> & {
  connected: boolean;
} => {
  const harnesses = useHarnesses();
  const { data, isError } = useQuery(harnessConnectionsQuery);
  const items = useMemo(
    () =>
      harnesses.flatMap((harness): BrokenHarness[] => {
        const health = harness.connection?.health;
        return health === "auth-expired" || health === "error"
          ? [{ id: harness.id, name: harness.name, state: health }]
          : [];
      }),
    [harnesses]
  );
  return {
    items,
    isPending: data === undefined && !isError,
    isError,
    connected: harnesses.some((harness) => harness.status === "connected"),
  };
};

// ---- Getting started ---------------------------------------------------------------

export interface SetupSteps {
  defaultModeSet: boolean;
  harnessConnected: boolean;
  mcpConnected: boolean;
}

/**
 * Setup progress from real data. The default permission mode always has a value, so it counts as
 * set once the lead has been edited at all (its revision moves past the seed).
 */
export const useSetupSteps = (): {
  isPending: boolean;
  steps: SetupSteps;
} => {
  const harness = useHarnessHealth();
  const { data: connections, isError: connectionsError } = useQuery(
    integrationConnectionsQuery
  );
  const { orchestrators, isPending: orchestratorsPending } = useOrchestrators();
  const lead = orchestrators.find((item) => item.isLead) ?? orchestrators[0];
  return {
    isPending:
      harness.isPending ||
      (connections === undefined && !connectionsError) ||
      orchestratorsPending,
    steps: {
      harnessConnected: harness.connected,
      mcpConnected: (connections?.length ?? 0) > 0,
      defaultModeSet: lead !== undefined && lead.revision > 1,
    },
  };
};
