import { useSuspenseQueries } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Suspense } from "react";
import { PagePending } from "#/components/page-pending.tsx";
import type { PageQuery } from "#/lib/route-data.ts";
import { liveOptions } from "#/lib/route-data.ts";

interface PageDataProps {
  children: ReactNode;
  /** The page's own skeleton; the shared one otherwise. */
  fallback?: ReactNode;
  /** What the page reads. Pass the same queries its loader prefetches. */
  queries: readonly PageQuery[];
}

const Loaded = ({ children, queries }: Omit<PageDataProps, "fallback">) => {
  useSuspenseQueries({ queries: queries.map(liveOptions) });
  return children;
};

/**
 * Holds a page under a skeleton until its queries are in, so nothing inside
 * renders half loaded: no permission flash, no "not found" before the answer.
 * The route itself opens at once. A failed query reaches the route's error
 * component.
 */
export const PageData = ({
  children,
  fallback = <PagePending />,
  queries,
}: PageDataProps) => (
  <Suspense fallback={fallback}>
    <Loaded queries={queries}>{children}</Loaded>
  </Suspense>
);
