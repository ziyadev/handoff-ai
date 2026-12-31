import { MessageMultiple01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import type { ReactNode, RefObject } from "react";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useState,
} from "react";
import { TaskCard } from "#/components/chat/chat-tasks.tsx";
import type { Talkable } from "#/components/chat/composer/talk-to.ts";
import { asChatAnswerers } from "#/components/chat/composer/talk-to.ts";
import { TalkableAvatar } from "#/components/chat/composer/talk-to-switcher.tsx";
import {
  ChatSendContext,
  TaskStatusCard,
} from "#/components/chat/task-status-card.tsx";
import { WhereAreWe } from "#/components/chat/where-are-we.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { KnownFilesProvider } from "#/components/files/known-files.tsx";
import { LeadLogo } from "#/components/orchestrator/lead-logo.tsx";
import { RoutineProposals } from "#/components/routines/routine-proposal-card.tsx";
import type { ChatStyle } from "#/components/thread/chat-style.tsx";
import { ChatStyleContext } from "#/components/thread/chat-style.tsx";
import {
  ErrorNote,
  ErrorNoteActions,
  turnFailureOf,
} from "#/components/thread/error-note.tsx";
import { JumpToLatest } from "#/components/thread/jump-to-latest.tsx";
import { LiveLabel, TypingRows } from "#/components/thread/live-activity.tsx";
import {
  MentionHandlesProvider,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import { ThreadRefsProvider } from "#/components/thread/thread-refs.tsx";
import { ThreadTimeline } from "#/components/thread/thread-timeline.tsx";
import { ChatBubble } from "#/components/thread/timeline-message.tsx";
import { useAskedAgents } from "#/components/thread/use-asked-agents.ts";
import { useLiveAgents } from "#/components/thread/use-live-agents.ts";
import { useOpeningEntry } from "#/components/thread/use-opening-rows.ts";
import { useSteadyParticipants } from "#/components/thread/use-steady-participants.ts";
import type { ThreadState } from "#/components/thread/use-thread-state.ts";
import { useTurnSummaries } from "#/components/thread/use-turn-summaries.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useStickToBottom } from "#/hooks/use-stick-to-bottom.ts";
import { placeTasks } from "#/lib/chat-home.ts";
import type { ChatTask } from "#/lib/chats-api.ts";
import type { LiveSession } from "#/lib/home-cards.ts";
import { useLiveSessions } from "#/lib/home-cards.ts";
import { filesOfRows } from "#/lib/presented-files.ts";
import { folderTail } from "#/lib/repo-label.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";
import type { ChatOverview, TaskCardData } from "#/lib/task-cards.ts";
import { asksWhereWeAre, taskCardsQuery } from "#/lib/task-cards.ts";
import type {
  Activity,
  AgentParticipant,
  MessageActivity,
  Participant,
} from "#/lib/thread-types.ts";
import { formatClock, threadParam } from "#/lib/threads.ts";
import { awaitsChatReply, chatTypingKeys } from "#/lib/timeline-rows.ts";

const SCROLLED_PX = 4;

/** Whether the scroller has moved off its top (the header fades in). */
const useScrolled = (node: HTMLElement | null): boolean => {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    if (!node) {
      return;
    }
    const read = () => setScrolled(node.scrollTop > SCROLLED_PX);
    read();
    node.addEventListener("scroll", read, { passive: true });
    return () => node.removeEventListener("scroll", read);
  }, [node]);
  return scrolled;
};

/**
 * The chat's tasks as cards, each once, under the reply that started it, with
 * its live agent and its folder. `rest` holds those whose reply isn't posted.
 */
