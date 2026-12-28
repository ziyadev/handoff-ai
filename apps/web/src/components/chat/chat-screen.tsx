import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { useMutation } from "convex/react";
import type { RefObject } from "react";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { AskFormDock } from "#/components/ask/ask-form-dock.tsx";
import { BusinessManagerOffer } from "#/components/chat/business-manager-offer.tsx";
import { ChatConversation } from "#/components/chat/chat-conversation.tsx";
import type { FlightSnapshot } from "#/components/chat/chat-flight.ts";
import { playFlight, snapshotFlight } from "#/components/chat/chat-flight.ts";
import { ChatHeader } from "#/components/chat/chat-header.tsx";
import { ChatHero } from "#/components/chat/chat-hero.tsx";
import { ChatHomeBoard } from "#/components/chat/chat-home-board.tsx";
import type { ChatSettings } from "#/components/chat/chat-input.tsx";
import {
  ChatInput,
  composerDefaultsQuery,
} from "#/components/chat/chat-input.tsx";
import { useNewChatShortcut } from "#/components/chat/chat-list.tsx";
import type {
  Talkable,
  TalkTarget,
} from "#/components/chat/composer/talk-to.ts";
import {
  answeringTalkable,
  parseWithParam,
  talkableFor,
  targetOf,
  thinkingTalkable,
} from "#/components/chat/composer/talk-to.ts";
import {
  TalkToSwitcher,
  useTalkables,
} from "#/components/chat/composer/talk-to-switcher.tsx";
import { useAttachments } from "#/components/composer/use-attachments.ts";
import { LEAD_LOGO_ATTRIBUTE } from "#/components/orchestrator/lead-logo.tsx";
import { useThreadState } from "#/components/thread/use-thread-state.ts";
import type { ChatSuggestion } from "#/lib/chat-home.ts";
import {
  chatPhaseReducer,
  initialChatPhase,
  isDocked,
} from "#/lib/chat-phase.ts";
import type { ChatDetail } from "#/lib/chats-api.ts";
import { chatQuery, chatsApi } from "#/lib/chats-api.ts";
import { prefersReducedMotion } from "#/lib/reduced-motion.ts";
import { folderTail } from "#/lib/repo-label.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";
import { threadErrorMessage } from "#/lib/threads.ts";
import { sentMessage } from "#/lib/timeline-rows.ts";

type FollowUp = (text: string) => Promise<boolean>;
/** Until the conversation has mounted, nothing can be sent. */
const notReady: FollowUp = () => Promise.resolve(false);

const COLUMN = "mx-auto w-full max-w-[800px] px-6 max-nav:px-4";
const NO_TASKS: readonly never[] = [];

/**
 * What of the hero's mark floats away on send: its glow, and the logo too
 * unless Handoff answers, whose reply the logo flies into (lead-logo.tsx).
 */
const heroLeaving = (
  glow: HTMLElement | null,
  answerer: Talkable | undefined
): (HTMLElement | null)[] => {
  if (answerer?.isLead !== false) {
    return [glow];
  }
  const logo = glow?.parentElement?.querySelector<HTMLElement>(
    `[${LEAD_LOGO_ATTRIBUTE}]`
  );
  return [glow, logo ?? null];
};

/** The folder a chat looks at, by name. */
const useFolderName = (id: string | undefined): string | undefined => {
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  if (!id) {
    return;
  }
  const repo = overview?.repositories.find((item) => item._id === id);
  if (!repo) {
    return;
  }
  return repo.localPath ? folderTail(repo.localPath) : repo.name;
};

/** Focuses the composer when the screen opens empty (Home, "New chat"). */
const useFocusOnOpen = (
  ref: RefObject<HTMLTextAreaElement | null>,
  enabled: boolean
) => {
  useEffect(() => {
    if (enabled) {
      ref.current?.focus({ preventScroll: true });
    }
  }, [enabled, ref]);
};

/** How much of the board shows above the window's bottom edge at first. */
const FOLD_PEEK_PX = 104;
const MIN_TOP_PX = 16;
const MIN_GAP_PX = 24;
/** What stays of the hero once it sticks: from just above the question. */
const STUCK_HERO_LEAD_PX = 12;
/** Below this height only the composer sticks (the hero would crowd it). */
const SHORT_WINDOW_PX = 760;

