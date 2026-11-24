import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { OptimisticLocalStore } from "convex/browser";
import { useMutation } from "convex/react";
import { useCallback } from "react";
import { toast } from "sonner";
import type { BoardCard } from "#/components/threads/board/board-model.ts";
import {
  cardFitsArgs,
  insertCard,
} from "#/components/threads/board/board-model.ts";
import type { ThreadPriority } from "#/components/threads/priority.tsx";
import type { ThreadStatus } from "#/lib/thread-types.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

// Status and priority writes shared by the board, the list and the thread
// header. Both are optimistic: every cached board column, the thread list and
// the open thread show the change at once; a failure rolls it back.

type ThreadId = Id<"threads">;

const findCard = (
  store: OptimisticLocalStore,
  threadId: ThreadId
): BoardCard | undefined => {
  for (const { value } of store.getAllQueries(api.threadBoard.column)) {
    const card = value?.cards.find((item) => item._id === threadId);
    if (card) {
      return card;
    }
  }
};

/** Re-places one card in every cached column (or drops it where it no longer fits). */
const placeCard = (
  store: OptimisticLocalStore,
  threadId: ThreadId,
  next: BoardCard
) => {
  for (const { args, value } of store.getAllQueries(api.threadBoard.column)) {
    if (!value) {
      continue;
    }
    const rest = value.cards.filter((item) => item._id !== threadId);
    if (cardFitsArgs(next, args)) {
      store.setQuery(api.threadBoard.column, args, {
        ...value,
        cards: insertCard(rest, next, args.sort),
      });
    } else if (rest.length !== value.cards.length) {
      store.setQuery(api.threadBoard.column, args, { ...value, cards: rest });
    }
  }
};

const patchListAndDetail = (
  store: OptimisticLocalStore,
  threadId: ThreadId,
  patch: {
    priority?: ThreadPriority;
    /** `null` clears the scheduled start. */
    scheduledStartAt?: number | null;
    status?: ThreadStatus;
  }
) => {
  const { scheduledStartAt, ...rest } = patch;
  const rowPatch =
    scheduledStartAt === undefined
      ? rest
      : { ...rest, scheduledStartAt: scheduledStartAt ?? undefined };
  for (const { args, value } of store.getAllQueries(api.threads.list)) {
    if (value?.some((row) => row._id === threadId)) {
      store.setQuery(
        api.threads.list,
        args,
        value.map((row) =>
          row._id === threadId ? { ...row, ...rowPatch } : row
        )
      );
    }
  }
  for (const { args, value } of store.getAllQueries(api.threads.get)) {
    if (value?.thread._id !== threadId) {
      continue;
    }
    const thread = { ...value.thread };
    if (patch.status) {
      thread.status = patch.status;
    }
    if (patch.priority) {
      thread.priority = patch.priority === "none" ? undefined : patch.priority;
    }
    if (scheduledStartAt !== undefined) {
      thread.scheduledStartAt = scheduledStartAt ?? undefined;
    }
    store.setQuery(api.threads.get, args, { ...value, thread });
  }
};

/** `api.threads.setStatus`, optimistic; toasts the backend's message on failure. */
export const useSetThreadStatus = () => {
  const mutate = useMutation(api.threads.setStatus).withOptimisticUpdate(
    (store, { threadId, status }) => {
      const card = findCard(store, threadId);
      // Leaving backlog clears the scheduled start on the server too.
      const clearsSchedule = status !== "backlog";
      if (card) {
        placeCard(store, threadId, {
          ...card,
          status,
          updatedAt: Date.now(),
          scheduledStartAt: clearsSchedule ? undefined : card.scheduledStartAt,
        });
      }
      patchListAndDetail(store, threadId, {
        status,
        scheduledStartAt: clearsSchedule ? null : undefined,
      });
    }
  );
  return useCallback(
    async (threadId: ThreadId, status: ThreadStatus): Promise<boolean> => {
      try {
        await mutate({ threadId, status });
        return true;
      } catch (error) {
        toast.error(
          threadErrorMessage(error, "Couldn't move the thread. Try again.")
        );
        return false;
      }
    },
    [mutate]
  );
};

/** `api.threads.setPriority`, optimistic; toasts the backend's message on failure. */
export const useSetThreadPriority = () => {
  const mutate = useMutation(api.threads.setPriority).withOptimisticUpdate(
    (store, { threadId, priority }) => {
      const card = findCard(store, threadId);
      if (card) {
        placeCard(store, threadId, { ...card, priority });
      }
      patchListAndDetail(store, threadId, { priority });
    }
  );
  return useCallback(
    (threadId: ThreadId, priority: ThreadPriority) => {
      mutate({ threadId, priority }).catch((error: unknown) => {
        toast.error(
          threadErrorMessage(error, "Couldn't change the priority. Try again.")
        );
      });
    },
    [mutate]
  );
};

/**
 * `api.threads.scheduleStart` / `clearScheduledStart`, optimistic: the badge
 * shows (or goes) at once; a failure rolls back and toasts the backend's
 * message. Both resolve `true` on success.
 */
export const useScheduleThreadStart = () => {
  const scheduleMutation = useMutation(
    api.threads.scheduleStart
  ).withOptimisticUpdate((store, { threadId, at }) => {
    const card = findCard(store, threadId);
    if (card) {
      placeCard(store, threadId, { ...card, scheduledStartAt: at });
    }
    patchListAndDetail(store, threadId, { scheduledStartAt: at });
  });
  const clearMutation = useMutation(
    api.threads.clearScheduledStart
  ).withOptimisticUpdate((store, { threadId }) => {
    const card = findCard(store, threadId);
    if (card) {
      placeCard(store, threadId, { ...card, scheduledStartAt: undefined });
    }
    patchListAndDetail(store, threadId, { scheduledStartAt: null });
  });
  const schedule = useCallback(
    async (threadId: ThreadId, at: number): Promise<boolean> => {
      try {
        await scheduleMutation({ threadId, at });
        return true;
      } catch (error) {
        toast.error(
          threadErrorMessage(error, "Couldn't schedule the start. Try again.")
        );
        return false;
      }
    },
    [scheduleMutation]
  );
  const clear = useCallback(
    async (threadId: ThreadId): Promise<boolean> => {
      try {
        await clearMutation({ threadId });
        return true;
      } catch (error) {
        toast.error(
          threadErrorMessage(error, "Couldn't cancel the schedule. Try again.")
        );
        return false;
      }
    },
    [clearMutation]
  );
  return { schedule, clear };
};
