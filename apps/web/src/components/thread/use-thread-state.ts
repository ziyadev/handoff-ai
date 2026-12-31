import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { MentionInput } from "@handoff/backend/convex/mentionModel";
import type { ParsedLink } from "@handoff/backend/convex/threadLinkParse";
import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import { memberHandles } from "@handoff/backend/convex/threadModel";
import { useQuery } from "@tanstack/react-query";
import { useMutation } from "convex/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useEntityMentionables } from "#/components/composer/entity-mentions.tsx";
import { useTimeline } from "#/components/thread/use-timeline.ts";
import { mentionsArg } from "#/lib/entity-mentions.ts";
import {
  createMessageOutbox,
  newClientId,
  outboxPersistence,
} from "#/lib/message-outbox.ts";
import { colorFor } from "#/lib/person-color.ts";
import { useNow } from "#/lib/signals.ts";
import { orchestratorsQuery } from "#/lib/team.ts";
import { NO_REPO } from "#/lib/thread-kind.ts";
import { sendTargetOf } from "#/lib/thread-send-target.ts";
import type {
  Activity,
  AgentParticipant,
  AgentTodoList,
  ApprovalActivity,
  HumanParticipant,
  Participant,
  PullRequestActivity,
  SessionItem,
  ThreadDetail,
  ThreadLink,
  ThreadStatus,
  ThreadTodo,
} from "#/lib/thread-types.ts";
import type { SessionView, ThreadBundle, TimelineRow } from "#/lib/threads.ts";
import {
  formatClock,
  formatOpened,
  keepOpen,
  orchestratorKeys,
  orchestratorModelsQuery,
  participantIdMapper,
  QUEUED_IN_BACKLOG,
  threadErrorMessage,
  threadParam,
  toActivity,
  toAgent,
  toHuman,
  toSessionItem,
  toThreadLink,
} from "#/lib/threads.ts";
import { membersQuery } from "#/lib/workspace.ts";

// The single hook the thread page reads: one thread from Convex
// (api.threads.get / timeline / links / liveFor, api.sessions.listForThread) adapted
// into the UI shapes of lib/thread-types.ts, plus its writes. Every query is
// a live subscription, so agents, the timeline and sessions update on their own.

export const isAgent = (
  participant: Participant | undefined
): participant is AgentParticipant =>
  participant !== undefined && participant.kind !== "human";

/** A thread link with who linked it and, for PRs, the live timeline card. */
export interface ResolvedLink {
  link: ThreadLink;
  /** Undefined when Handoff linked it automatically. */
  linker: Participant | undefined;
  /** Same object the timeline's PR card renders, so state flips in both. */
  pr?: PullRequestActivity;
  /** The linking worker's session, for "Review changes". */
  sessionId?: string;
}

const EMPTY_ROWS: never[] = [];
const VIEWER_PREFIX = "user:";

/** Driver of an agent's session, as the panel and sheet show it. */
export type SessionDriverInfo =
  | { kind: "agent" }
  | {
      image: string | null;
      kind: "human";
      name: string;
      self: boolean;
    };

const resolveLinks = (
  links: ThreadLink[],
  prs: PullRequestActivity[],
  byId: Map<string, Participant>
): ResolvedLink[] =>
  links.map((link) => {
    const linker = link.linkedById ? byId.get(link.linkedById) : undefined;
    const pr =
      link.prNumber === undefined
        ? undefined
        : [...prs].reverse().find((item) => item.number === link.prNumber);
    return {
      link,
      linker,
      pr,
      sessionId:
        pr?.sessionId ?? (pr && isAgent(linker) ? linker.sessionId : undefined),
    };
  });

const toDetail = (
  bundle: ThreadBundle,
  participants: Participant[],
  now: number
): ThreadDetail => {
  const { thread } = bundle;
  return {
    id: threadParam(thread.key),
    key: thread.key,
    title: thread.title,
    status: thread.status,
    attention: thread.attention,
    costUsd: thread.costUsd,
    opened: formatOpened(thread.createdAt, now),
    participants,
    priority: thread.priority ?? "none",
    repo: thread.repoFullName ?? NO_REPO,
    hasFolder: bundle.hasFolder,
    scheduledStartAt: thread.scheduledStartAt,
    source: {
      icon: thread.source.kind,
      issueKey: thread.source.issueKey ?? "",
      label: thread.source.label,
      routineId: thread.source.routineId,
      url: thread.source.url,
    },
  };
};