interface FoldParts {
  board: RefObject<HTMLDivElement | null>;
  dock: RefObject<HTMLDivElement | null>;
  enabled: boolean;
  /** The question's block inside the hero (the part that stays). */
  greeting: RefObject<HTMLDivElement | null>;
  hero: RefObject<HTMLDivElement | null>;
  page: RefObject<HTMLDivElement | null>;
}

interface Fold {
  /** The composer's sticky offset: under what stays of the hero. */
  dockTop: number;
  /** Space between the composer and the board. */
  gap: number;
  /** The hero's sticky offset (negative: the mark scrolls away). */
  heroTop: number;
  /** The board's least height, so the hero can reach the top. */
  rest: number;
  /** Hero and composer have reached the top and stay there. */
  stuck: boolean;
  /** Space above the hero, so hero and composer sit in the middle. */
  top: number;
}

const NO_FOLD: Fold = {
  dockTop: 0,
  gap: MIN_GAP_PX,
  heroTop: 0,
  rest: 0,
  stuck: false,
  top: MIN_TOP_PX,
};

const paddingTopOf = (node: HTMLElement): number => {
  const value = Number.parseFloat(getComputedStyle(node).paddingTop);
  return Number.isNaN(value) ? 0 : value;
};

/**
 * The empty screen as two sections. First: the hero and the composer in
 * the middle of the window, the board peeking FOLD_PEEK_PX from the bottom.
 * Scrolled: hero (from its question down) and composer stick to the top
 * (CSS sticky) and the board slides up under them. Re-measured when the
 * window or a part changes size; `stuck` follows the scroll.
 */
const useFold = ({
  board,
  dock,
  enabled,
  greeting,
  hero,
  page,
}: FoldParts): Fold => {
  const [fold, setFold] = useState<Fold>(NO_FOLD);
  useEffect(() => {
    const scroller = page.current;
    if (!(enabled && scroller)) {
      return;
    }
    const measure = () => {
      const heroBox = hero.current;
      const dockBox = dock.current;
      if (!(heroBox && dockBox)) {
        return;
      }
      const padding = paddingTopOf(heroBox);
      const heroHeight = heroBox.offsetHeight - padding;
      const first = heroHeight + dockBox.offsetHeight;
      const room = scroller.clientHeight - FOLD_PEEK_PX - first;
      const top = Math.max(MIN_TOP_PX, Math.round(room / 2));
      const gap = Math.max(MIN_GAP_PX, Math.round(room - top));
      // What scrolls away: the space above, the mark, the greeting's margin.
      const greetingTop = greeting.current
        ? greeting.current.getBoundingClientRect().top -
          heroBox.getBoundingClientRect().top -
          padding
        : 0;
      // A short window keeps only the composer at the top.
      const kept =
        scroller.clientHeight < SHORT_WINDOW_PX ? heroHeight : greetingTop;
      const away = top + Math.max(0, kept) - STUCK_HERO_LEAD_PX;
      const heroTop = -Math.max(0, away);
      const dockTop = top + heroHeight + heroTop;
      const rest = Math.max(
        0,
        scroller.clientHeight - dockTop - dockBox.offsetHeight
      );
      const stuck = scroller.scrollTop >= away + 1;
      setFold((current) =>
        current.top === top &&
        current.gap === gap &&
        current.heroTop === heroTop &&
        current.dockTop === dockTop &&
        current.rest === rest &&
        current.stuck === stuck
          ? current
          : { dockTop, gap, heroTop, rest, stuck, top }
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const part of [scroller, hero.current, dock.current, board.current]) {
      if (part) {
        observer.observe(part);
      }
    }
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", onScroll);
    };
  }, [board, dock, enabled, greeting, hero, page]);
  return enabled ? fold : NO_FOLD;
};

/** A full-width band of the page behind a sticky part (it may be narrower). */
const STICKY_BAND =
  "sticky z-20 before:pointer-events-none before:absolute before:inset-y-0 before:-right-[100vw] before:-left-[100vw] before:-z-10 before:bg-background";

const STUCK_DOCK =
  "pt-1 pb-3 before:border-b before:border-transparent before:transition-[border-color,box-shadow] before:duration-200 data-[stuck]:before:border-divider data-[stuck]:before:shadow-[0_8px_20px_-16px_rgba(0,0,0,0.35)]";

