import { ConvexQueryClient } from "@convex-dev/react-query";

/**
 * ConvexQueryClient drops every update for a query that has no data yet. When
 * a query's very first result is an error (a timeout, a restart), the good
 * results that follow never reached the page, which stayed broken until a
 * reload. This stores them.
 */
export class RecoveringConvexQueryClient extends ConvexQueryClient {
  override onUpdateQueryKeyHash(queryHash: string): void {
    super.onUpdateQueryKeyHash(queryHash);
    const query = this.queryClient.getQueryCache().get(queryHash);
    if (query?.state.status !== "error" || query.state.data !== undefined) {
      return;
    }
    let result: unknown;
    try {
      result = this.subscriptions[queryHash]?.watch.localQueryResult();
    } catch {
      // Still failing: the error is already on the query.
      return;
    }
    if (result !== undefined) {
      query.setData(result);
    }
  }
}
