import { runErrorSummary } from "@handoff/backend/convex/harnessModels";
import { Alert02Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useConvex } from "convex/react";
import type { ComponentProps, ReactNode } from "react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AskFormDock } from "#/components/ask/ask-form-dock.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import type { ThreadViewName } from "#/components/flow/thread-view-switch.tsx";
import {
  ThreadFlowPane,
  ThreadViewSwitch,
  threadViewOf,
} from "#/components/flow/thread-view-switch.tsx";
import type {
  SessionRunOption,
  SessionSheetData,
} from "#/components/sessions/session-types.ts";
import { AgentChecklists } from "#/components/thread/agent-checklist.tsx";
import type { WorkerRun } from "#/components/thread/agents-panel.tsx";
import {
  AgentsPanel,
  AgentsRail,
  PANEL_SHORTCUT,
} from "#/components/thread/agents-panel.tsx";
import { FindingsClosed } from "#/components/thread/findings-closed.tsx";
import { JumpToLatest } from "#/components/thread/jump-to-latest.tsx";
import { TypingRows } from "#/components/thread/live-activity.tsx";
import {
  OlderEntries,
  useReadyEntries,
} from "#/components/thread/older-entries.tsx";
import { PanelResizeHandle } from "#/components/thread/panel-resize-handle.tsx";
import { PendingApprovalBar } from "#/components/thread/pending-approval-bar.tsx";
import type { ThreadComposerHandle } from "#/components/thread/thread-composer.tsx";
import { ThreadComposer } from "#/components/thread/thread-composer.tsx";
import { ThreadHeader } from "#/components/thread/thread-header.tsx";
import {
  agentDisplay,
  MentionHandlesProvider,
} from "#/components/thread/thread-parts.tsx";
import { hasOpenTodos, ThreadPlan } from "#/components/thread/thread-plan.tsx";
import { ThreadRefsProvider } from "#/components/thread/thread-refs.tsx";
import type { OpenSession } from "#/components/thread/thread-timeline.tsx";
import { ThreadTimeline } from "#/components/thread/thread-timeline.tsx";
import {
  useTypers,
  useTypingReporter,
} from "#/components/thread/typing-presence.ts";
import { useAskedAgents } from "#/components/thread/use-asked-agents.ts";
import { useLiveAgents } from "#/components/thread/use-live-agents.ts";
import { useOffscreenCards } from "#/components/thread/use-offscreen-cards.ts";
import {
  useOpeningEntry,
  useSettled,
} from "#/components/thread/use-opening-rows.ts";
import { usePanelWidth } from "#/components/thread/use-panel-width.ts";
import {
  useReadingPlace,
  useRememberPlace,
} from "#/components/thread/use-reading-place.ts";
import { useRememberPanels } from "#/components/thread/use-remember-panels.ts";
import { useSteadyParticipants } from "#/components/thread/use-steady-participants.ts";
import type {
  SessionDriverInfo,
  ThreadState,
} from "#/components/thread/use-thread-state.ts";
import {
  useSessionTranscript,
  useThreadState,
} from "#/components/thread/use-thread-state.ts";
import { useTurnSummaries } from "#/components/thread/use-turn-summaries.tsx";
import { useViewingPresence } from "#/components/thread/viewing-presence.ts";
import { Button } from "#/components/ui/button.tsx";
import { Sheet, SheetContent } from "#/components/ui/sheet.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { isTypingTarget } from "#/hooks/use-go-shortcuts.ts";
import {
  prefersReducedMotion,
  useStickToBottom,
} from "#/hooks/use-stick-to-bottom.ts";
import { pinnedChecklists, planChecklistSessions } from "#/lib/agent-todos.ts";
import { reloadUnlessSending } from "#/lib/pending-sends.ts";
import {
  remoteTargetOf,
  sessionControl,
  sessionDisplay,
} from "#/lib/sessions.ts";
import {
  findingsEntryId,
  isClosedStatus,
  isFolderless,
} from "#/lib/thread-kind.ts";
import type {
  Activity,
  AgentParticipant,
  HumanParticipant,
  SessionItem,
} from "#/lib/thread-types.ts";
import type { SessionView } from "#/lib/threads.ts";
import { harnessName, modelLabel } from "#/lib/threads.ts";
import { entryNode } from "#/lib/timeline-dom.ts";
import { sentMessage } from "#/lib/timeline-rows.ts";

