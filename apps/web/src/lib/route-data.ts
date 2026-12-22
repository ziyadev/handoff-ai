import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { useEffect } from "react";
import { SITE_NAME } from "#/lib/seo.ts";

// How route loaders start their data. Loaders never hold a click for it: the
// page opens at once and its queries (live Convex subscriptions) fill it in.
//
// - `prefetch`: a page wrapped in <PageData> (page-data.tsx) waits for its
//   queries under its own skeleton, on the server too (streamed).
// - `preload`: a page that reads with plain `useQuery` and shows its own
//   loading states. The server waits, so its HTML matches the first client
//   render; the browser doesn't.
// - `prefetchOnClient`: a page whose data is never server-rendered.

/** A `convexQuery()` result, whatever it returns. */
export interface PageQuery {
  queryKey: QueryKey;
}

/** Convex pushes every change, so cached data is never stale. */
export const liveOptions = ({ queryKey }: PageQuery) => ({
  queryKey,
  staleTime: Number.POSITIVE_INFINITY,
});

const isServer = typeof document === "undefined";

/** Waits for `queries` side by side; never rejects (the page shows the error). */
export const settle = (
  queryClient: QueryClient,
  ...queries: readonly PageQuery[]
) =>
  Promise.allSettled(
    queries.map((query) => queryClient.query(liveOptions(query)))
  );

/** Starts loading `queries` without waiting. */
export const prefetch = (
  queryClient: QueryClient,
  ...queries: readonly PageQuery[]
): void => {
  settle(queryClient, ...queries);
};

/** Waits for `queries` on the server only; await the result in the loader. */
export const preload = async (
  queryClient: QueryClient,
  ...queries: readonly PageQuery[]
): Promise<void> => {
  const loaded = settle(queryClient, ...queries);
  if (isServer) {
    await loaded;
  }
};

/** Starts loading `queries` in the browser; does nothing on the server. */
export const prefetchOnClient = (
  queryClient: QueryClient,
  ...queries: readonly PageQuery[]
): void => {
  if (!isServer) {
    settle(queryClient, ...queries);
  }
};

/**
 * Names the browser tab once a detail page's data is in. The route's `head`
 * covers a cached name; its loader doesn't wait for one.
 */
export const usePageTitle = (name: string | undefined) => {
  useEffect(() => {
    if (name) {
      document.title = `${name} · ${SITE_NAME}`;
    }
  }, [name]);
};
