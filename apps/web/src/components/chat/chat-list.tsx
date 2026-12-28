import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  Delete02Icon,
  PencilEdit02Icon,
  PlusSignIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { cn } from "cn";
import { useMutation } from "convex/react";
import type { ChangeEvent, FocusEvent, KeyboardEvent } from "react";
import { memo, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#/components/ui/alert-dialog.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "#/components/ui/context-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { chatLabel, chatPreview, groupChats } from "#/lib/chats.ts";
import type { ChatSummary } from "#/lib/chats-api.ts";
import { chatListQuery, chatsApi } from "#/lib/chats-api.ts";
import { useAskOrRun } from "#/lib/confirm-delete.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

// The conversations with Handoff, for the sidebar: "New chat" and the recent
// chats by day. Self-contained: mount it anywhere in the sidebar.

const MAC = /Mac|iPhone|iPad/u;

/** ⌘ on Apple keyboards, Ctrl elsewhere; read on the client. */
export const useModKey = () => {
  const [mod, setMod] = useState("Ctrl");
  useEffect(() => {
    if (MAC.test(navigator.userAgent)) {
      setMod("⌘");
    }
  }, []);
  return mod;
};

/**
 * Ctrl/Cmd+N opens a new chat from anywhere in the app. Safe to use in more
 * than one place: the first listener handles the press.
 */
export const useNewChatShortcut = () => {
  const navigate = useNavigate();
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const isNew =
        (event.metaKey || event.ctrlKey) &&
        !(event.altKey || event.shiftKey) &&
        event.key.toLowerCase() === "n";
      if (!isNew || event.defaultPrevented) {
        return;
      }
      event.preventDefault();
      navigate({ to: "/dashboard" }).catch(() => undefined);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate]);
};

const ROW =
  "group/chat relative flex h-(--sidebar-row) w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-base text-sidebar-foreground/90 outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring";

interface ChatRowProps {
  active: boolean;
  chat: ChatSummary;
}

const RenameField = ({
  chat,
  onDone,
}: {
  chat: ChatSummary;
  onDone: () => void;
}) => {
  const rename = useMutation(chatsApi.rename);
  const [value, setValue] = useState(chat.title);
  const save = useCallback(async () => {
    const title = value.trim();
    onDone();
    if (!title || title === chat.title) {
      return;
    }
    try {
      await rename({ chatId: chat._id, title });
    } catch (error) {
      toast.error(threadErrorMessage(error, "Couldn't rename the chat."));
    }
  }, [chat._id, chat.title, onDone, rename, value]);
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter") {
        event.preventDefault();
        save().catch(() => undefined);
      }
      if (event.key === "Escape") {
        event.preventDefault();
        onDone();
      }
    },
    [onDone, save]
  );
  const onBlur = useCallback(
    (_event: FocusEvent<HTMLInputElement>) => {
      save().catch(() => undefined);
    },
    [save]
  );
  const change = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setValue(event.target.value),
    []
  );
  const selectAll = useCallback(
    (node: HTMLInputElement | null) => node?.select(),
    []
  );
  return (
    <input
      aria-label="Chat name"
      className="bg-background border-border-strong focus-visible:ring-ring h-(--sidebar-row) w-full rounded-md border px-2 text-base outline-none focus-visible:ring-2"
      maxLength={120}
      onBlur={onBlur}
      onChange={change}
      onKeyDown={onKeyDown}
      ref={selectAll}
      value={value}
    />
  );
};