/** Classes and offsets of the hero, the composer and the board. */
const foldLayout = (docked: boolean, fold: Fold) => {
  if (docked) {
    return {
      boardStyle: undefined,
      dockClass: cn(COLUMN, "shrink-0 pb-4"),
      dockStyle: undefined,
      heroClass: "relative flex min-h-0 flex-1 flex-col",
      heroStyle: undefined,
    };
  }
  return {
    boardStyle: { marginTop: fold.gap - MIN_GAP_PX, minHeight: fold.rest },
    dockClass: cn(COLUMN, STICKY_BAND, STUCK_DOCK, "shrink-0"),
    dockStyle: { top: fold.dockTop },
    heroClass: cn(STICKY_BAND, "flex shrink-0 flex-col"),
    heroStyle: { paddingTop: fold.top, top: fold.heroTop },
  };
};

/**
 * "Create a manager for your business": under the composer on an empty
 * chat (what's being typed), above it in a running one (the last message
 * sent). Nothing once the workspace has a manager.
 */
const ManagerOfferSlot = ({
  docked,
  hasManager,
  onCreated,
  place,
  text,
}: {
  docked: boolean;
  hasManager: boolean;
  onCreated: (id: string) => void;
  place: "docked" | "hero";
  text: string | undefined;
}) => {
  if (hasManager || docked !== (place === "docked")) {
    return null;
  }
  return (
    <BusinessManagerOffer
      className={place === "docked" ? "mb-2" : "mt-3"}
      onCreated={onCreated}
      text={text ?? ""}
    />
  );
};

interface ChatSurfaceProps {
  /** The conversation to open; undefined starts a new one. */
  initialChatId?: Id<"threads">;
  /** A new chat with this one (`?with=role:trend-scout`, an agent's Chat button). */
  initialWith?: string;
  /** The first message created this chat: its URL can follow. */
  onCreated: (chatId: Id<"threads">) => void;
}

/**
 * One conversation with Handoff, from the greeting to the chat: one
 * composer that glides from the middle of the empty screen to the bottom on
 * the first message, and stays there.
 */
/**
 * Who the chat talks to: a new chat's pick (`?with=`, the switcher), or the
 * open chat's (chats.get chatWith, chats.setOrchestrator).
 */
const useTalkTo = (
  chat: ChatDetail | null | undefined,
  initialWith: string | undefined
) => {
  const items = useTalkables();
  const [picked, setPicked] = useState<TalkTarget | null>();
  const setOrchestrator = useMutation(chatsApi.setOrchestrator);
  const fromUrl = useMemo(() => {
    const wanted = parseWithParam(initialWith);
    const item = wanted
      ? items.find(
          (entry) => entry.kind === wanted.kind && entry.handle === wanted.slug
        )
      : undefined;
    return item ? targetOf(item) : undefined;
  }, [initialWith, items]);
  // A workspace with a business manager talks to it by default.
  const { data: defaults } = useQuery(composerDefaultsQuery);
  const managerTarget: TalkTarget | null = defaults?.managerId
    ? { kind: "orchestrator", orchestratorId: defaults.managerId }
    : null;
  const newChatTarget =
    picked === undefined ? (fromUrl ?? managerTarget) : picked;
  // Picking Handoff over the manager has to say so (omitted = the manager).
  const leadId = items.find((item) => item.isLead)?.id;
  const sentTarget: TalkTarget | null =
    newChatTarget === null && managerTarget && leadId
      ? { kind: "orchestrator", orchestratorId: leadId }
      : newChatTarget;
  const target = chat ? (chat.chatWith as TalkTarget | null) : newChatTarget;
  const value = talkableFor(items, target);
  const answering = chat ? answeringTalkable(items, chat.answering) : value;
  /** Before the chat exists, its first message's @mention answers it. */
  const thinkingAs = (firstText: string | undefined) =>
    thinkingTalkable(items, {
      answering: chat ? answering : undefined,
      firstText,
      value,
    });
  const chatId = chat?._id;
  const pick = useCallback(
    (item: Talkable) => {
      const next = targetOf(item);
      if (!chatId) {
        setPicked(next);
        return;
      }
      setOrchestrator({
        chatId,
        target: next as Parameters<typeof setOrchestrator>[0]["target"],
      }).catch((error: unknown) => {
        toast.error(threadErrorMessage(error, "Couldn't switch. Try again."));
      });
    },
    [chatId, setOrchestrator]
  );
  /** A manager just created from the offer: the new chat talks to it. */
  const talkToManager = useCallback(
    (id: string) => {
      const next: TalkTarget = { kind: "orchestrator", orchestratorId: id };
      if (!chatId) {
        setPicked(next);
        return;
      }
      // A running chat hands over to the manager from the next message.
      setOrchestrator({
        chatId,
        target: next as Parameters<typeof setOrchestrator>[0]["target"],
      }).catch((error: unknown) => {
        toast.error(threadErrorMessage(error, "Couldn't switch. Try again."));
      });
    },
    [chatId, setOrchestrator]
  );
  return {
    answering,
    hasManager: managerTarget !== null,
    items,
    newChatTarget: sentTarget,
    talkToManager,
    pick,
    thinkingAs,
    value,
  };
};

