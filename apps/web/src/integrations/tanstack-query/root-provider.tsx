import { ConvexQueryClient } from "@convex-dev/react-query";
import { QueryClient } from "@tanstack/react-query";
import { convexUrl } from "#/lib/convex.ts";

// Per docs.convex.dev/quickstart/tanstack-start: one ConvexQueryClient feeds
// TanStack Query's queryKeyHashFn/queryFn. Created per router (per request on
// the server). When VITE_CONVEX_URL is missing we skip Convex entirely so the
// app still renders a "backend not configured" state instead of crashing.
export function getContext() {
  const convexQueryClient = convexUrl
    ? new ConvexQueryClient(convexUrl)
    : undefined;

  const queryClient: QueryClient = new QueryClient({
    defaultOptions: {
      queries: convexQueryClient
        ? {
            queryKeyHashFn: convexQueryClient.hashFn(),
            queryFn: convexQueryClient.queryFn(),
          }
        : {},
    },
  });
  convexQueryClient?.connect(queryClient);

  return {
    queryClient,
    convexQueryClient,
  };
}
