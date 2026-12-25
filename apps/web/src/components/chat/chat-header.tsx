import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  Delete02Icon,
  Folder01Icon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  PlusSignIcon,
  Task01Icon,
} from "@hugeicons/core-free-icons";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import type { ChangeEvent, KeyboardEvent } from "react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { useModKey } from "#/components/chat/chat-list.tsx";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import { chatLabel } from "#/lib/chats.ts";
import { chatsApi } from "#/lib/chats-api.ts";
import { useAskOrRun } from "#/lib/confirm-delete.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

const TITLE_MAX = 120;

const GHOST =
  "text-fg-2 hover:bg-surface-2 hover:text-foreground focus-visible:ring-ring flex h-7.5 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm font-medium transition-colors outline-none focus-visible:ring-2";

const TitleField = ({
  chatId,
  onDone,
  title,
}: {
  chatId: Id<"threads">;
  onDone: () => void;
  title: string;
}) => {
  const rename = useMutation(chatsApi.rename);
  const [value, setValue] = useState(title);
  const save = useCallback(async () => {
    const next = value.trim();
    onDone();
    if (!next || next === title) {
      return;
    }
    try {
      await rename({ chatId, title: next });
    } catch (error) {
      toast.error(threadErrorMessage(error, "Couldn't rename the chat."));
    }
  }, [chatId, onDone, rename, title, value]);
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
  const onBlur = useCallback(() => {
    save().catch(() => undefined);
  }, [save]);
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
      className="bg-background border-border-strong focus-visible:ring-ring h-7.5 w-full max-w-[420px] min-w-0 rounded-md border px-2 text-base font-medium outline-none focus-visible:ring-2"
      maxLength={TITLE_MAX}
      onBlur={onBlur}
      onChange={change}
      onKeyDown={onKeyDown}
      ref={selectAll}
      value={value}
    />
  );
};

interface ChatHeaderProps {
  chatId?: Id<"threads">;
  /** The folder the chat looks at, by name. */
  folder?: string;
  /** Tasks this chat started. */
  taskCount: number;
  /** Undefined while the chat loads. */
  title?: string;
}

/**
 * Over the conversation, with no rule under it: the chat's name (click to
 * rename; a new name fades in), its folder and tasks, New chat and a menu.
 * The conversation's scroller fades it in once the messages move under it.
 */
export const ChatHeader = ({
  chatId,
  folder,
  taskCount,
  title,
}: ChatHeaderProps) => {
  const navigate = useNavigate();
  const mod = useModKey();
  const remove = useMutation(chatsApi.remove);
  const [renaming, setRenaming] = useState(false);
  const [asking, setAsking] = useState(false);
  const label = title === undefined ? "" : chatLabel(title);
  const startRename = useCallback(() => setRenaming(true), []);
  const stopRename = useCallback(() => setRenaming(false), []);
  const doRemove = useCallback(async () => {
    if (!chatId) {
      return;
    }
    try {
      await remove({ chatId });
      await navigate({ to: "/dashboard" });
    } catch (error) {
      toast.error(threadErrorMessage(error, "Couldn't delete the chat."));
    }
  }, [chatId, navigate, remove]);
  const ask = useCallback(() => setAsking(true), []);
  const askOrRemove = useAskOrRun(ask, doRemove);

  let heading = (
    <h1 className="min-w-0">
      <button
        className="hover:bg-surface-2 focus-visible:ring-ring flex h-7.5 max-w-full min-w-0 items-center rounded-md px-2 text-base font-medium transition-colors outline-none focus-visible:ring-2"
        disabled={!chatId}
        onClick={startRename}
        title="Rename"
        type="button"
      >
        <span
          className="animate-in fade-in-0 slide-in-from-bottom-0.5 truncate duration-300"
          key={label}
        >
          {label}
        </span>
      </button>
    </h1>
  );
  if (renaming && chatId && title !== undefined) {
    heading = <TitleField chatId={chatId} onDone={stopRename} title={title} />;
  }

  return (
    <header
      className="relative flex h-13 items-center gap-1 px-3"
      data-tauri-drag-region
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-200 group-data-[scrolled]/head:opacity-100"
      >
        <span className="bg-background/92 absolute inset-0 backdrop-blur-md" />
        <span className="from-background/92 absolute inset-x-0 top-full h-6 bg-gradient-to-b to-transparent" />
      </span>
      <div className="relative flex min-w-0 flex-1 items-center gap-1">
        {heading}
        {folder ? (
          <span className="text-fg-3 bg-surface-2/70 rounded-pill flex h-6 min-w-0 shrink items-center gap-1 px-2 text-xs max-sm:hidden">
            <Icon className="size-3.5 shrink-0" icon={Folder01Icon} />
            <span className="truncate">{folder}</span>
          </span>
        ) : null}
        {taskCount > 0 ? (
          <span className="text-fg-3 bg-surface-2/70 rounded-pill flex h-6 shrink-0 items-center gap-1 px-2 text-xs tabular-nums max-sm:hidden">
            <Icon className="size-3.5" icon={Task01Icon} />
            {taskCount === 1 ? "1 task" : `${taskCount} tasks`}
          </span>
        ) : null}
      </div>
      <div className="relative flex shrink-0 items-center gap-0.5">
        <Link className={GHOST} title="New chat" to="/dashboard">
          <Icon className="size-4" icon={PlusSignIcon} />
          <span className="max-sm:hidden">New chat</span>
          <Kbd className="ml-0.5 max-[900px]:hidden">{`${mod} N`}</Kbd>
        </Link>
        {chatId ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button aria-label="Chat options" className={GHOST} type="button">
                <Icon className="size-4" icon={MoreHorizontalIcon} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={startRename}>
                <Icon icon={PencilEdit02Icon} />
                Rename
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-red data-[highlighted]:text-red [&_svg]:text-red"
                onSelect={askOrRemove}
              >
                <Icon icon={Delete02Icon} />
                Delete chat
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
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
    </header>
  );
};