/** Toasts a failed write with the backend's message. */
const reportError = (error: unknown, fallback: string) => {
  toast.error(threadErrorMessage(error, fallback));
};

/** One message as the outbox hands it to `threads.sendMessages`. */
interface OutboxThreadMessage {
  body: string;
  clientId: string;
  /** The apps it @mentions (lib/entity-mentions.ts). */
  mentions?: MentionInput[];
}

const useThreadWrites = (
  threadId: Id<"threads"> | undefined,
  sessionOf: (agentId: string) => Id<"sessions"> | undefined,
  parked: boolean
) => {
  const sendMessages = useMutation(api.threads.sendMessages);
  const mentionables = useEntityMentionables();
  const setThreadStatus = useMutation(api.threads.setStatus);
  const addLinkMutation = useMutation(api.threads.addLink);
  const removeLink = useMutation(api.threads.removeLink);
  const restoreLinkMutation = useMutation(api.threads.restoreLink);
  const handBackMutation = useMutation(api.sessions.handBack);
  const stopMutation = useMutation(api.sessions.stop);
  const suspendMutation = useMutation(api.sessions.suspend);
  const resumeMutation = useMutation(api.sessions.resume);
  // Optimistic: the picker shows the new mode at once on every `get` of
  // this thread; a failure rolls it back.
  const setPermissionModeMutation = useMutation(
    api.threads.setPermissionMode
  ).withOptimisticUpdate((store, { threadId: id, mode }) => {
    for (const { args, value } of store.getAllQueries(api.threads.get)) {
      if (value?.thread._id === id) {
        store.setQuery(api.threads.get, args, {
          ...value,
          permissionMode: mode ?? value.defaultPermissionMode,
          permissionModeOverridden: mode !== null,
        });
      }
    }
  });

  // In the order typed; a burst typed while one is on its way goes in one
  // call, and a dropped call is retried (message-outbox.ts). Saved on disk
  // until stored, so closing the app mid-queue loses nothing.
  const outbox = useMemo(() => {
    if (!threadId) {
      return;
    }
    return createMessageOutbox({
      ...outboxPersistence<OutboxThreadMessage>("thread", threadId),
      send: (messages: OutboxThreadMessage[]) =>
        sendMessages({ threadId, messages }),
    });
  }, [sendMessages, threadId]);
  /** Posts a message; the new activity's id, or undefined after toasting a failure. */
  const postMessage = useCallback(
    async (body: string): Promise<string | undefined> => {
      if (!outbox) {
        return;
      }
      const result = await outbox.push({
        body,
        clientId: newClientId(),
        ...mentionsArg(body, mentionables),
      });
      if (!result.ok) {
        reportError(result.error, "Couldn't send the message. Try again.");
        return;
      }
      const { activityId, wokeOrchestrator } = result.value;
      if (parked && !wokeOrchestrator) {
        toast(QUEUED_IN_BACKLOG);
      }
      return activityId;
    },
    [mentionables, outbox, parked]
  );
  const setStatus = useCallback(
    (status: ThreadStatus) => {
      if (!threadId) {
        return;
      }
      setThreadStatus({ threadId, status }).catch((error: unknown) =>
        reportError(error, "Couldn't change the status. Try again.")
      );
    },
    [setThreadStatus, threadId]
  );
  const setPermissionMode = useCallback(
    (mode: PermissionMode | null) => {
      if (!threadId) {
        return;
      }
      setPermissionModeMutation({ threadId, mode }).catch((error: unknown) =>
        reportError(error, "Couldn't change the permission mode. Try again.")
      );
    },
    [setPermissionModeMutation, threadId]
  );
  const linkToThread = useCallback(
    async (link: ParsedLink): Promise<boolean> => {
      if (!threadId) {
        return false;
      }
      try {
        await addLinkMutation({ threadId, url: link.url });
        return true;
      } catch (error) {
        reportError(error, "Couldn't link that. Try again.");
        return false;
      }
    },
    [addLinkMutation, threadId]
  );
  const unlinkFromThread = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        await removeLink({ linkId: id as Id<"threadLinks"> });
        return true;
      } catch (error) {
        reportError(error, "Couldn't unlink that. Try again.");
        return false;
      }
    },
    [removeLink]
  );
  const restoreThreadLink = useCallback(
    (id: string) => {
      restoreLinkMutation({ linkId: id as Id<"threadLinks"> }).catch(
        (error: unknown) =>
          reportError(error, "Couldn't restore the link. Try again.")
      );
    },
    [restoreLinkMutation]
  );

  const onSession = useCallback(
    async (
      agentId: string,
      run: (sessionId: Id<"sessions">) => Promise<null>,
      fallback: string
    ): Promise<boolean> => {
      const sessionId = sessionOf(agentId);
      if (!sessionId) {
        toast.error("This agent has no session yet.");
        return false;
      }
      try {
        await run(sessionId);
        return true;
      } catch (error) {
        reportError(error, fallback);
        return false;
      }
    },
    [sessionOf]
  );
  const handBack = useCallback(
    (agentId: string) =>
      onSession(
        agentId,
        (sessionId) => handBackMutation({ sessionId }),
        "Couldn't hand the session back."
      ),
    [handBackMutation, onSession]
  );
  const stopSession = useCallback(
    (agentId: string) =>
      onSession(
        agentId,
        (sessionId) => stopMutation({ sessionId }),
        "Couldn't stop the session."
      ),
    [onSession, stopMutation]
  );
  const suspendSession = useCallback(
    (agentId: string) =>
      onSession(
        agentId,
        (sessionId) => suspendMutation({ sessionId }),
        "Couldn't pause the session."
      ),
    [onSession, suspendMutation]
  );
  const resumeSession = useCallback(
    (agentId: string) =>
      onSession(
        agentId,
        (sessionId) => resumeMutation({ sessionId }),
        "Couldn't start the session."
      ),
    [onSession, resumeMutation]
  );
  return {
    handBack,
    linkToThread,
    postMessage,
    restoreThreadLink,
    resumeSession,
    setPermissionMode,
    setStatus,
    stopSession,
    suspendSession,
    unlinkFromThread,
  };
};

