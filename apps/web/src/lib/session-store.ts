import { useMemo, useSyncExternalStore } from "react";
import type {
  MockSession,
  SessionDriver,
  SessionState,
} from "#/lib/mock-sessions.ts";
import { mockSessionList, sessionById } from "#/lib/mock-sessions.ts";
import type {
  Activity,
  AgentParticipant,
  AgentState,
  ApprovalState,
  ReviewVerdict,
  SessionItem,
  ThreadLink,
} from "#/lib/mock-thread.ts";
import { YOU_ID } from "#/lib/mock-thread.ts";
import {
  agentIdForSession,
  sessionIdForAgent,
  threadAgentForSession,
  threadFixture,
  threadFixtures,
} from "#/lib/mock-thread-details/index.ts";
import type { ReviewComment } from "#/lib/mock-workspace.ts";
import { workspaceBySession } from "#/lib/mock-workspace.ts";
import { linkNoun } from "#/lib/thread-links.ts";
import type { Viewer } from "#/lib/viewer.ts";

// MOCK: one module-level store for every agent session, shared by the thread
// page, the session sheet, /sessions and the Session Workspace, so taking
// over (or stopping, or reviewing) in one place shows up everywhere. It also
// holds every mock thread's timeline and links (keyed by thread id), since
// session actions post events there.
// Swap the actions for Convex mutations and the snapshot for queries later.

/** Live, mutable part of a session. The static rest stays in `MockSession`. */
export interface SessionRuntime {
  /** Review comments on the session's diff (seeded + the viewer's). */
  comments: ReviewComment[];
  driver: SessionDriver;
  lastActive: string;
  lastActivity: string;
  /**
   * Comment ids submitted while the viewer was driving; the agent gets them
   * when the viewer hands back.
   */
  queuedReview: string[];
  state: SessionState;
  transcript: SessionItem[];
  /** Changed-file paths the viewer marked as viewed. */
  viewed: string[];
}

interface AgentPatch {
  activity?: string;
  lastActive?: string;
  /** Only used for agents without a session (the orchestrator). */
  status?: AgentState;
}

export interface SessionStoreState {
  /** Timeline per thread id. */
  activities: Record<string, Activity[]>;
  /** Thread-panel overrides, keyed `${threadId}/${agentId}`. */
  agents: Record<string, AgentPatch>;
  /** Alerts, PRs, tickets and releases attached to each thread, by id. */
  links: Record<string, ThreadLink[]>;
  sessions: Record<string, SessionRuntime>;
}

/** Stable fallbacks so selectors never return a fresh array. */
export const EMPTY_ACTIVITIES: Activity[] = [];
export const EMPTY_LINKS: ThreadLink[] = [];

/** Key of an agent's thread-panel patch. */
export const agentPatchKey = (threadId: string, agentId: string) =>
  `${threadId}/${agentId}`;

const REPLY_DELAY_MS = 1000;
const REVIEW_REPLY_DELAY_MS = 1200;
const MENTION = /@(?<handle>[\w-]+)/gu;

const initialState: SessionStoreState = {
  activities: Object.fromEntries(
    Object.entries(threadFixtures).map(([threadId, fixture]) => [
      threadId,
      fixture.activities,
    ])
  ),
  agents: {},
  links: Object.fromEntries(
    Object.entries(threadFixtures).map(([threadId, fixture]) => [
      threadId,
      fixture.links,
    ])
  ),
  sessions: Object.fromEntries(
    mockSessionList.map((session): [string, SessionRuntime] => [
      session.id,
      {
        driver: session.driver,
        state: session.state,
        lastActive: session.lastActive,
        lastActivity: session.lastActivity,
        transcript: session.transcript,
        comments: workspaceBySession[session.id]?.seedComments ?? [],
        queuedReview: [],
        viewed: [],
      },
    ])
  ),
};

let current = initialState;
const listeners = new Set<() => void>();

