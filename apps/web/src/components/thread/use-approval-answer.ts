import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { OptimisticLocalStore } from "convex/browser";
import { useMutation } from "convex/react";
import { useCallback, useMemo } from "react";
import { toast } from "sonner";
import type { TimelineRow } from "#/lib/threads.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

export interface ApprovalAnswerInput {
  /** Also allow the same action for the rest of the thread. */
  always?: boolean;
  approve: boolean;
}

/** Shows the answer at once in every open timeline and inbox list. */
const applyAnswer = (
  store: OptimisticLocalStore,
  {
    activityId,
    approve,
  }: { activityId: Id<"threadActivities">; approve: boolean }
) => {
  const state = approve ? ("approved" as const) : ("denied" as const);
  const viewerKeys = new Map(
    store
      .getAllQueries(api.threads.get)
      .flatMap(({ value }) =>
        value ? [[value.thread._id, value.viewerKey] as const] : []
      )
  );
  const answered = (
    rows: TimelineRow[] | undefined,
    threadId: Id<"threads">
  ): TimelineRow[] | undefined =>
    rows?.some((row) => row._id === activityId)
      ? rows.map((row) =>
          row._id === activityId && row.type === "approval"
            ? {
                ...row,
                canAlways: false,
                resolvedBy: viewerKeys.get(threadId),
                state,
              }
            : row
        )
      : undefined;
  // Every query that can hold the entry (use-timeline.ts, use-thread-state.ts).
  for (const query of [
    api.threads.timeline,
    api.threads.timelineBefore,
    api.threads.timelineCards,
  ] as (typeof api.threads.timeline)[]) {
    for (const { args, value } of store.getAllQueries(query)) {
      const rows = answered(value, args.threadId);
      if (rows) {
        store.setQuery(query, args, rows);
      }
    }
  }
  for (const { args, value } of store.getAllQueries(api.inbox.list)) {
    if (value?.page.some((item) => item.activityId === activityId)) {
      store.setQuery(api.inbox.list, args, {
        ...value,
        page: value.page.map((item) =>
          item.activityId === activityId && item.detail?.kind === "approval"
            ? { ...item, detail: { ...item.detail, state } }
            : item
        ),
      });
    }
  }
};

/**
 * Answers an approval (or a suggested team note). The card flips at once; a
 * refused answer flips it back and says why.
 */
export const useApprovalAnswer = (activityId: string) => {
  const mutate = useMutation(api.threads.resolveApproval);
  const resolve = useMemo(
    () => mutate.withOptimisticUpdate(applyAnswer),
    [mutate]
  );
  return useCallback(
    ({ always, approve }: ApprovalAnswerInput) => {
      resolve({
        activityId: activityId as Id<"threadActivities">,
        approve,
        ...(always ? { always } : {}),
      }).catch((error: unknown) => {
        toast.error(
          threadErrorMessage(error, "Couldn't save your answer. Try again.")
        );
      });
    },
    [activityId, resolve]
  );
};
