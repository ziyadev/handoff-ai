import { notifyManager } from "@tanstack/react-query";
import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { getContext } from "./integrations/tanstack-query/root-provider";
import { routeTree } from "./routeTree.gen";

// Follows the Convex Better Auth TanStack Start guide/example: the Convex
// client is provided (with auth) by ConvexBetterAuthProvider in __root.tsx,
// so there is no Wrap/ConvexProvider here.

/**
 * Batches TanStack Query notifications into the next frame, as the guide
 * does. Browsers don't run requestAnimationFrame in hidden documents (a page
 * loaded in a background tab), so there query results would never reach
 * components until the tab is shown; fall back to a macrotask then.
 */
const scheduleNotify = (callback: () => void) => {
  if (document.hidden) {
    setTimeout(callback, 0);
    return;
  }
  window.requestAnimationFrame(callback);
};

export function getRouter() {
  if (typeof document !== "undefined") {
    notifyManager.setScheduler(scheduleNotify);
  }

  const { queryClient, convexQueryClient } = getContext();

  const router = createTanStackRouter({
    routeTree,
    context: { queryClient, convexQueryClient },
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
  });

  setupRouterSsrQueryIntegration({ router, queryClient });

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
