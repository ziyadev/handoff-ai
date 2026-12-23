import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { RecentThread } from "@handoff/backend/convex/navRecent";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { OptimisticLocalStore } from "convex/browser";
import { useMutation } from "convex/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import type { ThreadId } from "#/lib/threads.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

export type { RecentThread } from "@handoff/backend/convex/navRecent";

/** The sidebar's threads, as one live subscription (convex/navRecent.ts). */
export const recentThreadsQuery = convexQuery(api.nav.recentThreads, {});

/** The sidebar's rows under their headings, in the order they are shown. */
export interface RecentSections {
  needsYou: RecentThread[];
  pinned: RecentThread[];
  recent: RecentThread[];
}

export const toSections = (rows: readonly RecentThread[]): RecentSections => ({
  needsYou: rows.filter((row) => row.needsYou),
  pinned: rows.filter((row) => row.pinned && !row.needsYou),
  recent: rows.filter((row) => !(row.pinned || row.needsYou)),
});

export const flattenSections = (sections: RecentSections): RecentThread[] => [
  ...sections.needsYou,
  ...sections.pinned,
  ...sections.recent,
];

/** `sections` with each row's newest data, leaving every row where it is. */
export const refreshSections = (
  sections: RecentSections,
  rows: readonly RecentThread[]
): RecentSections => {
  const newest = new Map(rows.map((row) => [row._id, row]));
  const refresh = (list: RecentThread[]) =>
    list.map((row) => newest.get(row._id) ?? row);
  return {
    needsYou: refresh(sections.needsYou),
    pinned: refresh(sections.pinned),
    recent: refresh(sections.recent),
  };
};

/**
 * The key `step` rows after `activeKey`: the first row when the open page
 * isn't in the list, undefined past either end.
 */
export const steppedKey = (
  keys: readonly string[],
  activeKey: string | null,
  step: number
): string | undefined => {
  const at = activeKey === null ? -1 : keys.indexOf(activeKey);
  return at === -1 ? keys[0] : keys[at + step];
};

const showPin = (
  store: OptimisticLocalStore,
  { threadId, pinned }: { pinned: boolean; threadId: ThreadId }
) => {
  const rows = store.getQuery(api.nav.recentThreads, {});
  if (rows) {
    store.setQuery(
      api.nav.recentThreads,
      {},
      rows.map((row) => (row._id === threadId ? { ...row, pinned } : row))
    );
  }
};

/** Pins or unpins a thread in the viewer's sidebar; shows at once. */
export const useSetPinned = () => {
  const mutate = useMutation(api.nav.setPinned);
  const setPinned = useMemo(
    () => mutate.withOptimisticUpdate(showPin),
    [mutate]
  );
  return useCallback(
    async (threadId: ThreadId, pinned: boolean) => {
      try {
        await setPinned({ threadId, pinned });
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't change the pin"));
      }
    },
    [setPinned]
  );
};

const SEARCH_DELAY_MS = 120;

/** Threads whose title matches `text`, from the whole workspace. */
export const useThreadSearch = (text: string) => {
  const [settled, setSettled] = useState("");
  const search = text.trim();
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(search), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [search]);
  const { data } = useQuery({
    ...convexQuery(
      api.nav.searchThreads,
      settled && search ? { text: settled } : "skip"
    ),
    placeholderData: keepPreviousData,
  });
  return search ? data : undefined;
};
