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