/** A message the viewer sent that the timeline hasn't delivered yet. */
interface PendingMessage {
  /** Set once the mutation resolves; the real activity's id. */
  activityId?: string;
  at: number;
  body: string;
  /** Stable React key, kept by the real row that replaces it. */
  key: string;
  /** Message ids already in the timeline when it was sent. */
  seen: Set<string>;
  threadId: Id<"threads">;
}

const keyed = new WeakMap<Activity, Activity>();

/** The real row under its optimistic one's key; the same object every time. */
const withClientKey = (activity: Activity, clientKey: string): Activity => {
  const known = keyed.get(activity);
  if (known?.clientKey === clientKey) {
    return known;
  }
  const next = { ...activity, clientKey };
  keyed.set(activity, next);
  return next;
};

/**
 * Optimistic sends: a pending message sits at the end of the timeline until
 * the real activity arrives, which then inherits its React key (no remount, no
 * jump). The real row is found by the mutation's activityId, or, if the
 * subscription wins the race, by the viewer's identical new message.
 */
const withPendingMessages = (
  activities: Activity[],
  pending: PendingMessage[],
  viewerId: string,
  now: number
): Activity[] => {
  if (pending.length === 0) {
    return activities;
  }
  const claimed = new Map<string, string>();
  const waiting: PendingMessage[] = [];
  for (const item of pending) {
    const real = activities.find(
      (activity) =>
        !claimed.has(activity.id) &&
        (item.activityId
          ? activity.id === item.activityId
          : activity.type === "message" &&
            activity.authorId === viewerId &&
            activity.body.trim() === item.body &&
            !item.seen.has(activity.id))
    );
    if (real) {
      claimed.set(real.id, item.key);
    } else {
      waiting.push(item);
    }
  }
  const merged = activities.map((activity) => {
    const clientKey = claimed.get(activity.id);
    return clientKey ? withClientKey(activity, clientKey) : activity;
  });
  for (const item of waiting) {
    merged.push({
      at: formatClock(item.at, now),
      authorId: viewerId,
      body: item.body,
      id: item.key,
      pending: true,
      time: item.at,
      type: "message",
    });
  }
  return merged;
};

/**
 * Live sessions of the thread's workers by agent key: every run, oldest
 * first (a worker keeps its key when it runs again), and the latest.
 */
const useThreadSessions = (threadId: Id<"threads"> | undefined) => {
  const { data } = useQuery(
    keepOpen(
      convexQuery(api.sessions.listForThread, threadId ? { threadId } : "skip")
    )
  );
  return useMemo(() => {
    const runs = new Map<string, SessionView[]>();
    const byId = new Map<string, SessionView>();
    for (const session of data ?? EMPTY_ROWS) {
      const list = runs.get(session.agentKey);
      if (list) {
        list.push(session);
      } else {
        runs.set(session.agentKey, [session]);
      }
      byId.set(session._id, session);
    }
    return { byId, runs };
  }, [data]);
};

