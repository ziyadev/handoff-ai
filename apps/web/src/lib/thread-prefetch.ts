import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { QueryClient } from "@tanstack/react-query";
import type { FunctionReturnType } from "convex/server";
import { prefetchOnClient } from "#/lib/route-data.ts";
import { orchestratorsQuery } from "#/lib/team.ts";
import type { ThreadId } from "#/lib/threads.ts";
import {
  orchestratorModelsQuery,
  threadByKeyQuery,
  threadCardsQuery,
  threadLinksQuery,
  threadListQuery,
  threadLiveQuery,
  threadSessionsQuery,
  threadTimelineQuery,
} from "#/lib/threads.ts";
import { membersQuery } from "#/lib/workspace.ts";

const cachedThreadId = (
  queryClient: QueryClient,
  key: string
): ThreadId | undefined =>
  queryClient
    .getQueryData<FunctionReturnType<typeof api.threads.list>>(
      threadListQuery.queryKey
    )
    ?.find((thread) => thread.key === key)?._id;

/**
 * Starts a thread page's queries together (use-thread-state.ts reads them).
 * The timeline and the rest need the thread's id: a list that already shows
 * the thread has it, otherwise they follow `threads.get`. Hovering a link
 * (`hover`) loads only the thread and its timeline, since each query stays
 * subscribed for a while.
 */
export const prefetchThread = (
  queryClient: QueryClient,
  key: string,
  { hover }: { hover: boolean }
): void => {
  if (typeof document === "undefined") {
    return;
  }
  const loadById = (threadId: ThreadId) => {
    prefetchOnClient(queryClient, threadTimelineQuery(threadId));
    if (!hover) {
      prefetchOnClient(
        queryClient,
        threadCardsQuery(threadId),
        threadLinksQuery(threadId),
        threadLiveQuery(threadId),
        threadSessionsQuery(threadId),
        convexQuery(api.threadTodos.list, { threadId }),
        convexQuery(api.sessionTodos.listForThread, { threadId })
      );
    }
  };
  const byKey = threadByKeyQuery(key);
  const known = cachedThreadId(queryClient, key);
  if (known) {
    prefetchOnClient(queryClient, byKey);
    loadById(known);
  } else {
    queryClient
      .query(byKey)
      .then((bundle) => {
        if (bundle) {
          loadById(bundle.thread._id);
        }
      })
      .catch(() => undefined);
  }
  if (!hover) {
    prefetchOnClient(
      queryClient,
      membersQuery,
      orchestratorsQuery,
      orchestratorModelsQuery
    );
  }
};