const ChatSurface = ({
  initialChatId,
  initialWith,
  onCreated,
}: ChatSurfaceProps) => {
  const [chatId, setChatId] = useState(initialChatId);
  const [phase, dispatch] = useReducer(
    chatPhaseReducer,
    initialChatPhase(initialChatId !== undefined)
  );
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [firstText, setFirstText] = useState<string>();
  const [repositoryId, setRepositoryId] = useState<Id<"repositories">>();
  const [settings, setSettings] = useState<ChatSettings>({});
  const attachments = useAttachments();
  const attachmentIds = useRef(attachments.attachmentIds);
  attachmentIds.current = attachments.attachmentIds;
  const create = useMutation(chatsApi.create);
  const send = useMutation(chatsApi.send);
  const { data: chat } = useQuery(chatQuery(chatId));
  const talk = useTalkTo(chat, initialWith);

  /**
   * Attachments already on their way with a message. Taken at send time, not
   * when the send returns, so a message sent right after never carries them
   * again (the backend refuses an attachment that's already in the chat).
   */
  const inFlight = useRef(new Set<Id<"threadAttachments">>());
  const takeAttachments = useCallback(() => {
    const ids = attachmentIds.current.filter((id) => !inFlight.current.has(id));
    for (const id of ids) {
      inFlight.current.add(id);
    }
    return ids;
  }, []);
  const { removeSent } = attachments;
  /** Sent: their chips go. Not sent: they stay, ready for the next try. */
  const settleAttachments = useCallback(
    (ids: Id<"threadAttachments">[], sent: boolean) => {
      if (sent) {
        removeSent(ids);
        return;
      }
      for (const id of ids) {
        inFlight.current.delete(id);
      }
    },
    [removeSent]
  );
  const post = useCallback(
    async (body: string): Promise<boolean> => {
      if (!chatId) {
        return false;
      }
      const sentIds = takeAttachments();
      try {
        await send({ chatId, text: body, attachmentIds: sentIds });
        settleAttachments(sentIds, true);
        return true;
      } catch (error) {
        settleAttachments(sentIds, false);
        toast.error(
          threadErrorMessage(error, "Couldn't send that. Try again.")
        );
        return false;
      }
    },
    [chatId, send, settleAttachments, takeAttachments]
  );
  const options = useMemo(() => ({ post }), [post]);
  const state = useThreadState(chatId ? { id: chatId } : undefined, options);

  const dockRef = useRef<HTMLDivElement>(null);
  const greetingRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLSpanElement>(null);
  const startersRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const followUpRef = useRef<FollowUp>(notReady);
  useFocusOnOpen(textareaRef, initialChatId === undefined);

  const startChat = async (body: string) => {
    const dock = dockRef.current;
    const reducedMotion = prefersReducedMotion();
    let snapshot: FlightSnapshot | undefined;
    if (dock && !reducedMotion) {
      snapshot = snapshotFlight(dock, [
        ...heroLeaving(markRef.current, talk.thinkingAs(body)),
        greetingRef.current,
        startersRef.current,
      ]);
    }
    // Two commits in one task: the first re-renders the hero, so its logo
    // measures where it is (motion snapshots on update, not on unmount); the
    // second swaps the hero for the conversation, whose logo flies from there.
    flushSync(() => setText(""));
    flushSync(() => {
      setFirstText(body);
      dispatch({ type: "send", reducedMotion });
    });
    if (dock && snapshot) {
      playFlight(snapshot, dock, [contentRef.current])
        .then(() => dispatch({ type: "docked" }))
        .catch(() => dispatch({ type: "docked" }));
    }
    setSending(true);
    const sentIds = takeAttachments();
    try {
      const created = await create({
        text: body,
        ...(repositoryId ? { repositoryId } : {}),
        ...(settings.permissionMode
          ? { permissionMode: settings.permissionMode }
          : {}),
        ...(settings.modelId ? { modelId: settings.modelId } : {}),
        ...(talk.newChatTarget
          ? {
              talkTo: talk.newChatTarget as NonNullable<
                Parameters<typeof create>[0]["talkTo"]
              >,
            }
          : {}),
        ...(sentIds.length > 0 ? { attachmentIds: sentIds } : {}),
      });
      settleAttachments(sentIds, true);
      setChatId(created.chatId);
      onCreated(created.chatId);
    } catch (error) {
      settleAttachments(sentIds, false);
      toast.error(
        threadErrorMessage(error, "Couldn't start the chat. Try again.")
      );
      setFirstText(undefined);
      setText(body);
      dispatch({ type: "failed" });
    } finally {
      setSending(false);
    }
  };

  const submit = () => {
    const body = text.trim();
    // A long paste turns into an attachment: it goes alone, too.
    const hasAttachments = attachmentIds.current.some(
      (id) => !inFlight.current.has(id)
    );
    if (!(body || hasAttachments) || sending) {
      return;
    }
    if (chatId) {
      setText("");
      followUpRef.current(body).then((sent) => {
        if (!sent) {
          setText((current) => current || body);
        }
      });
      return;
    }
    startChat(body).catch(() => undefined);
  };

  const { activities, viewerId } = state;
  // The person's latest message: in a running chat, a business or a
  // several-area ask there offers a manager too.
  const lastSent = sentMessage(activities, viewerId, 0);
  const recallMessage = useCallback(
    (back: number) => sentMessage(activities, viewerId, back),
    [activities, viewerId]
  );
  const pickRepository = useCallback((id: string) => {
    setRepositoryId(id ? (id as Id<"repositories">) : undefined);
  }, []);
  const focusAtEnd = useCallback(() => {
    const field = textareaRef.current;
    if (field) {
      field.focus();
      requestAnimationFrame(() =>
        field.setSelectionRange(field.value.length, field.value.length)
      );
    }
  }, []);
  const pickStarter = useCallback(
    (suggestion: ChatSuggestion) => {
      setText(suggestion.text);
      if (suggestion.repositoryId) {
        setRepositoryId(suggestion.repositoryId as Id<"repositories">);
      }
      focusAtEnd();
    },
    [focusAtEnd]
  );
  const askFolder = useCallback(
    (id: string) => {
      setRepositoryId(id as Id<"repositories">);
      focusAtEnd();
    },
    [focusAtEnd]
  );
  const folder = useFolderName(chat?.repositoryId);

  const docked = isDocked(phase);
  const pageRef = useRef<HTMLDivElement>(null);
  const fold = useFold({
    board: startersRef,
    dock: dockRef,
    enabled: !docked,
    greeting: greetingRef,
    hero: contentRef,
    page: pageRef,
  });
  const layout = foldLayout(docked, fold);
  const missing =
    chatId !== undefined &&
    (state.status === "missing" || state.status === "failed");
  // Where a message without an @mention goes: the one the chat talks to (an
  // @mention answers only its own message).
  const answeringName = talk.value?.name ?? "Handoff";
  let placeholder = "Ask anything, or hand off some work…";
  if (docked) {
    placeholder = `Reply to ${answeringName}…`;
  } else if (talk.value && !talk.value.isLead) {
    placeholder = `Ask ${talk.value.name} anything…`;
  }
  const switcher = (
    <TalkToSwitcher
      className="h-6 px-1.5"
      compact={docked}
      items={talk.items}
      onPick={talk.pick}
      value={talk.value}
    />
  );

  return (
    <div
      className={cn(
        "relative flex h-full min-h-0 flex-col max-sm:pb-12",
        // The empty screen scrolls as one page: the board below the fold.
        docked
          ? "overflow-hidden"
          : "overflow-x-hidden overflow-y-auto overscroll-contain"
      )}
      ref={pageRef}
    >
      <div
        className={layout.heroClass}
        ref={contentRef}
        style={layout.heroStyle}
      >
        {docked ? (
          <ChatConversation
            answerer={talk.thinkingAs(firstText)}
            answeringKey={chat?.answering.agentKey ?? undefined}
            column={COLUMN}
            firstText={firstText}
            followUp={followUpRef}
            header={
              <ChatHeader
                chatId={chatId}
                folder={folder}
                tasks={chat?.tasks ?? NO_TASKS}
                title={chat?.title ?? firstText}
              />
            }
            missing={missing}
            replyKey={chat?.replyKey}
            state={state}
            tasks={chat?.tasks ?? NO_TASKS}
          />
        ) : (
          <ChatHero
            className={COLUMN}
            greetingRef={greetingRef}
            markRef={markRef}
            typing={text.trim().length > 0}
          />
        )}
      </div>
      <div
        className={layout.dockClass}
        data-stuck={fold.stuck ? "" : undefined}
        ref={dockRef}
        style={layout.dockStyle}
      >
        <ManagerOfferSlot
          docked={docked}
          hasManager={talk.hasManager}
          onCreated={talk.talkToManager}
          place="docked"
          text={lastSent}
        />
        {docked ? (
          <AskFormDock
            activities={state.activities}
            byId={state.byId}
            threadId={chatId}
          />
        ) : null}
        <ChatInput
          attachments={attachments}
          chatId={chatId}
          docked={docked}
          onChange={setText}
          onRepositoryChange={chatId ? undefined : pickRepository}
          onSettingsChange={setSettings}
          onSubmit={submit}
          placeholder={placeholder}
          recallMessage={recallMessage}
          repositoryId={repositoryId}
          sending={sending}
          settings={settings}
          switcher={switcher}
          text={text}
          textareaRef={textareaRef}
        />
        <ManagerOfferSlot
          docked={docked}
          hasManager={talk.hasManager}
          onCreated={talk.talkToManager}
          place="hero"
          text={text}
        />
        {docked ? (
          <p className="text-fg-4 mt-1.5 text-center text-xs max-sm:hidden">
            {answeringName} can start tasks for your agents. Each one opens
            under Tasks.
          </p>
        ) : null}
      </div>
      {docked ? null : (
        <div className="shrink-0" ref={startersRef} style={layout.boardStyle}>
          <ChatHomeBoard
            className={COLUMN}
            onAskFolder={askFolder}
            onPick={pickStarter}
          />
        </div>
      )}
    </div>
  );
};

