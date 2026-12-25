import { MessageMultiple01Icon } from "@hugeicons/core-free-icons";
import { Link, useNavigate } from "@tanstack/react-router";
import type { RefObject } from "react";
import { useCallback, useImperativeHandle, useMemo, useState } from "react";
import { asChatAnswerers } from "#/components/chat/composer/talk-to.ts";
import { EmptyState } from "#/components/empty-state.tsx";
import { LeadAvatar } from "#/components/orchestrator/lead-mark.tsx";
import { ChatStyleContext } from "#/components/thread/chat-style.tsx";
import { JumpToLatest } from "#/components/thread/jump-to-latest.tsx";
import { liveAgents, TypingRows } from "#/components/thread/live-activity.tsx";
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
import { Button } from "#/components/ui/button.tsx";
import { useStickToBottom } from "#/hooks/use-stick-to-bottom.ts";
import type {
  Activity,
  MessageActivity,
  Participant,
} from "#/lib/thread-types.ts";
import { formatClock } from "#/lib/threads.ts";

/**
 * Whoever answers is on it (Handoff, or the orchestrator or agent the chat
 * talks to): its mark, thinking, before the first word arrives.
 */
const ThinkingRow = ({
  answering,
  landingRef,
}: {
  answering?: Participant;
  landingRef?: RefObject<HTMLSpanElement | null>;
}) => (
  <div
    aria-label={`${answering?.name ?? "Handoff"} is thinking`}
    className="flex items-center gap-2.5 pt-3 pb-2"
    role="status"
  >
    <span className="grid w-6 shrink-0 place-items-center" ref={landingRef}>
      {answering && !(answering.kind === "orchestrator" && answering.isLead) ? (
        <ParticipantAvatar participant={answering} size={24} state="thinking" />
      ) : (
        <LeadAvatar size={24} state="thinking" />
      )}
    </span>
    <span className="text-fg-3 animate-shimmer bg-[length:200%_100%] bg-[linear-gradient(90deg,var(--fg-3)_30%,var(--foreground)_50%,var(--fg-3)_70%)] bg-clip-text text-sm text-transparent">
      Thinking…
    </span>
  </div>
);

/**
 * The typing rows a chat shows: whoever answers it now, and anyone just
 * written to. One that handed the chat over and is still wrapping up its
 * turn stays out of sight.
 */
const typingAgents = <T extends { id: string }>(
  live: readonly T[],
  answeringKey: string | undefined,
  asked: ReadonlyMap<string, number>
): readonly T[] =>
  answeringKey
    ? live.filter((agent) => agent.id === answeringKey || asked.has(agent.id))
    : live;

/** Bookkeeping a chat doesn't need to show (a thread's log keeps them). */
const HIDDEN_EVENTS = new Set<string>(["opened", "status", "joined"]);

const isShown = (item: Activity) =>
  !(item.type === "event" && HIDDEN_EVENTS.has(item.kind));

const isMessageBy = (item: Activity | undefined, authorId: string) =>
  item?.type === "message" && item.authorId === authorId;

interface ChatConversationProps {
  /** The agent key of whoever answers next (chats.get answering). */
  answeringKey?: string;
  column: string;
  /** The first message, shown until the new chat's timeline has it. */
  firstText?: string;
  /** Set to the follow-up sender (scrolls down, shows Handoff thinking). */
  followUp: RefObject<(text: string) => Promise<boolean>>;
  /** Where the hero's mark lands (the thinking row's avatar). */
  landingRef: RefObject<HTMLSpanElement | null>;
  missing: boolean;
  /** The agent key a message without an @mention reaches (chats.get replyKey). */
  replyKey?: string | null;
  state: ThreadState;
}

/** The messages of one chat, as a chat: auto-scroll, jump to latest. */
export const ChatConversation = ({
  answeringKey,
  column,
  firstText,
  followUp,
  landingRef,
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
  const openId = useOpeningEntry({ activities, ready, threadId, viewerId });
  const live = useLiveAgents(state.agents, threadId);
  const answerers = useMemo(
    () => asChatAnswerers(state.agents, replyKey),
    [state.agents, replyKey]
  );
  const { ask, asked, cancel } = useAskedAgents({
    activities,
    agents: answerers,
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
              className="relative min-h-0 flex-1 overflow-y-auto outline-none"
              ref={attachScroll}
              tabIndex={-1}
            >
              <div
                className={`${column} flex min-h-full flex-col justify-end pt-6 pb-4`}
                ref={scroll.contentRef}
              >
                {threadId && ready ? (
                  <ThreadTimeline
                    activities={activities}
                    byId={state.byId}
                    onOpenSession={onOpenSession}
                    openId={openId}
                    runsFor={state.runsFor}
                    scroller={scrollEl}
                    threadId={threadId}
                  />
                ) : null}
                {firstMessage ? (
                  <div className="animate-rise-in">
                    <ChatBubble item={firstMessage} />
                  </div>
                ) : null}
                {threadId && ready ? (
                  <TypingRows
                    agents={typingAgents(live, answeringKey, asked)}
                    asked={asked}
                  />
                ) : null}
                {waiting ? (
                  <ThinkingRow
                    answering={
                      answeringKey ? state.byId.get(answeringKey) : undefined
                    }
                    landingRef={landingRef}
                  />
                ) : null}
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
