import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useQuery } from "@tanstack/react-query";
import { useMutation } from "convex/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { InboxFilter, InboxItemId, InboxView } from "#/lib/inbox.ts";
import { inboxCountsQuery, useInboxFeed } from "#/lib/inbox.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

// The /inbox page state: one live, paginated filter of the viewer's inbox,
// the selected row and the actions on a row. Opening a row marks it read only
// once you move off it, so it doesn't vanish from the open view mid-read.

export const useInbox = (
  filter: InboxFilter,
  onFilterChange: (filter: InboxFilter) => void
) => {
  const [selectedId, setSelectedId] = useState<InboxItemId | null>(null);
  const feed = useInboxFeed(filter);
  const { data: counts } = useQuery(inboxCountsQuery);

  const markReadMutation = useMutation(api.inbox.markRead);
  const markUnreadMutation = useMutation(api.inbox.markUnread);
  const markAllReadMutation = useMutation(api.inbox.markAllRead);
  const archiveMutation = useMutation(api.inbox.archive);
  const unarchiveMutation = useMutation(api.inbox.unarchive);
  const resolveApproval = useMutation(api.threads.resolveApproval);
  const sendMessage = useMutation(api.threads.sendMessage);

  const items = feed.results;
  const selected = useMemo(
    () => items.find((item) => item._id === selectedId) ?? null,
    [items, selectedId]
  );

  const readLater = useRef<InboxView | null>(null);
  const flushRead = useCallback(() => {
    const item = readLater.current;
    readLater.current = null;
    if (item && item.readAt === undefined && item.archivedAt === undefined) {
      markReadMutation({ id: item._id }).catch(() => {
        // Read state is best effort; the row stays unread.
      });
    }
  }, [markReadMutation]);

  // Leaving the page counts as moving off the row.
  useEffect(() => flushRead, [flushRead]);

  const changeFilter = useCallback(
    (next: InboxFilter) => {
      flushRead();
      onFilterChange(next);
      setSelectedId(null);
    },
    [flushRead, onFilterChange]
  );

  const select = useCallback(
    (item: InboxView) => {
      flushRead();
      setSelectedId(item._id);
      readLater.current = item;
    },
    [flushRead]
  );

  const markUnread = useCallback(
    async (item: InboxView) => {
      try {
        await markUnreadMutation({ id: item._id });
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't mark it unread."));
      }
    },
    [markUnreadMutation]
  );

  const markAllRead = useCallback(async () => {
    try {
      const { remaining } = await markAllReadMutation({});
      if (remaining) {
        await markAllReadMutation({});
      }
    } catch (error) {
      toast.error(threadErrorMessage(error, "Couldn't mark everything read."));
    }
  }, [markAllReadMutation]);

  const unarchive = useCallback(
    async (item: InboxView) => {
      try {
        await unarchiveMutation({ id: item._id });
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't restore it."));
      }
    },
    [unarchiveMutation]
  );

  const archive = useCallback(
    async (item: InboxView) => {
      try {
        await archiveMutation({ id: item._id });
        setSelectedId((current) => (current === item._id ? null : current));
        toast("Archived", {
          action: { label: "Undo", onClick: () => unarchive(item) },
        });
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't archive it."));
      }
    },
    [archiveMutation, unarchive]
  );

  const answer = useCallback(
    async (activityId: Id<"threadActivities">, approve: boolean) => {
      try {
        await resolveApproval({ activityId, approve });
        return true;
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't answer the approval."));
        return false;
      }
    },
    [resolveApproval]
  );

  const reply = useCallback(
    async (item: InboxView, body: string) => {
      const { thread } = item;
      if (!thread) {
        return false;
      }
      try {
        await sendMessage({ threadId: thread._id, body });
        toast.success(`Replied in ${thread.key}`);
        return true;
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't send the reply."));
        return false;
      }
    },
    [sendMessage]
  );

  return {
    filter,
    changeFilter,
    items,
    status: feed.status,
    loadMore: feed.loadMore,
    counts,
    selected,
    select,
    markUnread,
    markAllRead,
    archive,
    unarchive,
    answer,
    reply,
  };
};

export type InboxController = ReturnType<typeof useInbox>;
