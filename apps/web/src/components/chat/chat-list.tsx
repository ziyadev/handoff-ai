import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  Archive02Icon,
  Cancel01Icon,
  Delete02Icon,
  MoreHorizontalIcon,
  PinIcon,
  PlusSignIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { cn } from "cn";
import { useMutation } from "convex/react";
import type { ChangeEvent, FocusEvent, KeyboardEvent, MouseEvent } from "react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { ChatTarget } from "#/components/chat/chat-manage.tsx";
import {
  ChatMenuItems,
  useChatManager,
} from "#/components/chat/chat-manage.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "#/components/ui/context-menu.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { Selection } from "#/lib/chat-manage.ts";
import {
  chatCount,
  keepListed,
  NO_SELECTION,
  selectionAfterClick,
} from "#/lib/chat-manage.ts";
import { chatLabel, chatPreview, groupChats } from "#/lib/chats.ts";
import type { ChatSummary } from "#/lib/chats-api.ts";
import { chatListQuery, chatsApi } from "#/lib/chats-api.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

// The conversations with Handoff, for the sidebar: "New chat", pinned and
// recent chats by day, each with its menu, multi-select and Archived.
// Self-contained: mount it anywhere in the sidebar.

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
  chats: readonly ChatSummary[];
  manager: ChatManager;
  /** A ⌘/Shift-click picked rows instead of opening the chat. */
  onPick: (id: Id<"threads">, event: MouseEvent<HTMLAnchorElement>) => boolean;
  selected: boolean;
  /** Right-click and ⋯ act on the whole selection when it has this row. */
  selection: readonly Id<"threads">[];
}

type ChatManager = ReturnType<typeof useChatManager>;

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

/** The chats a row's menu acts on: the selection when it has the row. */
const targetOf = (
  chat: ChatSummary,
  selection: readonly Id<"threads">[],
  chats: readonly ChatSummary[]
): ChatTarget => {
  if (selection.length > 1 && selection.includes(chat._id)) {
    const picked = chats.filter((each) => selection.includes(each._id));
    return {
      ids: picked.map((each) => each._id),
      working: picked.filter((each) => each.working).length,
    };
  }
  return {
    ids: [chat._id],
    title: chatLabel(chat.title),
    working: chat.working ? 1 : 0,
  };
};

const MENU_TRIGGER =
  "text-fg-3 hover:text-foreground hover:bg-sidebar-accent focus-visible:ring-sidebar-ring absolute top-1/2 right-1 flex size-6 -translate-y-1/2 items-center justify-center rounded-sm opacity-0 outline-none transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 data-[state=open]:opacity-100";