const useTaskCards = (
  activities: readonly Activity[],
  tasks: readonly ChatTask[],
  viewerId: string | undefined,
  cards: readonly TaskCardData[] | undefined
): { after: Map<string, ReactNode>; rest: ReactNode[] } => {
  const { items: sessions } = useLiveSessions();
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  return useMemo(() => {
    const byThread = new Map<string, LiveSession>();
    for (const session of sessions) {
      if (!byThread.has(session.threadId) || session.tone === "working") {
        byThread.set(session.threadId, session);
      }
    }
    const folders = new Map<string, string>();
    for (const repo of overview?.repositories ?? []) {
      folders.set(
        repo._id,
        repo.localPath ? folderTail(repo.localPath) : repo.name
      );
    }
    const living = new Map<string, TaskCardData>();
    for (const item of cards ?? []) {
      living.set(item.taskId, item);
    }
    const card = (task: ChatTask) => {
      const view = living.get(task._id);
      if (view) {
        return <TaskStatusCard card={view} key={task._id} />;
      }
      return plainCard(task);
    };
    const plainCard = (task: ChatTask) => (
      <TaskCard
        folder={task.repositoryId ? folders.get(task.repositoryId) : undefined}
        key={task._id}
        session={byThread.get(threadParam(task.key))}
        task={task}
      />
    );
    const replies = activities.filter(
      (item) =>
        item.type === "message" && !item.pending && item.authorId !== viewerId
    );
    const placed = placeTasks(replies, tasks);
    const after = new Map<string, ReactNode>();
    for (const [id, list] of placed.after) {
      after.set(id, <div key={`tasks-${id}`}>{list.map(card)}</div>);
    }
    return { after, rest: placed.pending.map(card) };
  }, [activities, cards, overview, sessions, tasks, viewerId]);
};

/** A chat this long gets the summary even with one task. */
const LONG_CHAT_ROWS = 14;
const MIN_TASKS_FOR_SUMMARY = 2;

/**
 * "Where are we?" at the top of a chat with several tasks or a long talk,
 * open on demand: it opens by itself when the person asks what's happening.
 */
const useWhereAreWe = (
  activities: readonly Activity[],
  living: { cards: TaskCardData[]; overview: ChatOverview } | null | undefined,
  viewerId: string | undefined
) => {
  const taskCount = living?.cards.length ?? 0;
  const lastAsk = useMemo(() => {
    for (let index = activities.length - 1; index >= 0; index -= 1) {
      const item = activities[index];
      if (item?.type === "message" && item.authorId === viewerId) {
        return asksWhereWeAre(item.body) ? item.id : undefined;
      }
    }
  }, [activities, viewerId]);
  const [open, setOpen] = useState(false);
  const [openedFor, setOpenedFor] = useState<string | undefined>(undefined);
  if (lastAsk && lastAsk !== openedFor) {
    setOpenedFor(lastAsk);
    setOpen(true);
  }
  const toggle = useCallback(() => setOpen((current) => !current), []);
  const shown =
    taskCount > 0 &&
    (taskCount >= MIN_TASKS_FOR_SUMMARY ||
      activities.length >= LONG_CHAT_ROWS ||
      lastAsk !== undefined);
  return {
    cards: living?.cards,
    open,
    overview: shown ? living?.overview : undefined,
    toggle,
  };
};

/** The thinking row's label, styled as the live row's first step. */
const THINKING = { label: "Thinking", phase: "thinking" } as const;

/**
 * Whoever answers is on it (Handoff, or the orchestrator or agent the chat
 * talks to): its mark, thinking, before the first word arrives. It takes the
 * typing rows' place and height (h-8), so nothing above it moves when they
 * take over.
 */
