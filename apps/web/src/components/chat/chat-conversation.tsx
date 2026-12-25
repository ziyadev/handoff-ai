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
import { EmptyState } from "#/components/empty-state.tsx";
import { LeadAvatar } from "#/components/orchestrator/lead-mark.tsx";
import { ChatStyleContext } from "#/components/thread/chat-style.tsx";
import { JumpToLatest } from "#/components/thread/jump-to-latest.tsx";
import { liveAgents, TypingRows } from "#/components/thread/live-activity.tsx";
import { MentionHandlesProvider } from "#/components/thread/thread-parts.tsx";
import { ThreadRefsProvider } from "#/components/thread/thread-refs.tsx";
import { ThreadTimeline } from "#/components/thread/thread-timeline.tsx";
import { ChatBubble } from "#/components/thread/timeline-message.tsx";
import { useAskedAgents } from "#/components/thread/use-asked-agents.ts";
import { useLiveAgents } from "#/components/thread/use-live-agents.ts";
import { useOpeningEntry } from "#/components/thread/use-opening-rows.ts";
import { useSteadyParticipants } from "#/components/thread/use-steady-participants.ts";
import type { ThreadState } from "#/components/thread/use-thread-state.ts";
import { Button } from "#/components/ui/button.tsx";
import { useStickToBottom } from "#/hooks/use-stick-to-bottom.ts";
import { folderTail, placeTasks } from "#/lib/chat-home.ts";
import type { ChatTask } from "#/lib/chats-api.ts";
import type { LiveSession } from "#/lib/home-cards.ts";
import { useLiveSessions } from "#/lib/home-cards.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";
import type { Activity, MessageActivity } from "#/lib/thread-types.ts";
import { formatClock, threadParam } from "#/lib/threads.ts";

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
  viewerId: string | undefined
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
    const card = (task: ChatTask) => (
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
  }, [activities, overview, sessions, tasks, viewerId]);
};

/** Handoff is on it: its mark, thinking, before the first word arrives. */
const ThinkingRow = ({
  landingRef,
}: {
  landingRef?: RefObject<HTMLSpanElement | null>;
}) => (
  <div
    aria-label="Handoff is thinking"
    className="flex items-center gap-2.5 pt-3 pb-2"
    role="status"
  >
    <span className="grid w-6 shrink-0 place-items-center" ref={landingRef}>
      <LeadAvatar size={24} state="thinking" />
    </span>
    <span className="text-fg-3 animate-shimmer bg-[length:200%_100%] bg-[linear-gradient(90deg,var(--fg-3)_30%,var(--foreground)_50%,var(--fg-3)_70%)] bg-clip-text text-sm text-transparent">
      Thinking…
    </span>
  </div>
);

/** Bookkeeping a chat doesn't need to show (a thread's log keeps them). */
const HIDDEN_EVENTS = new Set<string>(["opened", "status", "joined"]);

const isShown = (item: Activity) =>
  !(item.type === "event" && HIDDEN_EVENTS.has(item.kind));

const isMessageBy = (item: Activity | undefined, authorId: string) =>
  item?.type === "message" && item.authorId === authorId;

interface ChatConversationProps {
  column: string;
  /** The first message, shown until the new chat's timeline has it. */
  firstText?: string;
  /** Set to the follow-up sender (scrolls down, shows Handoff thinking). */
  followUp: RefObject<(text: string) => Promise<boolean>>;
  /** Over the messages; fades in a backdrop once they scroll under it. */
  header?: ReactNode;
  /** Where the hero's mark lands (the thinking row's avatar). */
  landingRef: RefObject<HTMLSpanElement | null>;
  missing: boolean;
  state: ThreadState;
  /** Tasks this chat started: cards in the flow. */
  tasks: readonly ChatTask[];
}

/** The messages of one chat, as a chat: auto-scroll, jump to latest. */
export const ChatConversation = ({
  column,
  header,
  tasks,
  firstText,
  followUp,
  landingRef,
  missing,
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
  const taskCards = useTaskCards(activities, tasks, viewerId);
  const openId = useOpeningEntry({ activities, ready, threadId, viewerId });
  const live = useLiveAgents(state.agents, threadId);
  const { ask, asked, cancel } = useAskedAgents({
    activities,
    agents: state.agents,
    parked: false,
  });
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
  const chatStyle = useMemo(() => ({ viewerId }), [viewerId]);
  const firstMessage: MessageActivity | undefined = firstShown
    ? {
        at: formatClock(firstAt),
        authorId: viewerId,
        body: firstText,
        id: "first-message",
        pending: true,
        time: firstAt,
        type: "message",
      }
    : undefined;
  const waiting =
    firstShown ||
    (ready &&
      isMessageBy(activities.at(-1), viewerId) &&
      liveAgents(live).length === 0 &&
      asked.size === 0);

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
    <ChatStyleContext.Provider value={chatStyle}>
      <MentionHandlesProvider participants={faces}>
        <ThreadRefsProvider selfKey="" texts={refTexts}>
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
                {threadId && ready ? (
                  <ThreadTimeline
                    activities={activities}
                    after={taskCards.after}
                    byId={state.byId}
                    onOpenSession={onOpenSession}
                    openId={openId}
                    runsFor={state.runsFor}
                    scroller={scrollEl}
                    threadId={threadId}
                  />
                ) : null}
                {taskCards.rest}
                {firstMessage ? (
                  <div className="animate-rise-in">
                    <ChatBubble item={firstMessage} />
                  </div>
                ) : null}
                {threadId && ready ? (
                  <TypingRows agents={live} asked={asked} />
                ) : null}
                {waiting ? <ThinkingRow landingRef={landingRef} /> : null}
              </div>
            </div>
            <JumpToLatest
              onClick={jumpToLatest}
              unreadCount={scroll.unreadCount}
              visible={!scroll.isAtBottom}
            />
          </div>
        </ThreadRefsProvider>
      </MentionHandlesProvider>
    </ChatStyleContext.Provider>
  );
};
