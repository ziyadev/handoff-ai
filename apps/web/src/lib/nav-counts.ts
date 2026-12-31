import { convexQuery } from "@convex-dev/react-query";
import type { NavCounts } from "@handoff/backend/convex/nav";
import { useQuery } from "@tanstack/react-query";
import type { FunctionReference } from "convex/server";
import { makeFunctionReference } from "convex/server";

export type { NavCounts } from "@handoff/backend/convex/nav";

// `api.nav.counts`, by name: it type-checks before the generated api lists it.
const counts: FunctionReference<
  "query",
  "public",
  Record<string, never>,
  NavCounts
> = makeFunctionReference("nav:counts");

/** Every badge in the navigation, as one live subscription. */
export const navCountsQuery = convexQuery(counts, {});

/** The navigation's counts; undefined while loading or signed out. */
export const useNavCounts = (): NavCounts | undefined =>
  useQuery(navCountsQuery).data;

/**
 * The Settings dot (`needsReconnect`): an AI account's sign-in stopped
 * working. Settings > AI accounts shows that account as "Needs sign-in".
 */
export const SIGN_IN_ATTENTION = "An AI account needs you to sign in again";

export interface InboxBadge {
  /** `needsYou`: loud pill; `count`: quiet number. */
  kind: "count" | "needsYou";
  value: number;
}

/**
 * The Inbox row's badge: what waits on you (open asks and approvals, the
 * same set as Home's "Needs you") as a pill; else unread rows, quietly;
 * else nothing.
 */
export const inboxBadgeOf = (
  nav: Pick<NavCounts, "inboxUnread" | "needsYou">
): InboxBadge | undefined => {
  if (nav.needsYou > 0) {
    return { kind: "needsYou", value: nav.needsYou };
  }
  return nav.inboxUnread > 0
    ? { kind: "count", value: nav.inboxUnread }
    : undefined;
};