const ThinkingRow = ({
  answerer,
  answering,
  isFirst,
}: {
  /** Who answers, until their agent row is in the chat (just asked). */
  answerer?: Talkable;
  answering?: Participant;
  /** The new chat's first reply: Handoff's logo lands here from the hero. */
  isFirst: boolean;
}) => {
  let mark: ReactNode = <LeadLogo flies={isFirst} size={24} state="thinking" />;
  if (answering && !(answering.kind === "orchestrator" && answering.isLead)) {
    mark = (
      <ParticipantAvatar participant={answering} size={24} state="thinking" />
    );
  } else if (!answering && answerer && !answerer.isLead) {
    mark = <TalkableAvatar item={answerer} size={24} />;
  }
  const name = answering?.name ?? answerer?.name ?? "Handoff";
  // Laid out like the live row that takes over (live-activity.tsx TypingRow):
  // mark, name, "Thinking", so the swap reads as one row going on.
  return (
    <div
      aria-label={`${name} is thinking`}
      className="flex h-8 min-w-0 items-center gap-2.5"
      data-slot="chat-thinking"
      role="status"
    >
      <span className="grid w-6 shrink-0 place-items-center">{mark}</span>
      <span className="shrink-0 text-sm font-semibold">{name}</span>
      <span className="text-fg-2 flex min-w-0 text-sm">
        <LiveLabel live={THINKING} shimmer />
      </span>
    </div>
  );
};

/**
 * How long the backend must say "not working" before the thinking row goes:
 * long enough that a message just sent (its turn not started on the
 * server yet) never blinks.
 */
const IDLE_SETTLE_MS = 3000;

/**
 * True once `working` has been false for IDLE_SETTLE_MS: no turn runs, is
 * held or will retry (chats.get `working`), so nothing should show as
 * thinking, also after a reload or coming back to the chat. `sent` is the
 * viewer's latest message: a new one starts the wait over, so a follow-up in
 * a chat that went quiet shows thinking at once instead of after the server
 * has started its turn.
 */