const startOfDay = (at: number) => new Date(at).setHours(0, 0, 0, 0);
const DAY_CHECK_MS = 60_000;

/**
 * Midnight of the current day. Timeline times read "2:05 PM" today and "Nov
 * 20, 2:05 PM" after, so they change once a day, not on every minute's tick.
 */
const useToday = (): number => {
  const [today, setToday] = useState(() => startOfDay(Date.now()));
  useEffect(() => {
    const timer = window.setInterval(
      () => setToday(startOfDay(Date.now())),
      DAY_CHECK_MS
    );
    return () => window.clearInterval(timer);
  }, []);
  return today;
};

/**
 * `toActivity` that returns the same object for the same row. Convex sends the
 * whole timeline on every change and unchanged rows keep their identity, so
 * only the new or edited entries re-render.
 */
const activityMapper = (mapId: (key: string) => string, today: number) => {
  const seen = new WeakMap<TimelineRow, Activity>();
  return (row: TimelineRow): Activity => {
    const known = seen.get(row);
    if (known) {
      return known;
    }
    const activity = toActivity(row, mapId, today);
    seen.set(row, activity);
    return activity;
  };
};

/** Who drives a session: the agent, the viewer, or another member. */
export const useDriverInfo = () => {
  const { data: members } = useQuery(membersQuery);
  return useCallback(
    (driver: SessionView["driver"] | undefined): SessionDriverInfo => {
      if (driver?.kind !== "human") {
        return { kind: "agent" };
      }
      const member = members?.members.find(
        (item) => item.userId === driver.userId
      );
      return {
        kind: "human",
        name: member?.name ?? "A teammate",
        image: member?.image ?? null,
        self: member?.isViewer ?? false,
      };
    },
    [members]
  );
};

/** A thread by key (`HND-12`), or by id (a Home chat, which is a thread). */
export type ThreadRef = string | { id: Id<"threads"> };

export interface ThreadStateOptions {
  /**
   * Posts the viewer's message instead of `threads.sendMessage` (a chat sends
   * through `chats.send`, which wakes its orchestrator). Resolves false after
   * reporting a failure. The real row is then matched by its text.
   */
  post?: (body: string) => Promise<boolean>;
}

/**
 * Live state of one thread by key (`HND-12`) or id: `loading` until the first
 * result, `missing` when there's no such thread in this workspace, `failed`
 * when it couldn't be read.
 */
