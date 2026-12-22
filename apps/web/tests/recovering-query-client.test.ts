import { expect, test } from "bun:test";
import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { QueryClient } from "@tanstack/react-query";
import type { Watch } from "convex/react";
import { RecoveringConvexQueryClient } from "../src/integrations/tanstack-query/recovering-query-client";

test("a query whose first result was an error takes the next good one", () => {
  const convex = new RecoveringConvexQueryClient("http://127.0.0.1:1");
  const queryClient = new QueryClient({
    defaultOptions: { queries: { queryKeyHashFn: convex.hashFn() } },
  });
  convex.connect(queryClient);
  const { queryKey } = convexQuery(api.threads.get, { key: "HND-1" });
  const query = queryClient
    .getQueryCache()
    .build(queryClient, queryClient.defaultQueryOptions({ queryKey }));
  // Subscriptions start in the browser only; stand in for one here.
  const watch: Watch<unknown> = {
    journal: () => undefined,
    localQueryResult: () => undefined,
    onUpdate: () => () => undefined,
  };
  convex.subscriptions[query.queryHash] = {
    queryKey,
    unsubscribe: () => undefined,
    watch,
  };

  watch.localQueryResult = () => {
    throw new Error("Function execution timed out");
  };
  convex.onUpdateQueryKeyHash(query.queryHash);
  expect(query.state.status).toBe("error");

  watch.localQueryResult = () => null;
  convex.onUpdateQueryKeyHash(query.queryHash);
  expect(query.state.status).toBe("success");
  expect(query.state.data).toBeNull();
});
