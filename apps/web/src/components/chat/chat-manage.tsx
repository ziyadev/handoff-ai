import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  Archive02Icon,
  ArchiveRestoreIcon,
  Delete02Icon,
  PencilEdit02Icon,
  PinIcon,
  PinOffIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import type { ComponentType, ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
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
import { buttonVariants } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  archivedToast,
  chatCount,
  deletedToast,
  removalLines,
} from "#/lib/chat-manage.ts";
import { chatsApi, removalPreviewQuery } from "#/lib/chats-api.ts";
import { useConfirmDelete } from "#/lib/confirm-delete.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

// Managing chats: pin, rename, archive (with Undo) and delete (asked first,
// saying what goes), for one chat or a selection. Shared by the sidebar's
// rows and selection bar, the chat's header menu and the Archived page.

type ChatId = Id<"threads">;

/** The chats an action is for, and the title when it's one. */
export interface ChatTarget {
  ids: readonly ChatId[];
  title?: string;
  /** How many of them Handoff is replying in right now. */
  working?: number;
}

const useOpenChatId = (): ChatId | undefined =>
  (useParams({ strict: false }) as { chatId?: ChatId }).chatId;

/** The mutations with their toasts; leaves an open chat that goes away. */
export const useChatActions = () => {
  const navigate = useNavigate();
  const openId = useOpenChatId();
  const archiveMutation = useMutation(chatsApi.archive);
  const restoreMutation = useMutation(chatsApi.restore);
  const removeMutation = useMutation(chatsApi.removeMany);
  const pinMutation = useMutation(chatsApi.setPinned);

  const leaveIfOpen = useCallback(
    async (ids: readonly ChatId[]) => {
      if (openId && ids.includes(openId)) {
        await navigate({ to: "/dashboard" });
        return openId;
      }
      return null;
    },
    [navigate, openId]
  );

  const restore = useCallback(
    async (target: ChatTarget, reopen?: ChatId | null) => {
      try {
        await restoreMutation({ chatIds: [...target.ids] });
        if (reopen) {
          await navigate({ to: "/chat/$chatId", params: { chatId: reopen } });
        }
        return true;
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't restore it."));
        return false;
      }
    },
    [navigate, restoreMutation]
  );

  const archive = useCallback(
    async (target: ChatTarget) => {
      try {
        await archiveMutation({ chatIds: [...target.ids] });
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't archive it."));
        return false;
      }
      const left = await leaveIfOpen(target.ids);
      toast(archivedToast(target.ids.length, target.title), {
        description: "Find it under Archived in the sidebar.",
        action: {
          label: "Undo",
          onClick: () => {
            restore(target, left).catch(() => undefined);
          },
        },
      });
      return true;
    },
    [archiveMutation, leaveIfOpen, restore]
  );

  const remove = useCallback(
    async (target: ChatTarget) => {
      try {
        await removeMutation({ chatIds: [...target.ids] });
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't delete it."));
        return false;
      }
      await leaveIfOpen(target.ids);
      toast(deletedToast(target.ids.length, target.title));
      return true;
    },
    [leaveIfOpen, removeMutation]
  );

  const setPinned = useCallback(
    async (chatId: ChatId, pinned: boolean) => {
      try {
        await pinMutation({ chatId, pinned });
      } catch (error) {
        toast.error(
          threadErrorMessage(
            error,
            pinned ? "Couldn't pin it." : "Couldn't unpin it."
          )
        );
      }
    },
    [pinMutation]
  );

  return { archive, remove, restore, setPinned };
};

