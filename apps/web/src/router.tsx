import { notifyManager } from "@tanstack/react-query";
import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { PagePending } from "./components/page-pending";
import { RouteError } from "./components/route-error";
import { getContext } from "./integrations/tanstack-query/root-provider";
import { routeTree } from "./routeTree.gen";

// Follows the Convex Better Auth TanStack Start guide/example: the Convex
// client is provided (with auth) by ConvexBetterAuthProvider in __root.tsx,
// so there is no Wrap/ConvexProvider here.

/** A page that isn't ready after this long shows its skeleton. */
const PENDING_MS = 100;
/** Once shown, the skeleton stays at least this long, so it never blinks. */
const PENDING_MIN_MS = 200;

/** Longest a query notification waits for a frame before it runs anyway. */
const NOTIFY_FRAME_TIMEOUT_MS = 50;

/**
 * Batches TanStack Query notifications into the next frame, as the guide
 * does, but never waits on a frame alone. Browsers don't run
 * requestAnimationFrame in hidden documents, and embedded/occluded views
 * (an in-app browser pane, a background tab) can throttle it while
 * `document.hidden` is still false; there query results would never reach
 * components and pages sat on their skeletons until the view was shown. A
 * short timeout races the frame so the first one to fire wins.
 */
const scheduleNotify = (callback: () => void) => {
  let done = false;
  const run = () => {
    if (done) {
      return;
    }
    done = true;
    callback();
  };
  if (document.hidden) {
    setTimeout(run, 0);
    return;
  }
  window.requestAnimationFrame(run);
  setTimeout(run, NOTIFY_FRAME_TIMEOUT_MS);
};

export function getRouter() {
  if (typeof document !== "undefined") {
    notifyManager.setScheduler(scheduleNotify);
  }

  const { queryClient, convexQueryClient } = getContext();

  const router = createTanStackRouter({
    routeTree,
    basepath: import.meta.env.BASE_URL,
    context: { queryClient, convexQueryClient },
    scrollRestoration: true,
    defaultErrorComponent: RouteError,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    // Loaders don't wait for data, so this covers a page's code (and the first
    // load of the shell's data): the old page goes away at once.
    defaultPendingComponent: PagePending,
    defaultPendingMs: PENDING_MS,
    defaultPendingMinMs: PENDING_MIN_MS,
  });

  setupRouterSsrQueryIntegration({ router, queryClient });

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
