import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { SignalView } from "@handoff/backend/convex/signalModel";
import { useQuery } from "@tanstack/react-query";
import type { FunctionReturnType } from "convex/server";
import { useMemo } from "react";
import type { PipTone } from "#/components/thread/thread-parts.tsx";
import { actorParticipant, recentInboxQuery } from "#/lib/inbox.ts";
import { colorFor } from "#/lib/person-color.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";
import type { PageQuery } from "#/lib/route-data.ts";
import type { SessionState } from "#/lib/sessions.ts";
import { sessionDisplay, toSessionSummary } from "#/lib/sessions.ts";
import { setupStatusQuery } from "#/lib/setup.ts";
import { sourceLabel as signalSourceLabel, useNow } from "#/lib/signals.ts";
import { orchestratorsQuery } from "#/lib/team.ts";
import { NO_REPO } from "#/lib/thread-kind.ts";
import type {
  AgentParticipant,
  Participant,
  ParticipantColor,
} from "#/lib/thread-types.ts";
import type { ThreadListItem, ThreadSource } from "#/lib/threads.ts";
import {
  formatAgoAt,
  formatClock,
  threadListQuery,
  threadParam,
  sourceLabel as threadSourceLabel,
  toListItem,
} from "#/lib/threads.ts";
import { activeWorkspaceQuery, membersQuery } from "#/lib/workspace.ts";

// Adapters and hooks behind the Home cards (components/home/): each returns
// `{ items, isPending, isError }` shaped for its card, built from the same
// Convex queries /inbox, /threads, /sessions and /signals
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

/** The viewer's open asks and approvals (the one "needs you" set). */
export const needsInputQuery = convexQuery(api.inbox.needsInput, {});

/** What Home shows before anything is opened (composer, setup, cards). */
export const HOME_QUERIES: readonly PageQuery[] = [
  setupStatusQuery,
  recentInboxQuery,
  needsInputQuery,
  threadListQuery,
  orchestratorsQuery,
  repositoriesOverviewQuery,
  activeWorkspaceQuery,
  membersQuery,
];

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
  /** Pending approval: the approval's timeline row (Approve / Deny act on it). */
  approvalId?: string;
  /** A workspace-change approval: the capability approving it needs. */
  capability?: string;
  /** An ask's quick replies (one click answers it). */
  choices?: readonly string[];
  from: Participant;
  fromName: string;
  id: string;
  kind: NeedsYouKind;
  link: { hash?: string; threadId: string };
  pr?: { additions: number; deletions: number; number: number };
  text: string;
  /** The thread's Convex id (a reply goes there). */
  threadDocId: Id<"threads">;
  threadKey: string;
  threadTitle: string;
  time: string;
  /** Not seen yet. */
  unread: boolean;
}

export type NeedsInputItem = FunctionReturnType<
  typeof api.inbox.needsInput
>[number];

export const toNeedsYou = (
  item: NeedsInputItem,
  now: number
): NeedsYouItem => ({
  id: item._id,
  kind: item.kind,
  from: actorParticipant(item.actor),
  fromName: item.actor.name,
  text: item.title,
  threadKey: item.threadKey,
  threadTitle: item.threadTitle,
  threadDocId: item.threadId,
  link: {
    threadId: threadParam(item.threadKey),
    hash: item.activityId ? `activity-${item.activityId}` : undefined,
  },
  ...(item.kind === "approval" && item.activityId
    ? { approvalId: item.activityId }
    : {}),
  ...(item.capability ? { capability: item.capability } : {}),
  ...(item.choices ? { choices: item.choices } : {}),
  time: formatAgoAt(item.createdAt, now),
  unread: item.unread,
});

/**
 * What waits on the viewer: open asks and pending approvals, read or not
 * (`inbox.needsInput`; the Inbox badge counts the same set). Leaves the list
 * once answered, wherever it was answered.
 */
export const useNeedsYou = (): CardState<NeedsYouItem> => {
  const now = useNow();
  const { data, isError } = useQuery(needsInputQuery);
  const items = useMemo(
    () => (data ?? []).map((item) => toNeedsYou(item, now)),
    [data, now]
  );
  return {
    items,
    isPending: data === undefined && !isError,
    isError,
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
  /** Only the ones working right now (a turn starting or running). */
  working: LiveSession[];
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
  const working = useMemo(
    () => sessions.filter((session) => session.tone === "working"),
    [sessions]
  );
  return {
    items: sessions,
    isPending: data === undefined && !isError,
    isError,
    running: working.length,
    working,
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