// The transcript sheet opens from a click; its code follows the thread's.
const SessionSheet = lazy(() =>
  import("#/components/sessions/session-sheet.tsx").then((module) => ({
    default: module.SessionSheet,
  }))
);

const WIDE_QUERY = "(min-width: 1100px)";
const FLASH_MS = 1400;
const FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine)";

/** Whether nothing the person is using (a dialog, a field) would lose focus. */
const canTakeFocus = () =>
  !(isTypingTarget(document.activeElement) || window.location.hash);

const authorOf = (item: Activity) => ("authorId" in item ? item.authorId : "");

const ENDED_STATES = new Set(["finished", "failed"]);
const NO_RUNS: SessionView[] = [];

const CLAUDE_PREFIX = /^Claude\s+/u;

/** "Claude Sonnet 5.5" -> "Sonnet 5.5": the harness already says who made it. */
const shortModel = (run: SessionView) =>
  modelLabel(run.modelId, run.harnessId, []).replace(CLAUDE_PREFIX, "");

const runOption = (
  run: SessionView,
  index: number,
  selected: boolean
): SessionRunOption => ({
  id: run._id,
  label: `Run ${index + 1}`,
  detail: `${harnessName(run.harnessId)} · ${shortModel(run)}`,
  selected,
  state: sessionDisplay(run),
});

/** A worker's runs for the agents panel ("Run 1 · Cursor · Failed"). */
const toWorkerRuns = (runs: readonly SessionView[]): WorkerRun[] =>
  runs.map((run, index) => {
    const latest = index === runs.length - 1;
    return {
      id: run._id,
      label: `Run ${index + 1}`,
      harness: harnessName(run.harnessId),
      model: shortModel(run),
      state: sessionDisplay(run),
      // Only the agent's latest session can be restarted or continued.
      control:
        latest || !ENDED_STATES.has(run.state)
          ? sessionControl(run.state)
          : undefined,
      remote: { ...remoteTargetOf(run), superseded: !latest },
    };
  });

/**
 * Adapts a thread agent and one of its runs for the shared session sheet.
 * The agent's current run shows the agent's live state and can be driven;
 * an earlier run shows what that run used and how it ended.
 */
const toSessionData = (
  agent: AgentParticipant,
  items: SessionItem[],
  run: { runs: readonly SessionView[]; session: SessionView | undefined },
  driver: SessionDriverInfo,
  repo: string | undefined
): SessionSheetData => {
  const { session } = run;
  const current = !session || session._id === agent.sessionId;
  const ended = session
    ? ENDED_STATES.has(session.state)
    : agent.status === "done";
  const error = session?.error
    ? runErrorSummary({ ...session, error: session.error })
    : undefined;
  return {
    id: agent.id,
    sessionId: session?._id ?? agent.sessionId,
    agent: agent.name,
    handle: agent.handle,
    harness: session ? harnessName(session.harnessId) : agent.harness,
    role: agent.role,
    model: session
      ? modelLabel(session.modelId, session.harnessId, [])
      : agent.model,
    cost: session?.costUsd ?? agent.cost,
    repo,
    branch: session?.branch,
    pr:
      session?.prUrl && session.prNumber !== undefined
        ? { number: session.prNumber, url: session.prUrl }
        : undefined,
    error,
    errorDetail:
      session?.error && session.error !== error ? session.error : undefined,
    task: session?.task,
    transcript: items,
    live: current
      ? session?.state === "running" || agent.status === "working"
      : session?.state === "running",
    ended,
    control: current && session ? sessionControl(session.state) : undefined,
    remote: session
      ? { ...remoteTargetOf(session), superseded: !current }
      : undefined,
    suspended:
      session?.state === "suspended"
        ? {
            at: session.suspendedAt,
            reason: session.suspendReason,
            snapshotExpiresAt: session.snapshotExpiresAt,
          }
        : undefined,
    transcriptExpiresAt: session?.transcriptExpiresAt,
    // Messaging needs only the session's id (the agent's, while the thread's
    // session list is still loading).
    canMessage:
      current &&
      agent.kind === "worker" &&
      Boolean(session?._id ?? agent.sessionId),
    // A worker's run reads like it does in the runs list and /sessions
    // ("Stopped", "Idle"), not as the agent's coarser thread status.
    state: session ? sessionDisplay(session) : agentDisplay(agent),
    runs: run.runs.map((item, index) =>
      runOption(item, index, item._id === session?._id)
    ),
    driver,
  };
};