const DeleteChatsDialog = ({
  onDone,
  onOpenChange,
  remove,
  target,
}: {
  onDone?: () => void;
  onOpenChange: (open: boolean) => void;
  remove: (target: ChatTarget) => Promise<boolean>;
  target: ChatTarget | null;
}) => {
  const { data: preview } = useQuery(removalPreviewQuery(target?.ids ?? []));
  const count = target?.ids.length ?? 0;
  const lines = removalLines(preview, { count, title: target?.title });
  const confirm = useCallback(() => {
    if (!target) {
      return;
    }
    remove(target)
      .then((done) => {
        if (done) {
          onDone?.();
        }
      })
      .catch(() => undefined);
  }, [onDone, remove, target]);
  return (
    <AlertDialog onOpenChange={onOpenChange} open={target !== null}>
      <AlertDialogContent data-testid="delete-chats-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {count === 1 ? "Delete this chat?" : `Delete ${chatCount(count)}?`}
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-2">
              <p>{lines.goes}</p>
              {lines.stops ? (
                <p className="text-amber font-medium">{lines.stops}</p>
              ) : null}
              <p>{lines.stays}</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={confirm}>
            {count === 1 ? "Delete chat" : `Delete ${chatCount(count)}`}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

const ArchiveRunningDialog = ({
  archive,
  onDone,
  onOpenChange,
  target,
}: {
  archive: (target: ChatTarget) => Promise<boolean>;
  onDone?: () => void;
  onOpenChange: (open: boolean) => void;
  target: ChatTarget | null;
}) => {
  const count = target?.ids.length ?? 0;
  const confirm = useCallback(() => {
    if (!target) {
      return;
    }
    archive(target)
      .then((done) => {
        if (done) {
          onDone?.();
        }
      })
      .catch(() => undefined);
  }, [archive, onDone, target]);
  const where =
    count === 1 ? "this chat" : `${target?.working ?? 0} of these chats`;
  return (
    <AlertDialog onOpenChange={onOpenChange} open={target !== null}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Handoff is still replying</AlertDialogTitle>
          <AlertDialogDescription>
            Archiving {where} stops the reply where it is. Everything said so
            far is kept, and tasks it started keep running.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it running</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: "default" })}
            onClick={confirm}
          >
            Stop and archive
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

/**
 * Archive and delete with their questions: `askArchive` archives at once
 * unless Handoff is replying in one of the chats, `askDelete` always asks
 * (unless confirmations are off in Preferences). Render `dialogs` once.
 * `onDone` runs after either one went through (clears a selection).
 */
export const useChatManager = (onDone?: () => void) => {
  const actions = useChatActions();
  const confirmDelete = useConfirmDelete();
  const [deleting, setDeleting] = useState<ChatTarget | null>(null);
  const [archiving, setArchiving] = useState<ChatTarget | null>(null);
  const { archive, remove } = actions;

  const askArchive = useCallback(
    (target: ChatTarget) => {
      if ((target.working ?? 0) > 0) {
        setArchiving(target);
        return;
      }
      archive(target)
        .then((done) => {
          if (done) {
            onDone?.();
          }
        })
        .catch(() => undefined);
    },
    [archive, onDone]
  );

  const askDelete = useCallback(
    (target: ChatTarget) => {
      if (confirmDelete) {
        setDeleting(target);
        return;
      }
      remove(target)
        .then((done) => {
          if (done) {
            onDone?.();
          }
        })
        .catch(() => undefined);
    },
    [confirmDelete, onDone, remove]
  );

  const closeDelete = useCallback((open: boolean) => {
    if (!open) {
      setDeleting(null);
    }
  }, []);
  const closeArchive = useCallback((open: boolean) => {
    if (!open) {
      setArchiving(null);
    }
  }, []);

  const dialogs = (
    <>
      <DeleteChatsDialog
        onDone={onDone}
        onOpenChange={closeDelete}
        remove={remove}
        target={deleting}
      />
      <ArchiveRunningDialog
        archive={archive}
        onDone={onDone}
        onOpenChange={closeArchive}
        target={archiving}
      />
    </>
  );

  return { ...actions, askArchive, askDelete, dialogs };
};

/** A menu item component: DropdownMenuItem or ContextMenuItem. */
type MenuItem = ComponentType<{
  children: ReactNode;
  className?: string;
  onSelect?: (event: Event) => void;
}>;

const DESTRUCTIVE = "text-red data-[highlighted]:text-red [&_svg]:!text-red";

/**
 * One chat's actions, for its ⋯ menu and its right-click menu (pass the
 * item and separator of either). Archived chats offer Restore instead of
 * Pin and Archive.
 */
export const ChatMenuItems = ({
  archived = false,
  Item,
  onArchive,
  onDelete,
  onPin,
  onRename,
  onRestore,
  pinned = false,
  Separator,
}: {
  archived?: boolean;
  Item: MenuItem;
  onArchive?: () => void;
  onDelete: () => void;
  onPin?: () => void;
  onRename?: () => void;
  onRestore?: () => void;
  pinned?: boolean;
  Separator: ComponentType;
}) => {
  const pin = useMemo(
    () =>
      pinned
        ? { icon: PinOffIcon, label: "Unpin" }
        : { icon: PinIcon, label: "Pin" },
    [pinned]
  );
  return (
    <>
      {onRename ? (
        <Item onSelect={onRename}>
          <Icon icon={PencilEdit02Icon} />
          Rename
        </Item>
      ) : null}
      {!archived && onPin ? (
        <Item onSelect={onPin}>
          <Icon icon={pin.icon} />
          {pin.label}
        </Item>
      ) : null}
      {!archived && onArchive ? (
        <Item onSelect={onArchive}>
          <Icon icon={Archive02Icon} />
          Archive
        </Item>
      ) : null}
      {archived && onRestore ? (
        <Item onSelect={onRestore}>
          <Icon icon={ArchiveRestoreIcon} />
          Restore
        </Item>
      ) : null}
      <Separator />
      <Item className={DESTRUCTIVE} onSelect={onDelete}>
        <Icon icon={Delete02Icon} />
        Delete
      </Item>
    </>
  );
};
