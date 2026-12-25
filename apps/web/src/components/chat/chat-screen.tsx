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
import { useAttachments } from "#/components/composer/use-attachments.ts";
import { useThreadState } from "#/components/thread/use-thread-state.ts";
import type { ChatSuggestion } from "#/lib/chat-home.ts";
import {
  chatPhaseReducer,
  initialChatPhase,
  isDocked,
} from "#/lib/chat-phase.ts";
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
  /** The first message created this chat: its URL can follow. */
  onCreated: (chatId: Id<"threads">) => void;
}

/**
 * One conversation with Handoff, from the greeting to the chat: one
 * composer that glides from the middle of the empty screen to the bottom on
 * the first message, and stays there.
 */
const ChatSurface = ({ initialChatId, onCreated }: ChatSurfaceProps) => {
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

  const { clear: clearAttachments } = attachments;
  const post = useCallback(
    async (body: string): Promise<boolean> => {
      if (!chatId) {
        return false;
      }
      try {
        await send({
          chatId,
          text: body,
          attachmentIds: attachmentIds.current,
        });
        clearAttachments();
        return true;
      } catch (error) {
        toast.error(
          threadErrorMessage(error, "Couldn't send that. Try again.")
        );
        return false;
      }
    },
    [chatId, clearAttachments, send]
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
        markRef.current,
        greetingRef.current,
        startersRef.current,
      ]);
    }
    flushSync(() => {
      setFirstText(body);
      setText("");
      dispatch({ type: "send", reducedMotion });
    });
    if (dock && snapshot) {
      playFlight(snapshot, dock, [contentRef.current])
        .then(() => dispatch({ type: "docked" }))
        .catch(() => dispatch({ type: "docked" }));
    }
    setSending(true);
    try {
      const created = await create({
        text: body,
        ...(repositoryId ? { repositoryId } : {}),
        ...(settings.permissionMode
          ? { permissionMode: settings.permissionMode }
          : {}),
        ...(settings.modelId ? { modelId: settings.modelId } : {}),
        ...(attachmentIds.current.length > 0
          ? { attachmentIds: attachmentIds.current }
          : {}),
      });
      clearAttachments();
      setChatId(created.chatId);
      onCreated(created.chatId);
    } catch (error) {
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
    if (!body || sending) {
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
  let placeholder = "Ask anything, or hand off some work…";
  if (docked) {
    placeholder = "Reply to Handoff…";
  }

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
          text={text}
          textareaRef={textareaRef}
        />
        {docked ? (
          <p className="text-fg-4 mt-1.5 text-center text-xs max-sm:hidden">
            Handoff can start tasks for your agents. Each one opens under Tasks.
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
export const ChatHome = ({ chatId }: { chatId?: Id<"threads"> }) => {
  const navigate = useNavigate();
  const [session, setSession] = useState<{
    /** A chat this surface just created: its URL arriving is no new chat. */
    adopted?: Id<"threads">;
    chatId?: Id<"threads">;
    key: number;
  }>({ chatId, key: 0 });
  if (session.chatId !== chatId) {
    const adopted = chatId !== undefined && chatId === session.adopted;
    setSession({
      chatId,
      key: adopted ? session.key : session.key + 1,
    });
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
      key={session.key}
      onCreated={onCreated}
    />
  );
};