const Row = ({
  active,
  chat,
  chats,
  manager,
  onPick,
  selected,
  selection,
}: ChatRowProps) => {
  const [renaming, setRenaming] = useState(false);
  const label = chatLabel(chat.title);
  const preview = chatPreview(chat.preview);
  const { askArchive, askDelete, setPinned } = manager;

  const target = useMemo(
    () => targetOf(chat, selection, chats),
    [chat, chats, selection]
  );
  const many = target.ids.length > 1;
  const startRename = useCallback(() => setRenaming(true), []);
  const stopRename = useCallback(() => setRenaming(false), []);
  const pin = useCallback(() => {
    setPinned(chat._id, !chat.pinned).catch(() => undefined);
  }, [chat._id, chat.pinned, setPinned]);
  const archive = useCallback(() => askArchive(target), [askArchive, target]);
  const remove = useCallback(() => askDelete(target), [askDelete, target]);
  const click = useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      if (onPick(chat._id, event)) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    [chat._id, onPick]
  );

  if (renaming) {
    return (
      <li>
        <RenameField chat={chat} onDone={stopRename} />
      </li>
    );
  }
  const items = {
    onArchive: archive,
    onDelete: remove,
    onPin: many ? undefined : pin,
    onRename: many ? undefined : startRename,
    pinned: chat.pinned,
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <li
          className="group/row relative"
          data-chat-row
          data-selected={selected ? "" : undefined}
        >
          <Link
            aria-current={active ? "page" : undefined}
            className={cn(
              ROW,
              "pr-8",
              active && "bg-sidebar-accent text-foreground font-medium",
              selected &&
                "bg-brand-soft text-foreground hover:bg-brand-soft ring-brand-line ring-1 ring-inset"
            )}
            // Capture: the desktop shell marks ⌘/Shift-clicks on links
            // handled (no new window), and the Link then ignores them.
            onClickCapture={click}
            params={{ chatId: chat._id }}
            title={preview ? `${label}\n${preview}` : label}
            to="/chat/$chatId"
          >
            {chat.pinned ? (
              <Icon
                aria-label="Pinned"
                className="text-fg-4 size-3.5 shrink-0"
                icon={PinIcon}
              />
            ) : null}
            <span className="min-w-0 flex-1 truncate" dir="auto">
              {label}
            </span>
            {chat.working ? (
              <span
                aria-label="Handoff is replying"
                className="bg-brand size-1.5 shrink-0 animate-pulse rounded-full transition-opacity group-focus-within/row:opacity-0 group-hover/row:opacity-0 motion-reduce:animate-none"
                role="status"
              />
            ) : null}
          </Link>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                aria-label={
                  many
                    ? "Options for the selected chats"
                    : `Options for ${label}`
                }
                className={MENU_TRIGGER}
                type="button"
              >
                <Icon className="size-4" icon={MoreHorizontalIcon} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="min-w-[200px]"
              side="right"
            >
              {many ? (
                <DropdownMenuLabel>
                  {chatCount(target.ids.length)} selected
                </DropdownMenuLabel>
              ) : null}
              <ChatMenuItems
                Item={DropdownMenuItem}
                Separator={DropdownMenuSeparator}
                {...items}
              />
            </DropdownMenuContent>
          </DropdownMenu>
        </li>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ChatMenuItems
          Item={ContextMenuItem}
          Separator={ContextMenuSeparator}
          {...items}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
};

const ChatRow = memo(Row);

/** The bar over the list while chats are picked: Archive, Delete, clear. */
const SelectionBar = ({
  chats,
  manager,
  onClear,
  selection,
}: {
  chats: readonly ChatSummary[];
  manager: ChatManager;
  onClear: () => void;
  selection: readonly Id<"threads">[];
}) => {
  const picked = useMemo(
    () => chats.filter((chat) => selection.includes(chat._id)),
    [chats, selection]
  );
  const target = useMemo<ChatTarget>(
    () => ({
      ids: picked.map((chat) => chat._id),
      working: picked.filter((chat) => chat.working).length,
      ...(picked.length === 1 && picked[0]
        ? { title: chatLabel(picked[0].title) }
        : {}),
    }),
    [picked]
  );
  const { askArchive, askDelete } = manager;
  const archive = useCallback(() => askArchive(target), [askArchive, target]);
  const remove = useCallback(() => askDelete(target), [askDelete, target]);
  return (
    <div
      aria-label="Selected chats"
      className="bg-sidebar border-border animate-in fade-in-0 slide-in-from-top-1 sticky top-0 z-10 mt-1 flex items-center gap-0.5 rounded-lg border p-1 shadow-xs duration-150"
      role="toolbar"
    >
      <span className="text-fg-2 tabular min-w-0 flex-1 truncate px-1.5 text-sm font-medium">
        {picked.length} selected
      </span>
      <Button
        aria-label={`Archive ${chatCount(picked.length)}`}
        onClick={archive}
        size="icon-xs"
        title="Archive"
        variant="ghost"
      >
        <Icon icon={Archive02Icon} />
      </Button>
      <Button
        aria-label={`Delete ${chatCount(picked.length)}`}
        onClick={remove}
        size="icon-xs"
        title="Delete"
        variant="destructive-ghost"
      >
        <Icon icon={Delete02Icon} />
      </Button>
      <Button
        aria-label="Clear selection"
        onClick={onClear}
        size="icon-xs"
        title="Clear selection (Esc)"
        variant="ghost"
      >
        <Icon icon={Cancel01Icon} />
      </Button>
    </div>
  );
};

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

