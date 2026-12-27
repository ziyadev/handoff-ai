import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { RecentThread } from "@handoff/backend/convex/navRecent";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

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
