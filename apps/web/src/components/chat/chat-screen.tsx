import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { PlusSignIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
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
import { ChatHero, ChatStarters } from "#/components/chat/chat-hero.tsx";
import type { ChatSettings } from "#/components/chat/chat-input.tsx";
import { ChatInput } from "#/components/chat/chat-input.tsx";
import { useNewChatShortcut } from "#/components/chat/chat-list.tsx";
import { ChatTasks } from "#/components/chat/chat-tasks.tsx";
import { useAttachments } from "#/components/composer/use-attachments.ts";
import { useThreadState } from "#/components/thread/use-thread-state.ts";
import { Icon } from "#/components/ui/icon.tsx";
import {
  chatPhaseReducer,
  initialChatPhase,
  isDocked,
} from "#/lib/chat-phase.ts";
import { chatLabel } from "#/lib/chats.ts";
import { chatQuery, chatsApi } from "#/lib/chats-api.ts";
import { prefersReducedMotion } from "#/lib/reduced-motion.ts";
import { threadErrorMessage } from "#/lib/threads.ts";
import { sentMessage } from "#/lib/timeline-rows.ts";

type FollowUp = (text: string) => Promise<boolean>;
/** Until the conversation has mounted, nothing can be sent. */
const notReady: FollowUp = () => Promise.resolve(false);

const COLUMN = "mx-auto w-full max-w-[800px] px-6 max-nav:px-4";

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
  const landingRef = useRef<HTMLSpanElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const followUpRef = useRef<FollowUp>(notReady);
  useFocusOnOpen(textareaRef, initialChatId === undefined);

  const startChat = async (body: string) => {
    const dock = dockRef.current;
    const reducedMotion = prefersReducedMotion();
    let snapshot: FlightSnapshot | undefined;
    if (dock && !reducedMotion) {
      snapshot = snapshotFlight(dock, greetingRef.current, markRef.current);
    }
    flushSync(() => {
      setFirstText(body);
      setText("");
      dispatch({ type: "send", reducedMotion });
    });
    if (dock && snapshot) {
      playFlight(snapshot, dock, landingRef.current)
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
  const pickStarter = useCallback((starter: string) => {
    setText(starter);
    const field = textareaRef.current;
    if (field) {
      field.focus();
      requestAnimationFrame(() =>
        field.setSelectionRange(starter.length, starter.length)
      );
    }
  }, []);

  const docked = isDocked(phase);
  const missing =
    chatId !== undefined &&
    (state.status === "missing" || state.status === "failed");
  let placeholder = "Ask anything, or hand off some work…";
  if (docked) {
    placeholder = "Reply to Handoff…";
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden max-sm:pb-12">
      {docked ? (
        <ChatTopBar title={chat ? chatLabel(chat.title) : undefined} />
      ) : null}
      <div
        className={cn(
          "relative flex min-h-0 flex-col",
          docked ? "flex-1" : "flex-[1_1_0] justify-end"
        )}
      >
        {docked ? (
          <ChatConversation
            column={COLUMN}
            firstText={firstText}
            followUp={followUpRef}
            landingRef={landingRef}
            missing={missing}
            state={state}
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
        {docked ? <ChatTasks tasks={chat?.tasks ?? []} /> : null}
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
        <div className="flex-[1.35_1_0]">
          <ChatStarters className={COLUMN} onPick={pickStarter} />
        </div>
      )}
    </div>
  );
};

const NEW_CHAT_HINT = "New chat";

/** The conversation's title and "New chat", over the messages. */
const ChatTopBar = ({ title }: { title: string | undefined }) => (
  <header className="border-divider flex h-11 shrink-0 items-center gap-2 border-b px-4">
    <h1 className="text-fg-2 min-w-0 flex-1 truncate text-sm font-medium">
      {title ?? ""}
    </h1>
    <Link
      className="text-fg-2 hover:bg-surface-2 hover:text-foreground focus-visible:ring-ring flex h-7.5 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors outline-none focus-visible:ring-2"
      to="/dashboard"
    >
      <Icon className="size-4" icon={PlusSignIcon} />
      {NEW_CHAT_HINT}
    </Link>
  </header>
);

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