const setState = (update: (state: SessionStoreState) => SessionStoreState) => {
  current = update(current);
  for (const listener of listeners) {
    listener();
  }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getSessionStore = () => current;

/**
 * Subscribes to a slice of the store. `select` must return something already
 * in the state (or a primitive) so the snapshot stays referentially stable.
 */
export const useSessionStore = <T>(
  select: (state: SessionStoreState) => T
): T =>
  useSyncExternalStore(
    subscribe,
    () => select(current),
    // The server never mutates the store, so it always renders the seed.
    () => select(initialState)
  );

// ---------------------------------------------------------------------------
// Ids, clocks, mappings
// ---------------------------------------------------------------------------

let sequence = 0;
export const nextId = (prefix: string) => {
  sequence += 1;
  return `${prefix}-${Date.now()}-${sequence}`;
};

export const clockNow = () =>
  new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

const later = (run: () => void, ms = REPLY_DELAY_MS) => {
  window.setTimeout(run, ms);
};

const sessionStateFor: Record<AgentState, SessionState> = {
  working: "running",
  "needs-you": "waiting",
  paused: "paused",
  done: "finished",
  error: "failed",
};

export const agentStateFor: Record<SessionState, AgentState> = {
  running: "working",
  waiting: "needs-you",
  paused: "paused",
  sleeping: "paused",
  finished: "done",
  failed: "error",
};

/** Participant id used for a session's agent in transcripts and the thread. */
export const authorIdForSession = (sessionId: string): string =>
  agentIdForSession(sessionId) ??
  sessionById(sessionId)?.agent.toLowerCase() ??
  sessionId;

export const isViewerDriving = (driver: SessionDriver) =>
  driver.kind === "human" && driver.userId === YOU_ID;

// ---------------------------------------------------------------------------
// Low-level writers
// ---------------------------------------------------------------------------

const patchSession = (
  sessionId: string,
  patch: (runtime: SessionRuntime) => Partial<SessionRuntime>
) =>
  setState((state) => {
    const runtime = state.sessions[sessionId];
    if (!runtime) {
      return state;
    }
    return {
      ...state,
      sessions: {
        ...state.sessions,
        [sessionId]: { ...runtime, ...patch(runtime) },
      },
    };
  });

const patchAgent = (threadId: string, agentId: string, patch: AgentPatch) =>
  setState((state) => {
    const key = agentPatchKey(threadId, agentId);
    return {
      ...state,
      agents: { ...state.agents, [key]: { ...state.agents[key], ...patch } },
    };
  });

/** Patches the thread-panel entry of a session's agent, if it has one. */
const patchSessionAgent = (sessionId: string, patch: AgentPatch) => {
  const owner = threadAgentForSession(sessionId);
  if (owner) {
    patchAgent(owner.threadId, owner.agentId, patch);
  }
};

const mapActivities = (
  threadId: string,
  map: (items: Activity[]) => Activity[]
) =>
  setState((state) => ({
    ...state,
    activities: {
      ...state.activities,
      [threadId]: map(state.activities[threadId] ?? EMPTY_ACTIVITIES),
    },
  }));

const appendActivities = (threadId: string, ...items: Activity[]) =>
  mapActivities(threadId, (existing) => [...existing, ...items]);

const mapLinks = (
  threadId: string,
  map: (items: ThreadLink[]) => ThreadLink[]
) =>
  setState((state) => ({
    ...state,
    links: {
      ...state.links,
      [threadId]: map(state.links[threadId] ?? EMPTY_LINKS),
    },
  }));

/** Appends an item to a session's transcript. */
export const appendSessionItem = (sessionId: string, item: SessionItem) =>
  patchSession(sessionId, (runtime) => ({
    transcript: [...runtime.transcript, item],
  }));

/** Posts a thread event, if the session belongs to a mock thread. */
const postThreadEvent = (
  sessionId: string,
  kind: Extract<Activity, { type: "event" }>["kind"],
  text: string
) => {
  const owner = threadAgentForSession(sessionId);
  if (!owner) {
    return;
  }
  appendActivities(owner.threadId, {
    type: "event",
    id: nextId(kind),
    at: clockNow(),
    kind,
    actorId: YOU_ID,
    text,
  });
};

/**
 * Sets an agent's thread-panel status. Workers write through to their
 * session's state, so the sheet, /sessions and the workspace follow.
 */
export const setAgentStatus = (
  threadId: string,
  agentId: string,
  status: AgentState,
  activity?: string
) => {
  const sessionId = sessionIdForAgent(threadId, agentId);
  if (sessionId) {
    patchSession(sessionId, () => ({
      state: sessionStateFor[status],
      lastActive: "now",
    }));
  }
  patchAgent(threadId, agentId, { status, activity, lastActive: "now" });
};

// ---------------------------------------------------------------------------
// Session actions
// ---------------------------------------------------------------------------

const agentName = (sessionId: string) =>
  sessionById(sessionId)?.agent ?? "the agent";

/** Delivers queued review comments to the agent, then marks them addressed. */
const deliverReview = (sessionId: string, commentIds: string[]) => {
  if (commentIds.length === 0) {
    return;
  }
  later(() => {
    const count = commentIds.length;
    const pr = workspaceBySession[sessionId]?.pr;
    appendSessionItem(sessionId, {
      type: "message",
      id: nextId("review-reply"),
      authorId: authorIdForSession(sessionId),
      text: `Addressed ${count === 1 ? "the comment" : `all ${count} comments`}${pr ? ` and pushed to #${pr.number}` : ""}. Re-ran the tests: all passing.`,
    });
    patchSession(sessionId, (latest) => ({
      lastActive: "now",
      lastActivity: `Addressed ${count} review ${count === 1 ? "comment" : "comments"}`,
      comments: latest.comments.map((comment) =>
        commentIds.includes(comment.id)
          ? { ...comment, state: "addressed" }
          : comment
      ),
    }));
  }, REVIEW_REPLY_DELAY_MS);
};

export const takeOver = (sessionId: string, viewer: Viewer) => {
  const name = agentName(sessionId);
  patchSession(sessionId, () => ({
    state: "paused",
    driver: {
      kind: "human",
      userId: YOU_ID,
      name: viewer.name,
      color: "indigo",
    },
    lastActive: "now",
    lastActivity: `${viewer.firstName} took over the session`,
  }));
  patchSessionAgent(sessionId, {
    activity: `Paused while ${viewer.firstName} drives`,
    lastActive: "now",
  });
  postThreadEvent(sessionId, "takeover", `took over @${name}'s session`);
};

export const handBack = (sessionId: string, viewer: Viewer) => {
  const name = agentName(sessionId);
  const queued = current.sessions[sessionId]?.queuedReview ?? [];
  patchSession(sessionId, () => ({
    state: "running",
    driver: { kind: "agent" },
    lastActive: "now",
    lastActivity: `Resumed after ${viewer.firstName} handed back`,
    queuedReview: [],
  }));
  patchSessionAgent(sessionId, {
    activity: `Picking up where ${viewer.firstName} left off`,
    lastActive: "now",
  });
  postThreadEvent(sessionId, "handback", `handed the session back to @${name}`);
  deliverReview(sessionId, queued);
};

export const stopSession = (sessionId: string, viewer: Viewer) => {
  const name = agentName(sessionId);
  patchSession(sessionId, () => ({
    state: "finished",
    driver: { kind: "agent" },
    lastActive: "now",
    lastActivity: `Stopped by ${viewer.firstName}`,
    queuedReview: [],
  }));
  patchSessionAgent(sessionId, {
    activity: `Stopped by ${viewer.firstName}`,
    lastActive: "now",
  });
  postThreadEvent(sessionId, "status", `stopped @${name}’s session`);
};

/** The viewer types into a session they're driving. */
export const sendToSession = (
  sessionId: string,
  text: string,
  viewer: Viewer
) => {
  appendSessionItem(sessionId, {
    type: "message",
    id: nextId("drive"),
    authorId: YOU_ID,
    text,
  });
  patchSession(sessionId, () => ({
    lastActive: "now",
    lastActivity: `${viewer.firstName}: ${text}`,
  }));
};

// ---------------------------------------------------------------------------
// Review actions (Changes tab)
// ---------------------------------------------------------------------------

export const addComment = (
  sessionId: string,
  comment: Omit<ReviewComment, "createdAt" | "id" | "state"> &
    Partial<Pick<ReviewComment, "state">>
): string => {
  const id = nextId("rc");
  patchSession(sessionId, (runtime) => ({
    comments: [
      ...runtime.comments,
      { state: "draft", ...comment, id, createdAt: clockNow() },
    ],
  }));
  return id;
};

export const updateComment = (
  sessionId: string,
  commentId: string,
  patch: Partial<Pick<ReviewComment, "body" | "state" | "replies">>
) =>
  patchSession(sessionId, (runtime) => ({
    comments: runtime.comments.map((comment) =>
      comment.id === commentId ? { ...comment, ...patch } : comment
    ),
  }));

export const deleteComment = (sessionId: string, commentId: string) =>
  patchSession(sessionId, (runtime) => ({
    comments: runtime.comments.filter((comment) => comment.id !== commentId),
  }));

export const setFileViewed = (
  sessionId: string,
  path: string,
  viewed: boolean
) =>
  patchSession(sessionId, (runtime) => ({
    viewed: viewed
      ? [...new Set([...runtime.viewed, path])]
      : runtime.viewed.filter((item) => item !== path),
  }));

/** The viewer's unsent (draft) comments on a session. */
export const pendingComments = (runtime: SessionRuntime | undefined) =>
  runtime?.comments.filter(
    (comment) => comment.state === "draft" && comment.authorId === YOU_ID
  ) ?? [];

const verdictText: Record<ReviewVerdict, string> = {
  comment: "reviewed",
  "request-changes": "requested changes on",
  approve: "approved",
};

export interface SubmitReviewResult {
  /** Comments sent with the review. */
  count: number;
  /** True when the viewer is driving: the agent gets them on hand-back. */
  queued: boolean;
}

/**
 * Submits the viewer's draft comments as one review: appends a `review` item
 * to the transcript, posts a thread event and (unless the viewer is driving,
 * in which case they wait for hand-back) has the agent address them ~1.2s later.
 */
export const submitReview = (
  sessionId: string,
  verdict: ReviewVerdict,
  text?: string
): SubmitReviewResult => {
  const runtime = current.sessions[sessionId];
  const drafts = pendingComments(runtime);
  const ids = drafts.map((comment) => comment.id);
  const queued = runtime ? isViewerDriving(runtime.driver) : false;
  patchSession(sessionId, (latest) => ({
    comments: latest.comments.map((comment) =>
      ids.includes(comment.id) ? { ...comment, state: "sent" } : comment
    ),
    queuedReview: queued
      ? [...latest.queuedReview, ...ids]
      : latest.queuedReview,
  }));
  appendSessionItem(sessionId, {
    type: "review",
    id: nextId("review"),
    authorId: YOU_ID,
    verdict,
    text,
    comments: drafts.map(({ body, line, path }) => ({ body, line, path })),
  });
  const pr = workspaceBySession[sessionId]?.pr;
  const target = pr
    ? ` PR #${pr.number}`
    : ` ${agentName(sessionId)}'s changes`;
  const counted =
    drafts.length > 0
      ? ` · ${drafts.length} ${drafts.length === 1 ? "comment" : "comments"}`
      : "";
  postThreadEvent(
    sessionId,
    "review",
    `${verdictText[verdict]}${target}${counted}`
  );
  if (!queued) {
    deliverReview(sessionId, ids);
  }
  return { count: drafts.length, queued };
};

// ---------------------------------------------------------------------------
// Thread actions (the mock thread page)
// ---------------------------------------------------------------------------

/** Agents mentioned in `text`, in order, without duplicates. */
export const mentionedAgents = (
  text: string,
  agents: AgentParticipant[]
): AgentParticipant[] => {
  const found: AgentParticipant[] = [];
  for (const match of text.matchAll(MENTION)) {
    const handle = match.groups?.handle?.toLowerCase();
    const agent = agents.find((item) => item.handle === handle);
    if (agent && !found.includes(agent)) {
      found.push(agent);
    }
  }
  return found;
};

/** The viewer posts in the thread; mentioned agents answer a second later. */
export const postThreadMessage = (
  threadId: string,
  body: string,
  agents: AgentParticipant[],
  viewer: Viewer
) => {
  const at = clockNow();
  const replies = threadFixture(threadId)?.replies ?? {};
  appendActivities(threadId, {
    type: "message",
    id: nextId("msg"),
    at,
    authorId: YOU_ID,
    body,
  });
  for (const agent of mentionedAgents(body, agents)) {
    setAgentStatus(
      threadId,
      agent.id,
      agent.status === "done" ? "working" : agent.status,
      `Answering ${viewer.firstName}’s question`
    );
    appendActivities(threadId, {
      type: "event",
      id: nextId("route"),
      at,
      kind: "routed",
      actorId: agent.id,
      text: "was asked a question",
    });
    later(() => {
      setAgentStatus(threadId, agent.id, agent.status, "Replied in the thread");
      appendActivities(threadId, {
        type: "message",
        id: nextId("reply"),
        at: clockNow(),
        authorId: agent.id,
        body: replies[agent.id] ?? "Got it.",
      });
    });
  }
};

/** Used when an approval has no scripted outcome. */
const GENERIC_OUTCOME = {
  approvedWorking: "Carrying on with the approved plan",
  approvedReply: "Thanks, approved. Carrying on from here.",
  deniedReply: "Understood. Holding off until you say otherwise.",
};

export const resolveApproval = (
  threadId: string,
  id: string,
  resolution: Exclude<ApprovalState, "pending">
) => {
  const approval = current.activities[threadId]?.find(
    (item) => item.id === id && item.type === "approval"
  );
  if (approval?.type !== "approval") {
    return;
  }
  const outcome = approval.outcome ?? GENERIC_OUTCOME;
  const opensPrNumber = approval.outcome?.opensPrNumber;
  const approved = resolution === "approved";
  mapActivities(threadId, (items) =>
    items.map((item) =>
      item.id === id && item.type === "approval"
        ? { ...item, state: resolution, resolvedBy: YOU_ID }
        : item
    )
  );
  setAgentStatus(
    threadId,
    approval.authorId,
    "working",
    approved ? outcome.approvedWorking : "Standing by"
  );
  later(() => {
    if (approved && opensPrNumber !== undefined) {
      mapActivities(threadId, (items) =>
        items.map((item) =>
          item.type === "pr" && item.number === opensPrNumber
            ? { ...item, state: "open" }
            : item
        )
      );
    }
    appendActivities(threadId, {
      type: "message",
      id: nextId("ack"),
      at: clockNow(),
      authorId: approval.authorId,
      body: approved ? outcome.approvedReply : outcome.deniedReply,
    });
  });
};

/**
 * The viewer asks the lead to recall a specialist: the specialist pauses, its
 * unfinished workers pause with it, and the work goes back to the lead.
 */
export const recallOrchestrator = (
  threadId: string,
  orchestrator: AgentParticipant,
  workers: AgentParticipant[],
  leadId: string,
  viewer: Viewer
) => {
  setAgentStatus(threadId, orchestrator.id, "paused", "Recalled by Handoff");
  for (const worker of workers) {
    if (worker.status === "working" || worker.status === "needs-you") {
      setAgentStatus(
        threadId,
        worker.id,
        "paused",
        `Recalled with ${orchestrator.name}`
      );
    }
  }
  appendActivities(threadId, {
    type: "event",
    id: nextId("recalled"),
    at: clockNow(),
    kind: "recalled",
    actorId: leadId,
    text: `recalled ${orchestrator.name} at ${viewer.firstName}’s request and took the work back`,
  });
};

// ---------------------------------------------------------------------------
// Thread links
// ---------------------------------------------------------------------------

/** Attaches a link the viewer pasted, and notes it in the timeline. */
export const linkToThread = (
  threadId: string,
  link: Omit<ThreadLink, "at" | "how" | "id" | "linkedById">
): ThreadLink => {
  const added: ThreadLink = {
    ...link,
    id: nextId("link"),
    at: clockNow(),
    how: "linked manually",
    linkedById: YOU_ID,
  };
  mapLinks(threadId, (links) => [...links, added]);
  appendActivities(threadId, {
    type: "event",
    id: nextId("linked"),
    at: added.at,
    actorId: YOU_ID,
    kind: "linked",
    text: `linked ${linkNoun[added.kind]} \`${added.ref}\``,
  });
  return added;
};

/** Detaches a link; returns what `restoreThreadLink` needs to undo it. */
export const unlinkFromThread = (
  threadId: string,
  id: string
): { index: number; link: ThreadLink } | undefined => {
  const links = current.links[threadId] ?? EMPTY_LINKS;
  const index = links.findIndex((item) => item.id === id);
  const link = links[index];
  if (!link || link.source) {
    return;
  }
  mapLinks(threadId, (items) => items.filter((item) => item.id !== id));
  return { index, link };
};

/** Puts an unlinked item back where it was. */
export const restoreThreadLink = (
  threadId: string,
  link: ThreadLink,
  index: number
) =>
  mapLinks(threadId, (items) => {
    if (items.some((item) => item.id === link.id)) {
      return items;
    }
    const links = [...items];
    links.splice(Math.min(index, links.length), 0, link);
    return links;
  });

// ---------------------------------------------------------------------------
// Read hooks
// ---------------------------------------------------------------------------

/** A mock session row with its live runtime merged in. */
export type LiveSession = MockSession;

const mergeRuntime = (
  session: MockSession,
  runtime: SessionRuntime | undefined
): LiveSession =>
  runtime
    ? {
        ...session,
        driver: runtime.driver,
        state: runtime.state,
        lastActive: runtime.lastActive,
        lastActivity: runtime.lastActivity,
        transcript: runtime.transcript,
      }
    : session;

const selectSessions = (state: SessionStoreState) => state.sessions;

/** Every session with live state, in list order. */
export const useLiveSessions = (): LiveSession[] => {
  const runtimes = useSessionStore(selectSessions);
  return useMemo(
    () =>
      mockSessionList.map((session) =>
        mergeRuntime(session, runtimes[session.id])
      ),
    [runtimes]
  );
};

/** One session with live state (undefined for an unknown id). */
export const useLiveSession = (sessionId: string): LiveSession | undefined => {
  const runtime = useSessionStore((state) => state.sessions[sessionId]);
  return useMemo(() => {
    const session = sessionById(sessionId);
    return session && mergeRuntime(session, runtime);
  }, [runtime, sessionId]);
};

/** A session's runtime (comments, viewed files, queued review…). */
export const useSessionRuntime = (
  sessionId: string
): SessionRuntime | undefined =>
  useSessionStore((state) => state.sessions[sessionId]);

/** The PR a session opened, with its live state from the thread timeline. */
export const useSessionPullRequest = (sessionId: string) => {
  const owner = threadAgentForSession(sessionId);
  const threadId = owner?.threadId;
  const agentId = owner?.agentId;
  const activities = useSessionStore((state) =>
    threadId === undefined
      ? EMPTY_ACTIVITIES
      : (state.activities[threadId] ?? EMPTY_ACTIVITIES)
  );
  const base = workspaceBySession[sessionId]?.pr;
  return useMemo(() => {
    if (!base) {
      return;
    }
    const live = activities.find(
      (item) =>
        item.type === "pr" &&
        item.authorId === agentId &&
        item.number === base.number
    );
    return live?.type === "pr" ? { ...base, state: live.state } : base;
  }, [activities, agentId, base]);
};