const useSettledIdle = (
  working: boolean | undefined,
  sent: string | undefined
): boolean => {
  const [idleFor, setIdleFor] = useState<{ sent?: string } | null>(null);
  useEffect(() => {
    if (working !== false) {
      setIdleFor(null);
      return;
    }
    const timer = setTimeout(() => setIdleFor({ sent }), IDLE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [working, sent]);
  return idleFor !== null && idleFor.sent === sent && working === false;
};

/** A turn gave up with the person's message unanswered: run it again. */
const TryAgainRow = ({ onRetry }: { onRetry: () => void }) => (
  <div data-slot="chat-try-again">
    <ErrorNote
      actions={<ErrorNoteActions onRetry={onRetry} />}
      title="Handoff didn't finish answering"
    >
      Nothing you wrote is lost. Try again to pick up where it stopped.
    </ErrorNote>
  </div>
);

/**
 * The chat's last row when it says a reply couldn't be written, and the
 * chat is idle: that note carries Try again (the turn's own retry when it
 * gave up with work queued, else a "Try again" reply, which wakes it).
 */
const useRetryNote = ({
  activities,
  canRetry,
  idle,
  onRetry,
  resend,
}: {
  activities: readonly Activity[];
  canRetry: boolean;
  idle: boolean;
  onRetry?: () => void;
  resend: () => void;
}): ChatStyle["retry"] => {
  const last = activities.at(-1);
  const failed =
    idle &&
    last?.type === "event" &&
    last.kind === "escalated" &&
    turnFailureOf(last.text) !== undefined;
  const activityId = failed ? last.id : undefined;
  const run = canRetry && onRetry ? onRetry : resend;
  return useMemo(
    () => (activityId ? { activityId, onRetry: run } : undefined),
    [activityId, run]
  );
};

/** An agent with nothing live on it: no step, no activity line. */
const atRest = ({
  activity: _activity,
  activityStartedAt: _startedAt,
  live: _live,
  ...agent
}: AgentParticipant): AgentParticipant => agent;

/**
 * The chat's agents as the typing rows read them. While the backend says no
 * turn runs (chats.get `working` false), a step left on an agent belongs to
 * a turn that is over (its reply is posted): it would show as that old step
 * ("Writing 7s") under a follow-up, or its finished draft would keep the
 * thinking row away. They show at rest until a turn starts.
 */
const useAtRestWhenIdle = (
  agents: AgentParticipant[],
  working: boolean | undefined
): AgentParticipant[] =>
  useMemo(
    () => (working === false ? agents.map(atRest) : agents),
    [agents, working]
  );

/** The viewer's latest message (a pending one too), by id. */
const lastSentId = (
  activities: readonly Activity[],
  viewerId: string
): string | undefined => {
  for (let index = activities.length - 1; index >= 0; index -= 1) {
    const item = activities[index];
    if (item?.type === "message" && item.authorId === viewerId) {
      return item.id;
    }
  }
};

const NO_AGENTS: readonly never[] = [];

/**
 * One slot under the messages, one element from the send to the reply:
 * thinking until whoever answers has a live row up, then their typing rows
 * (the same height, so the messages stay put); Try again when a turn gave up
 * and nothing runs.
 */
const TypingSlot = ({
  after,
  agents,
  asked,
  canRetry,
  idle,
  noted,
  onRetry,
  only,
  ready,
  shown,
  waiting,
}: {
  after: Parameters<typeof ThinkingRow>[0];
  agents: Parameters<typeof TypingRows>[0]["agents"];
  asked: ReadonlyMap<string, number>;
  canRetry: boolean;
  /** The backend says no turn runs or is coming (useSettledIdle). */
  idle: boolean;
  /** A "Couldn't reply" note already offers Try again (useRetryNote). */
  noted: boolean;
  onRetry?: () => void;
  only: Parameters<typeof TypingRows>[0]["only"];
  ready: boolean;
  shown: boolean;
  /** The first message is up, or the viewer wrote last (awaitingReply). */
  waiting: boolean;
}) => {
  if (idle) {
    return canRetry && onRetry && !noted ? (
      <TryAgainRow onRetry={onRetry} />
    ) : null;
  }
  const thinking =
    waiting && (after.isFirst || ready) ? <ThinkingRow {...after} /> : null;
  return (
    <TypingRows
      agents={shown && ready ? agents : NO_AGENTS}
      asked={asked}
      only={only}
      pending={thinking}
    />
  );
};

/** The agents in `keys` (all of them when there is no limit). */
const onlyThese = <T extends { id: string }>(
  agents: readonly T[],
  keys: ReadonlySet<string> | undefined
): readonly T[] =>
  keys ? agents.filter((agent) => keys.has(agent.id)) : agents;

/** Bookkeeping a chat doesn't need to show (a thread's log keeps them). */
const HIDDEN_EVENTS = new Set<string>(["opened", "status", "joined"]);

const isShown = (item: Activity) =>
  !(item.type === "event" && HIDDEN_EVENTS.has(item.kind));

interface ChatConversationProps {
  /** Who answers, for the thinking row until their agent row is known. */
  answerer?: Talkable;
  /** The agent key of whoever answers next (chats.get answering). */
  answeringKey?: string;
  /** A turn gave up with the last message unanswered (chats.get canRetry). */
  canRetry?: boolean;
  column: string;
  /** The first message, shown until the new chat's timeline has it. */
  firstText?: string;
  /** Set to the follow-up sender (scrolls down, shows Handoff thinking). */
  followUp: RefObject<(text: string) => Promise<boolean>>;
  /** Over the messages; fades in a backdrop once they scroll under it. */
  header?: ReactNode;
  missing: boolean;
  /** Try again (chats.retry). */
  onRetry?: () => void;
  /** The agent key a message without an @mention reaches (chats.get replyKey). */
  replyKey?: string | null;
  state: ThreadState;
  /** Tasks this chat started: cards in the flow. */
  tasks: readonly ChatTask[];
  /** Handoff is on a turn or about to start one (chats.get working). */
  working?: boolean;
}

/** The messages of one chat, as a chat: auto-scroll, jump to latest. */
export const ChatConversation = ({
  answerer,
  answeringKey,
  canRetry,
  onRetry,
  working,
  column,
  header,
  tasks,
  firstText,
  followUp,
  missing,
  replyKey,
  state,
}: ChatConversationProps) => {
  const navigate = useNavigate();
  const { threadId, viewerId } = state;
  const activities = useMemo(
    () => state.activities.filter(isShown),
    [state.activities]
  );
  const ready = !state.timelinePending;
  const [firstAt] = useState(() => Date.now());
  const firstShown =
    firstText !== undefined &&
    !activities.some(
      (item) =>
        item.type === "message" &&
        item.authorId === viewerId &&
        item.body.trim() === firstText
    );
  const scroll = useStickToBottom({
    itemCount: activities.length + (firstShown ? 1 : 0),
    ready: ready || firstShown,
  });
  const { scrollToBottom } = scroll;
  const jumpToLatest = useCallback(
    () => scrollToBottom({ behavior: "smooth" }),
    [scrollToBottom]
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
  const scrolled = useScrolled(scrollEl);
  const { data: living } = useQuery(taskCardsQuery(threadId));
  const summary = useWhereAreWe(activities, living, viewerId);
  const taskCards = useTaskCards(activities, tasks, viewerId, summary.cards);
  const worked = useTurnSummaries(threadId, activities, viewerId);
  const openId = useOpeningEntry({ activities, ready, threadId, viewerId });
  const live = useAtRestWhenIdle(
    useLiveAgents(state.agents, threadId),
    working
  );
  const answerers = useMemo(
    () => asChatAnswerers(state.agents, replyKey),
    [state.agents, replyKey]
  );
  // Who a message without an @mention reaches: the one answering now, else
  // the one the chat talks to, else Handoff (the chat's lead).
  const answererKey =
    answeringKey ??
    replyKey ??
    answerers.find((agent) => agent.kind === "orchestrator" && agent.isLead)
      ?.id;
  const { ask, asked, cancel, forget } = useAskedAgents({
    activities,
    agents: answerers,
    parked: false,
  });
  // A handover: the orchestrator that was answering is out of the chat,
  // even while its own turn (the handover) wraps up, so the ask that woke
  // it no longer puts a typing row up next to the new answerer's.
  const [lastAnswering, setLastAnswering] = useState(answeringKey);
  if (lastAnswering !== answeringKey) {
    setLastAnswering(answeringKey);
    if (lastAnswering) {
      forget(lastAnswering);
    }
  }
  // Whoever answers now, and anyone just written to: the rest (one that
  // handed the chat over and is still wrapping up its turn) stays out of
  // sight, and its last row leaves at once instead of lingering.
  const typingKeys = useMemo(
    () => chatTypingKeys(answeringKey, asked),
    [answeringKey, asked]
  );
  const { sendMessage } = state;
  useImperativeHandle(
    followUp,
    () => async (text: string) => {
      ask(text);
      scrollToBottom({ behavior: "smooth" });
      const sent = await sendMessage(text);
      if (!sent) {
        cancel();
      }
      return sent;
    },
    [ask, cancel, scrollToBottom, sendMessage]
  );
  // A first job clicked on a task's card goes out as the person's message.
  const sendFromCard = useCallback(
    (text: string) => followUp.current(text),
    [followUp]
  );
  const onOpenSession = useCallback(
    (_agentId: string, sessionId?: string) => {
      if (sessionId) {
        navigate({
          to: "/sessions/$sessionId",
          params: { sessionId },
        }).catch(() => undefined);
      }
    },
    [navigate]
  );
  const faces = useSteadyParticipants(state.byId);
  const refTexts = useMemo(
    () =>
      activities.flatMap((item) =>
        item.type === "message" && !item.pending ? [item.body] : []
      ),
    [activities]
  );
  // What the chat's tasks made: a line that names one shows it as a chip.
  const taskFiles = useMemo(
    () =>
      filesOfRows(
        (living?.cards ?? []).map((card) => ({ attachments: card.files }))
      ),
    [living]
  );
  const firstMessage: MessageActivity | undefined = firstShown
    ? {
        at: formatClock(firstAt),
        authorId: viewerId,
        body: firstText,
        id: "first-message",
        // Saved once the chat exists; only its timeline is still loading.
        pending: threadId === undefined,
        time: firstAt,
        type: "message",
      }
    : undefined;
  // The backend says no turn runs or is coming: nothing shows thinking.
  const idle = useSettledIdle(working, lastSentId(activities, viewerId));
  const resend = useCallback(() => {
    followUp.current("Try again").catch(() => undefined);
  }, [followUp]);
  // The note is the turn's end: no settling wait before its Try again.
  const retry = useRetryNote({
    activities,
    canRetry: canRetry === true,
    idle: working === false,
    onRetry,
    resend,
  });
  const chatStyle = useMemo<ChatStyle>(
    () => (retry ? { retry, viewerId } : { viewerId }),
    [retry, viewerId]
  );
  const typingSlot = (
    <TypingSlot
      after={{
        answerer,
        answering: answeringKey ? state.byId.get(answeringKey) : undefined,
        isFirst: firstShown,
      }}
      agents={onlyThese(live, typingKeys)}
      asked={asked}
      canRetry={canRetry === true}
      idle={idle}
      noted={retry !== undefined}
      only={typingKeys}
      onRetry={onRetry}
      ready={ready}
      shown={threadId !== undefined}
      waiting={
        firstShown || awaitsChatReply(activities, viewerId, asked, answererKey)
      }
    />
  );

  if (missing) {
    return (
      <EmptyState
        description="It may have been deleted. Start a new one."
        icon={MessageMultiple01Icon}
        title="Chat not found"
      >
        <Button asChild size="sm" variant="secondary">
          <Link to="/dashboard">New chat</Link>
        </Button>
      </EmptyState>
    );
  }

  return (
    <ChatSendContext value={sendFromCard}>
      <ChatStyleContext.Provider value={chatStyle}>
        <MentionHandlesProvider participants={faces}>
          <ThreadRefsProvider selfKey="" texts={refTexts}>
            <KnownFilesProvider files={taskFiles}>
              <div className="relative flex min-h-0 flex-1 flex-col">
                <div
                  className="group/head absolute inset-x-0 top-0 z-10"
                  data-scrolled={scrolled || undefined}
                >
                  {header}
                </div>
                <div
                  className="relative min-h-0 flex-1 overflow-y-auto outline-none"
                  ref={attachScroll}
                  tabIndex={-1}
                >
                  <div
                    className={`${column} flex min-h-full flex-col justify-end pt-16 pb-4`}
                    ref={scroll.contentRef}
                  >
                    {summary.overview ? (
                      <WhereAreWe
                        onToggle={summary.toggle}
                        open={summary.open}
                        overview={summary.overview}
                      />
                    ) : null}
                    {threadId && ready ? (
                      <ThreadTimeline
                        activities={activities}
                        after={taskCards.after}
                        before={worked}
                        byId={state.byId}
                        onOpenSession={onOpenSession}
                        openId={openId}
                        runsFor={state.runsFor}
                        scroller={scrollEl}
                        threadId={threadId}
                      />
                    ) : null}
                    <RoutineProposals threadId={threadId} />
                    {taskCards.rest}
                    {firstMessage ? <ChatBubble item={firstMessage} /> : null}
                    {typingSlot}
                  </div>
                </div>
                <JumpToLatest
                  onClick={jumpToLatest}
                  unreadCount={scroll.unreadCount}
                  visible={!scroll.isAtBottom}
                />
              </div>
            </KnownFilesProvider>
          </ThreadRefsProvider>
        </MentionHandlesProvider>
      </ChatStyleContext.Provider>
    </ChatSendContext>
  );
};