/**
 * Home: one chat with Handoff. `chatId` from the URL (`/chat/$chatId`), or
 * none (`/dashboard`, a new chat). The surface is kept while a chat it just
 * created takes over the URL, so the first message's animation runs on.
 */
export const ChatHome = ({
  chatId,
  talkWith,
}: {
  chatId?: Id<"threads">;
  /** `?with=role:<slug>`: a new chat talks to that one. */
  talkWith?: string;
}) => {
  const navigate = useNavigate();
  const [session, setSession] = useState<{
    /** A chat this surface just created: its URL arriving is no new chat. */
    adopted?: Id<"threads">;
    chatId?: Id<"threads">;
    key: number;
    talkWith?: string;
  }>({ chatId, key: 0, talkWith });
  if (session.chatId !== chatId) {
    const adopted = chatId !== undefined && chatId === session.adopted;
    setSession({
      chatId,
      key: adopted ? session.key : session.key + 1,
      talkWith,
    });
  } else if (chatId === undefined && session.talkWith !== talkWith) {
    // "Chat" on another agent's page while a new chat is open.
    setSession({ chatId, key: session.key + 1, talkWith });
  }
  useNewChatShortcut();
  const onCreated = useCallback(
    (created: Id<"threads">) => {
      setSession((current) => ({ ...current, adopted: created }));
      navigate({
        to: "/chat/$chatId",
        params: { chatId: created },
        replace: true,
      }).catch(() => undefined);
    },
    [navigate]
  );
  return (
    <ChatSurface
      initialChatId={chatId}
      initialWith={session.talkWith}
      key={session.key}
      onCreated={onCreated}
    />
  );
};