export const useThreadState = (
  /** Undefined reads nothing yet (a chat before its first message). */
  ref: ThreadRef | undefined,
  options: ThreadStateOptions = {}
) => {
  const now = useNow();
  let getArgs: { id: Id<"threads"> } | { key: string } | "skip" = "skip";
  if (typeof ref === "string") {
    getArgs = { key: ref };
  } else if (ref) {
    getArgs = { id: ref.id };
  }
  const { data: bundle, isError } = useQuery(
    keepOpen(convexQuery(api.threads.get, getArgs))
  );
  const threadId = bundle?.thread._id;
  const {
    hold: holdTimeline,
    pending: timelinePending,
    rows: timeline,
    window: timelineWindow,
    ...older
  } = useTimeline(threadId);
  const { data: cardRows } = useQuery(
    keepOpen(
      convexQuery(api.threads.timelineCards, threadId ? { threadId } : "skip")
    )
  );
  const { data: linkRows } = useQuery(
    keepOpen(convexQuery(api.threads.links, threadId ? { threadId } : "skip"))
  );
  const { data: todoRows } = useQuery(
    keepOpen(
      convexQuery(api.threadTodos.list, threadId ? { threadId } : "skip")
    )
  );
  const { data: agentTodoRows } = useQuery(
    keepOpen(
      convexQuery(
        api.sessionTodos.listForThread,
        threadId ? { threadId } : "skip"
      )
    )
  );
  const { data: orchestrators } = useQuery(orchestratorsQuery);
  const { data: models } = useQuery(orchestratorModelsQuery);
  const threadSessions = useThreadSessions(threadId);
  const driverInfo = useDriverInfo();

  const viewerKey = bundle?.viewerKey;
  const mapId = useMemo(() => participantIdMapper(viewerKey), [viewerKey]);
  const viewerUserId = viewerKey?.startsWith(VIEWER_PREFIX)
    ? viewerKey.slice(VIEWER_PREFIX.length)
    : undefined;

  const agents = useMemo(() => {
    if (!bundle) {
      return [];
    }
    const context = {
      leadOrchestratorId: bundle.thread.leadOrchestratorId,
      now,
      orchestratorModels: models ?? EMPTY_ROWS,
      orchestrators: orchestrators ?? EMPTY_ROWS,
      ownerKeys: orchestratorKeys(bundle.agents),
    };
    return bundle.agents.map((agent) => toAgent(agent, context));
  }, [bundle, models, now, orchestrators]);

  const humans = useMemo<HumanParticipant[]>(
    () => bundle?.humans.map(toHuman) ?? [],
    [bundle]
  );
  const participants = useMemo<Participant[]>(
    () => [...agents, ...humans],
    [agents, humans]
  );

  /** Workspace members the viewer can @mention (thread humans keep their handle). */
  const { data: memberData } = useQuery(membersQuery);
  const mentionablePeople = useMemo<HumanParticipant[]>(() => {
    const members = memberData?.members ?? EMPTY_ROWS;
    const handles = memberHandles(
      members,
      agents.map((agent) => agent.id)
    );
    const onThread = new Map(humans.map((human) => [human.id, human]));
    return members
      .filter((member) => !member.isViewer)
      .map((member) => {
        const memberKey = `${VIEWER_PREFIX}${member.userId}`;
        return (
          onThread.get(memberKey) ?? {
            kind: "human" as const,
            id: memberKey,
            name: member.name,
            handle: handles.get(member.userId) ?? member.name.toLowerCase(),
            image: member.image,
            color: colorFor(member.userId),
          }
        );
      });
  }, [agents, humans, memberData]);
  const byId = useMemo(
    () => new Map(participants.map((item) => [item.id, item])),
    [participants]
  );

  const today = useToday();
  const toItem = useMemo(() => activityMapper(mapId, today), [mapId, today]);
  const toEntry = useCallback(
    (row: TimelineRow) => {
      const activity = toItem(row);
      if (activity.type !== "pr" || !activity.sessionId) {
        return activity;
      }
      const ciNone =
        threadSessions.byId.get(activity.sessionId)?.ci?.state === "none";
      return ciNone ? { ...activity, ciNone } : activity;
    },
    [threadSessions, toItem]
  );
  const activities = useMemo(() => timeline.map(toEntry), [timeline, toEntry]);
  // Read apart from the timeline: they count even when it hasn't loaded far
  // enough up to show them.
  const cards = useMemo(
    () => (cardRows ?? EMPTY_ROWS).map(toEntry),
    [cardRows, toEntry]
  );
  const prs = useMemo(
    () =>
      cards.filter((item): item is PullRequestActivity => item.type === "pr"),
    [cards]
  );
  /** Approvals still waiting on a person, oldest first (pinned above the composer). */
  const pendingApprovals = useMemo(
    () =>
      cards.filter(
        (item): item is ApprovalActivity =>
          item.type === "approval" && item.state === "pending"
      ),
    [cards]
  );
  const links = useMemo(() => {
    const visible = (linkRows ?? EMPTY_ROWS)
      .filter((row) => row.removedAt === undefined)
      .map((row) => toThreadLink(row, mapId, today));
    return resolveLinks(visible, prs, byId);
  }, [byId, linkRows, mapId, prs, today]);

  const sessionOf = useCallback(
    (agentId: string) => {
      const agent = byId.get(agentId);
      return isAgent(agent) && agent.sessionId
        ? (agent.sessionId as Id<"sessions">)
        : undefined;
    },
    [byId]
  );
  const { postMessage, ...writes } = useThreadWrites(
    threadId,
    sessionOf,
    bundle?.thread.status === "backlog"
  );

  const [pending, setPending] = useState<PendingMessage[]>([]);
  const sentCount = useRef(0);
  const knownIds = useMemo(
    () => new Set(activities.map((item) => item.id)),
    [activities]
  );
  const latestIds = useRef(knownIds);
  latestIds.current = knownIds;
  const { post } = options;
  /**
   * Shows the message at once and posts it. Resolves false after toasting a
   * failure (the pending row is gone), so the composer can restore its text.
   */
  // A chat posts by its id even before the thread loads (a busy backend),
  // so Enter never silently does nothing.
  const sendTo = sendTargetOf(threadId, ref);
  const sendMessage = useCallback(
    async (body: string): Promise<boolean> => {
      if (!sendTo) {
        return false;
      }
      sentCount.current += 1;
      const pendingKey = `pending-${sentCount.current}`;
      setPending((current) => [
        ...current,
        {
          at: Date.now(),
          body,
          key: pendingKey,
          seen: latestIds.current,
          threadId: sendTo,
        },
      ]);
      if (post) {
        const posted = await post(body);
        if (!posted) {
          setPending((current) =>
            current.filter((item) => item.key !== pendingKey)
          );
        }
        return posted;
      }
      const activityId = await postMessage(body);
      if (activityId === undefined) {
        setPending((current) =>
          current.filter((item) => item.key !== pendingKey)
        );
        return false;
      }
      setPending((current) =>
        current.map((item) =>
          item.key === pendingKey ? { ...item, activityId } : item
        )
      );
      return true;
    },
    [post, postMessage, sendTo]
  );
  const viewerId = mapId(viewerKey ?? "");
  const timelineItems = useMemo(
    () =>
      withPendingMessages(
        activities,
        pending.filter((item) => item.threadId === threadId),
        viewerId,
        today
      ),
    [activities, pending, threadId, today, viewerId]
  );

  /** An agent's runs (sessions), oldest first. */
  const runsFor = useCallback(
    (agentId: string): SessionView[] =>
      threadSessions.runs.get(agentId) ?? EMPTY_ROWS,
    [threadSessions]
  );
  /** The agent's current run: its `sessionId`, else its latest. */
  const sessionFor = useCallback(
    (agentId: string): SessionView | undefined => {
      const agent = byId.get(agentId);
      const current =
        isAgent(agent) && agent.sessionId
          ? threadSessions.byId.get(agent.sessionId)
          : undefined;
      return current ?? runsFor(agentId).at(-1);
    },
    [byId, runsFor, threadSessions]
  );
  /** One run by session id (deep links, the run switcher). */
  const sessionById = useCallback(
    (sessionId: string) => threadSessions.byId.get(sessionId),
    [threadSessions]
  );

  /** Agent whose session the viewer is driving, if any. */
  const drivingId =
    agents.find((agent) => {
      const driver = sessionFor(agent.id)?.driver;
      return driver?.kind === "human" && driver.userId === viewerUserId;
    })?.id ?? null;

  const thread = useMemo(
    () => (bundle ? toDetail(bundle, participants, now) : undefined),
    [bundle, now, participants]
  );

  let status: "failed" | "loading" | "missing" | "ready" = "ready";
  if (bundle === undefined) {
    status = isError ? "failed" : "loading";
  } else if (!thread) {
    status = "missing";
  }

  return {
    ...writes,
    activities: timelineItems,
    agents,
    byId,
    driverInfo,
    drivingId,
    links,
    mapId,
    mentionablePeople,
    participants,
    /** The permission mode the orchestrator's tools enforce on this thread. */
    permissionMode: bundle?.permissionMode,
    /** The lead's default mode (the picker's "Use default"). */
    permissionModeDefault: bundle?.defaultPermissionMode,
    /** True when the mode was picked on this thread. */
    permissionModeOverridden: bundle?.permissionModeOverridden,
    pendingApprovals,
    viewerId,
    /** Timeline still loading (the header can already render). */
    timelinePending,
    timelineWindow,
    /** Fixes where the timeline starts, for a reader who scrolled up. */
    holdTimeline,
    ...older,
    runsFor,
    sessionById,
    sessionFor,
    sendMessage,
    status,
    thread,
    threadId,
    /** The orchestrator's plan, in order. */
    todos: (todoRows ?? EMPTY_ROWS) as ThreadTodo[],
    /** Each agent run's own to-do list (its harness's), by session. */
    agentTodos: (agentTodoRows ?? EMPTY_ROWS) as AgentTodoList[],
  };
};

export type ThreadState = ReturnType<typeof useThreadState>;

/** The transcript of one session, live, with authors mapped like the timeline. */
export const useSessionTranscript = (
  sessionId: string | undefined,
  mapId: (key: string) => string
): { items: SessionItem[]; pending: boolean } => {
  const { data } = useQuery(
    convexQuery(
      api.sessions.get,
      sessionId ? { sessionId: sessionId as Id<"sessions"> } : "skip"
    )
  );
  const items = useMemo(
    () => data?.items.map((row) => toSessionItem(row, mapId)) ?? [],
    [data, mapId]
  );
  return { items, pending: sessionId !== undefined && data === undefined };
};