const Row = ({ active, chat }: ChatRowProps) => {
  const navigate = useNavigate();
  const remove = useMutation(chatsApi.remove);
  const [renaming, setRenaming] = useState(false);
  const [asking, setAsking] = useState(false);
  const label = chatLabel(chat.title);
  const preview = chatPreview(chat.preview);

  const startRename = useCallback(() => setRenaming(true), []);
  const stopRename = useCallback(() => setRenaming(false), []);
  const doRemove = useCallback(async () => {
    try {
      await remove({ chatId: chat._id });
      if (active) {
        await navigate({ to: "/dashboard" });
      }
    } catch (error) {
      toast.error(threadErrorMessage(error, "Couldn't delete the chat."));
    }
  }, [active, chat._id, navigate, remove]);
  const ask = useCallback(() => setAsking(true), []);
  const askOrRemove = useAskOrRun(ask, doRemove);

  if (renaming) {
    return (
      <li>
        <RenameField chat={chat} onDone={stopRename} />
      </li>
    );
  }
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <li>
            <Link
              aria-current={active ? "page" : undefined}
              className={cn(
                ROW,
                active && "bg-sidebar-accent text-foreground font-medium"
              )}
              params={{ chatId: chat._id }}
              title={preview ? `${label}\n${preview}` : label}
              to="/chat/$chatId"
            >
              <span className="min-w-0 flex-1 truncate" dir="auto">
                {label}
              </span>
            </Link>
          </li>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onSelect={startRename}>
            <Icon icon={PencilEdit02Icon} />
            Rename
          </ContextMenuItem>
          <ContextMenuItem
            className="text-red data-[highlighted]:text-red [&_svg]:text-red"
            onSelect={askOrRemove}
          >
            <Icon icon={Delete02Icon} />
            Delete
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <AlertDialog onOpenChange={setAsking} open={asking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this chat?</AlertDialogTitle>
            <AlertDialogDescription>
              “{label}” and its messages go away. Tasks it started stay under
              Tasks.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={doRemove}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

const ChatRow = memo(Row);

/** "New chat", with its shortcut. */
export const NewChatButton = ({ className }: { className?: string }) => {
  const mod = useModKey();
  return (
    <Link
      className={cn(ROW, "text-foreground font-medium", className)}
      to="/dashboard"
    >
      <Icon className="text-fg-2 size-4" icon={PlusSignIcon} />
      <span className="flex-1">New chat</span>
      <Kbd className="opacity-0 transition-opacity group-hover/chat:opacity-100">
        {mod} N
      </Kbd>
    </Link>
  );
};

const GROUP_LABEL =
  "text-fg-3 text-2xs px-2 pb-1 font-semibold tracking-[0.06em] uppercase";

/**
 * The sidebar's conversations: "New chat", then the recent chats by day.
 * Right click a chat to rename or delete it. Desktop app: the chats sit
 * under one "Chats" label whose day groups are quiet sub-labels, shown only
 * once there is more than one day.
 */
export const ChatList = ({ className }: { className?: string }) => {
  useNewChatShortcut();
  const { data: chats } = useQuery(chatListQuery);
  const params = useParams({ strict: false }) as { chatId?: Id<"threads"> };
  const [now] = useState(() => Date.now());
  const groups = groupChats(chats ?? [], now);
  const showDays = !IS_DESKTOP || groups.length > 1;
  const hasChats = chats === undefined || chats.length > 0;
  return (
    <nav aria-label="Chats" className={cn("flex flex-col gap-0.5", className)}>
      <NewChatButton />
      {IS_DESKTOP && hasChats ? (
        <h2 className={cn(GROUP_LABEL, "pt-3")}>Chats</h2>
      ) : null}
      {chats === undefined ? (
        <div className="flex flex-col gap-1.5 px-2 pt-3">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : null}
      {groups.map(({ group, items }) => (
        <section
          aria-label={group}
          className={cn(IS_DESKTOP ? "pt-1 first-of-type:pt-0" : "pt-3")}
          key={group}
        >
          {showDays ? (
            <h3
              className={
                IS_DESKTOP
                  ? "text-fg-4 text-2xs px-2 pt-1.5 pb-0.5 font-medium"
                  : GROUP_LABEL
              }
            >
              {group}
            </h3>
          ) : null}
          <ul className="flex flex-col gap-px">
            {items.map((chat) => (
              <ChatRow
                active={params.chatId === chat._id}
                chat={chat}
                key={chat._id}
              />
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
};
