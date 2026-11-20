import { useCallback, useMemo } from "react";
import { LEAD_ID } from "#/lib/mock-orchestrators.ts";
import type {
  AgentParticipant,
  ApprovalState,
  Participant,
  PullRequestActivity,
  SessionItem,
  ThreadLink,
} from "#/lib/mock-thread.ts";
import { threadFixture } from "#/lib/mock-thread-details/index.ts";
import type { ThreadFixture } from "#/lib/mock-thread-details/shared.ts";
import type { SessionStoreState } from "#/lib/session-store.ts";
import {
  agentPatchKey,
  agentStateFor,
  EMPTY_ACTIVITIES,
  EMPTY_LINKS,
  handBack as handBackSession,
  isViewerDriving,
  linkToThread,
  postThreadMessage,
  recallOrchestrator,
  resolveApproval as resolveThreadApproval,
  restoreThreadLink,
  sendToSession,
  stopSession as stopAgentSession,
  takeOver as takeOverSession,
  unlinkFromThread,
  useSessionStore,
} from "#/lib/session-store.ts";
import { useViewer, withViewer } from "#/lib/viewer.ts";

// MOCK: the thread reads and writes the shared session store
// (lib/session-store.ts), so taking over here shows on /sessions and in the
// workspace, and vice versa. Swap the store for Convex later; the components
// only depend on this hook's return shape.

export const isAgent = (
  participant: Participant | undefined
): participant is AgentParticipant =>
  participant !== undefined && participant.kind !== "human";

const selectAll = (state: SessionStoreState) => state;

/** A thread agent with its live status (from its session) and panel patch. */
const liveAgent = (
  threadId: string,
  agent: AgentParticipant,
  store: SessionStoreState
): AgentParticipant => {
  const patch = store.agents[agentPatchKey(threadId, agent.id)];
  const runtime = agent.sessionId ? store.sessions[agent.sessionId] : undefined;
  if (!(patch || runtime)) {
    return agent;
  }
  return {
    ...agent,
    status: runtime
      ? agentStateFor[runtime.state]
      : (patch?.status ?? agent.status),
    activity: patch?.activity ?? agent.activity,
    activityElapsed: patch ? undefined : agent.activityElapsed,
    lastActive: patch?.lastActive ?? agent.lastActive,
  };
};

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

const resolveLinks = (
  links: ThreadLink[],
  activities: SessionStoreState["activities"][string],
  byId: Map<string, Participant>
): ResolvedLink[] =>
  links.map((link) => {
    const linker = link.linkedById ? byId.get(link.linkedById) : undefined;
    const pr =
      link.prNumber === undefined
        ? undefined
        : activities.find(
            (item): item is PullRequestActivity =>
              item.type === "pr" && item.number === link.prNumber
          );
    return {
      link,
      linker,
      pr,
      sessionId: pr && isAgent(linker) ? linker.sessionId : undefined,
    };
  });

const fixtureFor = (threadId: string): ThreadFixture => {
  const fixture = threadFixture(threadId);
  if (!fixture) {
    throw new Error(`No mock thread fixture for "${threadId}"`);
  }
  return fixture;
};

/**
 * Live state of one thread. `threadId` must be a registered (canonical) id:
 * the route resolves aliases and renders "not found" for unknown ids.
 */
export const useThreadState = (threadId: string) => {
  const fixture = fixtureFor(threadId);
  const viewer = useViewer();
  const store = useSessionStore(selectAll);
  const activities = store.activities[threadId] ?? EMPTY_ACTIVITIES;
  const threadLinks = store.links[threadId] ?? EMPTY_LINKS;

  const participants = useMemo(
    () =>
      fixture.detail.participants.map((item) =>
        withViewer(
          isAgent(item) ? liveAgent(threadId, item, store) : item,
          viewer
        )
      ),
    [fixture, store, threadId, viewer]
  );
  const agents = useMemo(() => participants.filter(isAgent), [participants]);
  const byId = useMemo(
    () => new Map(participants.map((item) => [item.id, item])),
    [participants]
  );

  const links = useMemo(
    () => resolveLinks(threadLinks, activities, byId),
    [threadLinks, activities, byId]
  );

  /** Transcripts keyed by agent id (the orchestrator has no session). */
  const sessions = useMemo(() => {
    const result: Record<string, SessionItem[]> = {};
    for (const agent of agents) {
      const runtime = agent.sessionId
        ? store.sessions[agent.sessionId]
        : undefined;
      result[agent.id] =
        runtime?.transcript ?? fixture.transcripts[agent.id] ?? [];
    }
    return result;
  }, [agents, fixture, store.sessions]);

  /** Agent whose session the viewer is driving, if any. */
  const drivingId =
    agents.find((agent) => {
      const runtime = agent.sessionId
        ? store.sessions[agent.sessionId]
        : undefined;
      return runtime ? isViewerDriving(runtime.driver) : false;
    })?.id ?? null;

  const withSession = useCallback(
    (agentId: string, run: (sessionId: string) => void) => {
      const agent = byId.get(agentId);
      if (isAgent(agent) && agent.sessionId) {
        run(agent.sessionId);
      }
    },
    [byId]
  );

  const sendMessage = useCallback(
    (body: string) => postThreadMessage(threadId, body, agents, viewer),
    [agents, threadId, viewer]
  );
  const resolveApproval = useCallback(
    (id: string, state: Exclude<ApprovalState, "pending">) =>
      resolveThreadApproval(threadId, id, state),
    [threadId]
  );
  const takeOver = useCallback(
    (agentId: string) =>
      withSession(agentId, (id) => takeOverSession(id, viewer)),
    [viewer, withSession]
  );
  const handBack = useCallback(
    (agentId: string) =>
      withSession(agentId, (id) => handBackSession(id, viewer)),
    [viewer, withSession]
  );
  const stopSession = useCallback(
    (agentId: string) =>
      withSession(agentId, (id) => stopAgentSession(id, viewer)),
    [viewer, withSession]
  );
  /** Recall a specialist from its hand-off (the lead takes the work back). */
  const recall = useCallback(
    (orchestratorId: string) => {
      const orchestrator = byId.get(orchestratorId);
      if (
        !isAgent(orchestrator) ||
        orchestrator.kind !== "orchestrator" ||
        orchestrator.id === LEAD_ID ||
        orchestrator.status === "paused"
      ) {
        return;
      }
      const workers = agents.filter(
        (agent) =>
          agent.kind === "worker" && agent.orchestratorId === orchestratorId
      );
      recallOrchestrator(threadId, orchestrator, workers, LEAD_ID, viewer);
    },
    [agents, byId, threadId, viewer]
  );
  const driveSession = useCallback(
    (agentId: string, text: string) =>
      withSession(agentId, (id) => sendToSession(id, text, viewer)),
    [viewer, withSession]
  );

  const addLink = useCallback(
    (link: Parameters<typeof linkToThread>[1]) => linkToThread(threadId, link),
    [threadId]
  );
  const unlink = useCallback(
    (id: string) => unlinkFromThread(threadId, id),
    [threadId]
  );
  const restoreLink = useCallback(
    (link: ThreadLink, index: number) =>
      restoreThreadLink(threadId, link, index),
    [threadId]
  );

  return {
    activities,
    agents,
    byId,
    drivingId,
    driveSession,
    handBack,
    linkToThread: addLink,
    links,
    participants,
    recall,
    restoreThreadLink: restoreLink,
    resolveApproval,
    sendMessage,
    sessions,
    stopSession,
    takeOver,
    thread: fixture.detail,
    unlinkFromThread: unlink,
  };
};

export type ThreadState = ReturnType<typeof useThreadState>;