const isMac = () => MAC.test(navigator.userAgent);

/** Clears the selection on Escape, while there is one. */
const useEscapeClears = (active: boolean, clear: () => void) => {
  useEffect(() => {
    if (!active) {
      return;
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        clear();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, clear]);
};

/** Pinned chats first, then the rest by day. */
const sectionsOf = (chats: readonly ChatSummary[], now: number) => {
  const pinned = chats.filter((chat) => chat.pinned);
  const rest = groupChats(
    chats.filter((chat) => !chat.pinned),
    now
  );
  return [
    ...(pinned.length > 0 ? [{ group: "Pinned", items: pinned }] : []),
    ...rest,
  ];
};

/**
 * The sidebar's conversations: "New chat", the pinned chats, then the
 * recent ones by day, and a link to the archived ones. Each row has a ⋯
 * menu (and the same on right click): Rename, Pin, Archive, Delete.
 * ⌘/Ctrl-click and Shift-click pick several to archive or delete at once.
 * Desktop app: the chats sit under one "Chats" label whose day groups are
 * quiet sub-labels, shown only once there is more than one day.
 */
export const ChatList = ({ className }: { className?: string }) => {
  useNewChatShortcut();
  const { data: chats } = useQuery(chatListQuery);
  const params = useParams({ strict: false }) as { chatId?: Id<"threads"> };
  const [now] = useState(() => Date.now());
  const [selection, setSelection] = useState<Selection>(NO_SELECTION);
  const clear = useCallback(() => setSelection(NO_SELECTION), []);
  const manager = useChatManager(clear);
  const groups = useMemo(() => sectionsOf(chats ?? [], now), [chats, now]);
  const order = useMemo(
    () => groups.flatMap(({ items }) => items.map((chat) => chat._id)),
    [groups]
  );
  const listed = keepListed(selection, order);
  if (listed !== selection) {
    setSelection(listed);
  }
  const picked = listed.ids as Id<"threads">[];
  useEscapeClears(picked.length > 0, clear);

  const latest = useRef({ order, openId: params.chatId, selection: listed });
  useEffect(() => {
    latest.current = { order, openId: params.chatId, selection: listed };
  });
  const onPick = useCallback(
    (id: Id<"threads">, event: MouseEvent<HTMLAnchorElement>) => {
      const seen = latest.current;
      const next = selectionAfterClick(
        seen.selection,
        seen.order,
        id,
        {
          toggle: isMac() ? event.metaKey : event.ctrlKey,
          range: event.shiftKey,
        },
        seen.openId
      );
      if (next === null) {
        // A plain click opens the chat and ends the selection.
        if (seen.selection.ids.length > 0) {
          setSelection(NO_SELECTION);
        }
        return false;
      }
      setSelection(next);
      return true;
    },
    []
  );

  const showDays = !IS_DESKTOP || groups.length > 1;
  const hasChats = chats === undefined || chats.length > 0;
  return (
    <nav aria-label="Chats" className={cn("flex flex-col gap-0.5", className)}>
      <NewChatButton />
      {IS_DESKTOP && hasChats ? (
        <h2 className={cn(GROUP_LABEL, "pt-3")}>Chats</h2>
      ) : null}
      {picked.length > 0 && chats ? (
        <SelectionBar
          chats={chats}
          manager={manager}
          onClear={clear}
          selection={picked}
        />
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
          {showDays || group === "Pinned" ? (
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
                chats={chats ?? NO_CHATS}
                key={chat._id}
                manager={manager}
                onPick={onPick}
                selected={picked.includes(chat._id)}
                selection={picked}
              />
            ))}
          </ul>
        </section>
      ))}
      <Link
        activeProps={{ className: "text-foreground bg-sidebar-accent" }}
        className={cn(ROW, "text-fg-3 mt-2 h-7.5 text-sm")}
        to="/chats/archived"
      >
        <Icon className="size-3.5" icon={Archive02Icon} />
        <span className="flex-1">Archived</span>
      </Link>
      {manager.dialogs}
    </nav>
  );
};

const NO_CHATS: readonly ChatSummary[] = [];