interface ThreadPageProps {
  /** Switches between the chat and the Flow map (`?view=flow`); unset: chat only. */
  onChangeView?: (view: ThreadViewName) => void;
  onCloseSession: () => void;
  onOpenSession: OpenSession;
  /** From `?run=`: which of the agent's runs the sheet shows (default: latest). */
  runId?: string;
  /** From `?session=`: the agent (key) whose session sheet is open, or a session id. */
  sessionId: string | undefined;
  /** From `?view=`: the chat, or the Flow map. */
  view?: ThreadViewName;
}

const TIMELINE_SKELETON = ["a", "b", "c"] as const;

/** Header + timeline placeholders while the thread loads (DESIGN.md 5.18). */
export const ThreadPageSkeleton = () => (
  <div aria-busy="true" className="flex h-full min-h-0 flex-col">
    <span className="sr-only">Loading task</span>
    <div className="max-nav:px-4 flex flex-col gap-2.5 border-b px-6 pt-5 pb-3.5">
      <Skeleton className="rounded-pill h-3 w-14" />
      <Skeleton className="rounded-pill h-6 w-[min(420px,80%)]" />
      <div className="flex gap-2">
        <Skeleton className="rounded-pill h-5 w-20" />
        <Skeleton className="rounded-pill h-5 w-28" />
        <Skeleton className="rounded-pill h-5 w-24" />
      </div>
    </div>
    <div className="max-nav:px-4 mx-auto flex w-full max-w-[820px] flex-col gap-5 px-6 pt-5">
      {TIMELINE_SKELETON.map((item) => (
        <div className="flex gap-2.5" key={item}>
          <Skeleton className="size-6 shrink-0 rounded-md" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="rounded-pill h-3.5 w-40" />
            <Skeleton className="rounded-pill h-3.5 w-full" />
            <Skeleton className="rounded-pill h-3.5 w-2/3" />
          </div>
        </div>
      ))}
    </div>
  </div>
);

interface LiveAgentsProps {
  agents: AgentParticipant[];
  threadId: ThreadState["threadId"];
}

// Each subscribes to the live row itself, so a streaming reply re-renders
// these and not the page (use-live-agents.ts).
const LiveTypingRows = ({
  agents,
  threadId,
  ...props
}: LiveAgentsProps &
  Pick<ComponentProps<typeof TypingRows>, "asked" | "typers">) => (
  <TypingRows agents={useLiveAgents(agents, threadId)} {...props} />
);

const LiveAgentsPanel = ({
  agents,
  threadId,
  ...props
}: ComponentProps<typeof AgentsPanel> & LiveAgentsProps) => (
  <AgentsPanel agents={useLiveAgents(agents, threadId)} {...props} />
);

const LiveAgentsRail = ({
  agents,
  threadId,
  ...props
}: ComponentProps<typeof AgentsRail> & LiveAgentsProps) => (
  <AgentsRail agents={useLiveAgents(agents, threadId)} {...props} />
);

/**
 * Research tasks (no folder or repository): the agents' last word is the
 * answer, and closing one needs no merge, just "Closed — findings above".
 */
