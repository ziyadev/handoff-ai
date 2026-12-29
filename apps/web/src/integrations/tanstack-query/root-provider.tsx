import { QueryClient } from "@tanstack/react-query";
import { RecoveringConvexQueryClient } from "#/integrations/tanstack-query/recovering-query-client.ts";
import { clientConvexUrl } from "#/lib/convex.ts";
import { IS_STATIC_SITE } from "#/lib/static-site.ts";

// Per docs.convex.dev/quickstart/tanstack-start and the Convex Better Auth
// TanStack Start guide: one ConvexQueryClient feeds TanStack Query's
// queryKeyHashFn/queryFn. Created per router (per request on the server).
// `expectAuth: true` holds Convex queries until the auth token is set, which
// gives a seamless authenticated first render.
// `initialAuthTokenReuse: true` keeps the server-rendered token once Convex
// accepts it (a refresh is scheduled before it expires) instead of fetching a
// fresh one straight away: that extra fetch re-ran every query on a second
// Authenticate, and when it failed it cleared auth and stalled the page.
export function getContext() {
  const convexQueryClient = new RecoveringConvexQueryClient(clientConvexUrl(), {
    expectAuth: true,
    initialAuthTokenReuse: true,
  });

  const queryClient: QueryClient = new QueryClient({
    defaultOptions: {
      queries: {
        // A static export has no backend to ask.
        enabled: !IS_STATIC_SITE,
        // Never paused on the browser's "offline": TanStack Query's default
        // holds every fetch while the system says there's no network, and
        // nothing resumes it until an "online" event. The desktop app's
        // backend is on this computer, and Convex waits for its own
        // connection anyway. A held fetch left a query that wasn't loaded
        // yet without data for good (Restart to update waited on the
        // working-agents count, silently, after a network blip).
        networkMode: "always",
        queryKeyHashFn: convexQueryClient.hashFn(),
        queryFn: convexQueryClient.queryFn(),
      },
    },
  });
  if (!IS_STATIC_SITE) {
    convexQueryClient.connect(queryClient);
  }

  return {
    queryClient,
    convexQueryClient,
  };
}
