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
import { ChatConversation } from "#/components/chat/chat-conversation.tsx";
import type { FlightSnapshot } from "#/components/chat/chat-flight.ts";
import { playFlight, snapshotFlight } from "#/components/chat/chat-flight.ts";
import { ChatHeader } from "#/components/chat/chat-header.tsx";
import { ChatHero } from "#/components/chat/chat-hero.tsx";
import { ChatHomeBoard } from "#/components/chat/chat-home-board.tsx";
import type { ChatSettings } from "#/components/chat/chat-input.tsx";
import { ChatInput } from "#/components/chat/chat-input.tsx";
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
  const newChatTarget = picked === undefined ? (fromUrl ?? null) : picked;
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
  return { answering, items, newChatTarget, pick, thinkingAs, value };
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
        // The empty screen scrolls as one page in a small window.
        docked ? "overflow-hidden" : "overflow-x-hidden overflow-y-auto"
      )}
    >
      <div
        className={cn(
          "relative flex flex-col",
          docked ? "min-h-0 flex-1" : "shrink-0 grow basis-0 justify-end"
        )}
        ref={contentRef}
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
        className={cn(COLUMN, "shrink-0", docked ? "pb-4" : "pt-1")}
        ref={dockRef}
      >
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
        {docked ? (
          <p className="text-fg-4 mt-1.5 text-center text-xs max-sm:hidden">
            {answeringName} can start tasks for your agents. Each one opens
            under Tasks.
          </p>
        ) : null}
      </div>
      {docked ? null : (
        <div className="shrink-0 grow-[1.7] basis-0" ref={startersRef}>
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