const useFindings = ({ activities, byId, thread }: ReadyState) => {
  const folderless = isFolderless(thread);
  const closed = isClosedStatus(thread.status);
  const answered = closed || thread.status === "review";
  const findingsId = useMemo(
    () =>
      folderless && answered
        ? findingsEntryId(activities, (id) => {
            const author = byId.get(id);
            return author !== undefined && author.kind !== "human";
          })
        : undefined,
    [activities, answered, byId, folderless]
  );
  return {
    /** Closed research task: "Closed — findings above" over the composer. */
    closedResearch: folderless && closed,
    findingsId,
    /** The session sheet's "Repo" fact: none on a research task. */
    sheetRepo: folderless ? undefined : thread.repo,
  };
};

type ReadyState = ThreadState & {
  thread: NonNullable<ThreadState["thread"]>;
};

/** Whether `target` intersects the scroll viewport; undefined until first measured. */
const useInViewport = (
  root: HTMLElement | null,
  target: HTMLElement | null
): boolean | undefined => {
  const [visible, setVisible] = useState<boolean | undefined>();
  useEffect(() => {
    if (!target) {
      setVisible(undefined);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry?.isIntersecting ?? false),
      { root }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [root, target]);
  return visible;
};

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * Thread detail: header, timeline + composer in the centre, and a resizable
 * "In this thread" panel on the right (a sheet below 1100px).
 */
export const ThreadPage = ({
  state,
  runId,
  sessionId,
  onOpenSession,
  onCloseSession,
  onChangeView,
  view: requestedView,
}: ThreadPageProps & { state: ReadyState }) => {
  const { asideHidden, chatHidden, flowShown, switchView, view } = threadViewOf(
    state.threadId,
    onChangeView,
    requestedView
  );
  const [sheetOpen, setSheetOpen] = useState(false);
  const { activities, threadId, timelineWindow, viewerId } = state;
  const ready = !state.timelinePending;
  const place = useReadingPlace({
    activities,
    ready,
    threadId,
    viewerId,
    window: timelineWindow,
  });
  const { clearNew } = place;
  const worked = useTurnSummaries(threadId, activities, viewerId);
  const settled = useSettled(ready);
  useReadyEntries(state, settled);
  const openId = useOpeningEntry({ activities, ready, threadId, viewerId });
  const scroll = useStickToBottom({
    // Older pages above aren't news.
    itemCount: state.activities.length - state.olderCount,
    open: place.open,
    ready,
  });
  const { release, scrollToBottom } = scroll;
  const jumpToLatest = useCallback(
    () => scrollToBottom({ behavior: "smooth" }),
    [scrollToBottom]
  );
  const [planEl, setPlanEl] = useState<HTMLElement | null>(null);
  const planAnchorId = useMemo(
    () =>
      [...state.activities]
        .reverse()
        .find((item) => item.type === "event" && item.kind === "plan-started")
        ?.id,
    [state.activities]
  );
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const { scrollRef } = scroll;
  const attachScroll = useCallback(
    (node: HTMLDivElement | null) => {
      scrollRef(node);
      setScrollEl(node);
    },
    [scrollRef]
  );
  useRememberPlace({
    activities,
    isAtBottom: scroll.isAtBottom,
    ready,
    scroller: scrollEl,
    setNewId: place.setNewId,
    threadId,
    viewerId,
    window: timelineWindow,
  });
  const { holdTimeline } = state;
  const { isAtBottom } = scroll;
  useEffect(() => {
    if (!isAtBottom) {
      holdTimeline();
    }
  }, [holdTimeline, isAtBottom]);
  const pendingIds = useMemo(
    () => state.pendingApprovals.map((approval) => approval.id),
    [state.pendingApprovals]
  );
  const offscreen = useOffscreenCards(scrollEl, pendingIds, activities);
  const pinnedApprovals = state.pendingApprovals.filter((approval) =>
    offscreen.has(approval.id)
  );
  const planInView = useInViewport(scrollEl, planEl);
  const planOpen = hasOpenTodos(state.todos);
  const checklists = pinnedChecklists(
    state.agentTodos,
    state.participants,
    planChecklistSessions(state.todos, state.agentTodos)
  );
  const showPinned =
    planOpen && (planAnchorId === undefined || planInView === false);
  const showPlanInThread = useCallback(() => {
    const reduced = window.matchMedia(REDUCED_MOTION_QUERY).matches;
    planEl?.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      block: "center",
    });
  }, [planEl]);
  const planCard = (
    <ThreadPlan
      agentTodos={state.agentTodos}
      announce
      byId={state.byId}
      onOpenSession={onOpenSession}
      ref={setPlanEl}
      todos={state.todos}
      variant="inline"
    />
  );
  const composerRef = useRef<ThreadComposerHandle | null>(null);
  const typers = useTypers(state.threadId);
  const typing = useTypingReporter(state.threadId);
  useViewingPresence(state.threadId); // inbox: auto-read + no pings while open
  const { ask, asked, cancel } = useAskedAgents({
    activities: state.activities,
    agents: state.agents,
    parked: state.thread.status === "backlog",
  });
  const { sendMessage } = state;
  const { onSent } = typing;
  const send = useCallback(
    async (text: string) => {
      onSent();
      clearNew();
      ask(text);
      // Your own message always brings you back to the bottom.
      scrollToBottom({ behavior: "smooth" });
      const sent = await sendMessage(text);
      if (!sent) {
        cancel();
      }
      return sent;
    },
    [ask, cancel, clearNew, onSent, scrollToBottom, sendMessage]
  );
  /** A mention to insert once the narrow-screen sheet has closed. */
  const pendingMention = useRef<string | null>(null);
  const panel = usePanelWidth<HTMLElement>({
    storageKey: "handoff:thread-panel",
    defaultWidth: 330,
    minWidth: 260,
    maxWidth: (viewport) => Math.min(480, viewport * 0.4),
    railWidth: 58,
    snapWidth: 200,
  });
  const { toggle: togglePanel, setCollapsed } = panel;
  useRememberPanels({
    collapsed: panel.collapsed,
    onOpenSession,
    sessionId,
    setCollapsed,
    threadId,
  });
  // Ready to type on opening (not on touch, where it would raise the keyboard).
  useEffect(() => {
    if (window.matchMedia(FINE_POINTER_QUERY).matches && canTakeFocus()) {
      composerRef.current?.focus();
    }
  }, []);

  const humans = useMemo(
    () =>
      state.participants.filter(
        (item): item is HumanParticipant => item.kind === "human"
      ),
    [state.participants]
  );

  const { containerRef: panelRef } = panel;
  // The header stack: expand and focus the aside, or open the sheet below 1100px.
  const openPanel = useCallback(() => {
    if (!window.matchMedia(WIDE_QUERY).matches) {
      setSheetOpen(true);
      return;
    }
    setCollapsed(false);
    window.requestAnimationFrame(() =>
      panelRef.current?.focus({ preventScroll: true })
    );
  }, [panelRef, setCollapsed]);
  const expandPanel = useCallback(() => setCollapsed(false), [setCollapsed]);
  const collapsePanel = useCallback(() => setCollapsed(true), [setCollapsed]);

  const mention = useCallback(
    (handle: string) => {
      if (sheetOpen) {
        pendingMention.current = handle;
        setSheetOpen(false);
        return;
      }
      composerRef.current?.insertMention(handle);
    },
    [sheetOpen]
  );
  const reply = useCallback(
    (agent: AgentParticipant) => mention(agent.handle),
    [mention]
  );

  // Radix returns focus to the trigger on close; send it to the composer instead.
  const onSheetCloseAutoFocus = useCallback((event: Event) => {
    const handle = pendingMention.current;
    if (handle) {
      event.preventDefault();
      pendingMention.current = null;
      composerRef.current?.insertMention(handle);
    }
  }, []);

  /** Scrolls to and briefly highlights a timeline entry. */
  const revealEntry = useCallback(
    (id: string) => {
      const node = entryNode(document, id);
      if (!node) {
        return;
      }
      // Leaves the reader mid-thread: stop following so growth doesn't yank back.
      release();
      node.scrollIntoView({
        block: "center",
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });
      node.animate(
        [
          { backgroundColor: "var(--brand-soft)" },
          { backgroundColor: "transparent" },
        ],
        { duration: FLASH_MS, easing: "ease-out" }
      );
    },
    [release]
  );
  const { closedResearch, findingsId, sheetRepo } = useFindings(state);

  const revealLatest = useCallback(
    (agentId: string) => {
      const latest = [...state.activities]
        .reverse()
        .find((item) => authorOf(item) === agentId);
      if (latest) {
        revealEntry(latest.id);
      }
    },
    [revealEntry, state.activities]
  );

  const openAgent = useCallback(
    (agent: AgentParticipant) => {
      setSheetOpen(false);
      if (agent.kind === "worker") {
        onOpenSession(agent.id);
        return;
      }
      revealLatest(agent.id);
    },
    [onOpenSession, revealLatest]
  );

  const recallMessage = useCallback(
    (back: number) => sentMessage(activities, viewerId, back),
    [activities, viewerId]
  );
  const leaveComposer = useCallback(
    () => scrollEl?.focus({ preventScroll: true }),
    [scrollEl]
  );
  // Escape leaves the composer for the timeline (arrow keys scroll it) and
  // Enter goes back.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Enter" && event.target === scrollEl) {
        event.preventDefault();
        composerRef.current?.focus();
      }
    };
    scrollEl?.addEventListener("keydown", onKeyDown);
    return () => scrollEl?.removeEventListener("keydown", onKeyDown);
  }, [scrollEl]);

  // `]` toggles the panel (the sheet below 1100px); `[` is the sidebar.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const modified = event.metaKey || event.ctrlKey || event.altKey;
      if (
        event.key !== PANEL_SHORTCUT ||
        modified ||
        isTypingTarget(event.target)
      ) {
        return;
      }
      event.preventDefault();
      if (window.matchMedia(WIDE_QUERY).matches) {
        togglePanel();
      } else {
        setSheetOpen((current) => !current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [togglePanel]);

  // `?session=` names an agent (its latest run, or `?run=`) or one session.
  const linkedRun = sessionId ? state.sessionById(sessionId) : undefined;
  const sessionAgent = state.agents.find(
    (agent) => agent.id === (linkedRun?.agentKey ?? sessionId)
  );
  const agentRuns = sessionAgent ? state.runsFor(sessionAgent.id) : NO_RUNS;
  const shownRun =
    linkedRun ??
    (runId ? agentRuns.find((item) => item._id === runId) : undefined) ??
    (sessionAgent ? state.sessionFor(sessionAgent.id) : undefined);
  const transcript = useSessionTranscript(
    shownRun?._id ?? sessionAgent?.sessionId,
    state.mapId
  );
  const { driverInfo } = state;
  const sessionData = useMemo(
    () =>
      sessionAgent
        ? {
            ...toSessionData(
              sessionAgent,
              transcript.items,
              { runs: agentRuns, session: shownRun },
              driverInfo(shownRun?.driver),
              sheetRepo
            ),
            authors: state.byId,
          }
        : undefined,
    [
      agentRuns,
      driverInfo,
      sessionAgent,
      sheetRepo,
      shownRun,
      state.byId,
      transcript.items,
    ]
  );
  // Stays mounted once opened, so closing can animate out.
  const [sheetOpened, setSheetOpened] = useState(false);
  if (sessionData && !sheetOpened) {
    setSheetOpened(true);
  }
  const selectRun = useCallback(
    (runSessionId: string) => {
      if (sessionAgent) {
        onOpenSession(sessionAgent.id, runSessionId);
      }
    },
    [onOpenSession, sessionAgent]
  );
  const openRun = useCallback(
    (agent: AgentParticipant, runSessionId: string) => {
      setSheetOpen(false);
      onOpenSession(agent.id, runSessionId);
    },
    [onOpenSession]
  );
  const { runsFor } = state;
  const workerRuns = useCallback(
    (agentId: string) => toWorkerRuns(runsFor(agentId)),
    [runsFor]
  );

  const panelProps = {
    agents: state.agents,
    drivingId: state.drivingId,
    links: state.links,
    onAddLink: state.linkToThread,
    onMention: mention,
    onOpenAgent: openAgent,
    onOpenRun: openRun,
    onReply: reply,
    onResumeAgent: state.resumeSession,
    onSuspendAgent: state.suspendSession,
    onRestoreLink: state.restoreThreadLink,
    onUnlink: state.unlinkFromThread,
    people: humans,
    runsFor: workerRuns,
    selectedId: sessionAgent?.id,
    threadId: state.threadId,
    handoffs: { threadId: state.threadId, threadKey: state.thread?.key },
  };

  const aside = panel.collapsed ? (
    <LiveAgentsRail {...panelProps} onExpand={expandPanel} />
  ) : (
    <LiveAgentsPanel
      {...panelProps}
      onCollapse={collapsePanel}
      variant="aside"
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden max-sm:pb-12">
      <ThreadHeader
        onOpenPanel={openPanel}
        onSetStatus={state.setStatus}
        participants={state.participants}
        thread={state.thread}
        threadId={state.threadId}
        trailing={<ThreadViewSwitch onChange={switchView} view={view} />}
      />
      <div className="flex min-h-0 flex-1">
        <ThreadFlowPane
          activities={state.activities}
          authors={state.byId}
          mapId={state.mapId}
          shown={flowShown}
          threadId={state.threadId}
          threadKey={state.thread.key}
        />
        <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", chatHidden)}>
          <div className="relative flex min-h-0 flex-1 flex-col">
            <div
              className="relative min-h-0 flex-1 overflow-y-auto outline-none"
              ref={attachScroll}
              tabIndex={-1}
            >
              {/* min-h-full + justify-end: a short thread sits on the composer like a chat. */}
              <div
                className="max-nav:px-4 mx-auto flex min-h-full w-full max-w-[820px] flex-col justify-end px-6 pt-3 pb-4"
                ref={scroll.contentRef}
              >
                <ThreadTimeline
                  activities={activities}
                  before={worked}
                  byId={state.byId}
                  findingsId={findingsId}
                  newId={place.newId}
                  older={
                    state.hasOlder ? (
                      <OlderEntries
                        loading={state.loadingOlder}
                        onLoad={state.loadOlder}
                        scroller={scrollEl}
                      />
                    ) : null
                  }
                  onOpenSession={onOpenSession}
                  openId={openId}
                  plan={{ anchorId: planAnchorId, card: planCard }}
                  runsFor={state.runsFor}
                  scroller={scrollEl}
                  threadId={state.threadId}
                />
                {state.timelinePending ? (
                  <p className="text-fg-3 py-6 text-center text-sm">
                    Loading activity…
                  </p>
                ) : (
                  <LiveTypingRows
                    agents={state.agents}
                    asked={asked}
                    threadId={state.threadId}
                    typers={typers}
                  />
                )}
              </div>
            </div>
            <JumpToLatest
              onClick={jumpToLatest}
              unreadCount={scroll.unreadCount}
              visible={!scroll.isAtBottom}
            />
          </div>
          <div className="max-nav:px-4 mx-auto w-full max-w-[820px] shrink-0 px-6 pt-1 pb-4 max-sm:pb-3">
            {showPinned ? (
              <ThreadPlan
                agentTodos={state.agentTodos}
                announce={planAnchorId === undefined}
                byId={state.byId}
                onOpenSession={onOpenSession}
                onShowInThread={planAnchorId ? showPlanInThread : undefined}
                todos={state.todos}
                variant="pinned"
              />
            ) : null}
            <AgentChecklists lists={checklists} />
            {closedResearch ? (
              <FindingsClosed
                findingsId={findingsId}
                onReveal={revealEntry}
                onSetStatus={state.setStatus}
                status={state.thread.status}
              />
            ) : null}
            <PendingApprovalBar
              approvals={pinnedApprovals}
              byId={state.byId}
              onShow={revealEntry}
            />
            <AskFormDock
              activities={state.activities}
              byId={state.byId}
              threadId={state.threadId}
            />
            <ThreadComposer
              agents={state.agents}
              handle={composerRef}
              onLeave={leaveComposer}
              onPermissionModeChange={state.setPermissionMode}
              onSend={send}
              onTyping={typing.onTyping}
              parked={state.thread?.status === "backlog"}
              people={state.mentionablePeople}
              permissionMode={state.permissionMode}
              permissionModeDefault={state.permissionModeDefault}
              permissionModeOverridden={state.permissionModeOverridden}
              recallMessage={recallMessage}
              threadId={state.threadId}
            />
          </div>
        </div>
        <aside
          aria-label="In this task"
          className={cn(
            "bg-background wide:flex relative hidden w-(--panel-w) shrink-0 flex-col border-l outline-none",
            panel.animate &&
              "transition-[width] duration-140 ease-[cubic-bezier(0.23,1,0.32,1)]",
            asideHidden
          )}
          ref={panel.containerRef}
          style={panel.style}
          tabIndex={-1}
        >
          <PanelResizeHandle handleProps={panel.handleProps} />
          <div className="min-h-0 flex-1 overflow-hidden">
            {settled ? aside : null}
          </div>
        </aside>
      </div>

      <Sheet onOpenChange={setSheetOpen} open={sheetOpen}>
        <SheetContent
          className="w-[min(360px,100vw)] gap-0 p-0 sm:max-w-none"
          onCloseAutoFocus={onSheetCloseAutoFocus}
          overlayClassName="bg-transparent"
          showCloseButton={false}
        >
          <LiveAgentsPanel {...panelProps} variant="sheet" />
        </SheetContent>
      </Sheet>

      <Suspense>
        {sheetOpened ? (
          <SessionSheet
            onClose={onCloseSession}
            onHandBack={state.handBack}
            onResume={state.resumeSession}
            onSelectRun={selectRun}
            onStop={state.stopSession}
            onSuspend={state.suspendSession}
            session={sessionData}
          />
        ) : null}
      </Suspense>
    </div>
  );
};

const ThreadFailed = () => {
  const convex = useConvex();
  // A reload drops messages still waiting to send: it asks first.
  const reloadPage = () => reloadUnlessSending(convex);
  return (
    <EmptyState
      description="Something went wrong on our side. It opens by itself once it loads."
      icon={Alert02Icon}
      title="Couldn't load this task"
      tone="error"
    >
      <Button onClick={reloadPage} size="sm" variant="secondary">
        Try again
      </Button>
    </EmptyState>
  );
};

/** Loads the thread by key and renders it, its skeleton or "not found". */
export const ThreadView = ({
  missing,
  threadKey,
  ...props
}: ThreadPageProps & {
  /** Rendered when the workspace has no such thread. */
  missing: ReactNode;
  threadKey: string;
}) => {
  const state = useThreadState(threadKey);
  const refTexts = useMemo(
    () =>
      state.activities.flatMap((item) => {
        if (item.type === "message" && !item.pending) {
          return [item.body];
        }
        return [];
      }),
    [state.activities]
  );
  const faces = useSteadyParticipants(state.byId);
  if (state.status === "loading") {
    return <ThreadPageSkeleton />;
  }
  if (state.status === "failed") {
    return <ThreadFailed />;
  }
  if (state.status === "missing" || !state.thread) {
    return missing;
  }
  return (
    <MentionHandlesProvider participants={faces}>
      <ThreadRefsProvider selfKey={threadKey} texts={refTexts}>
        <ThreadPage
          key={threadKey}
          state={{ ...state, thread: state.thread }}
          {...props}
        />
      </ThreadRefsProvider>
    </MentionHandlesProvider>
  );
};
