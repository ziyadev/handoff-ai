import { Alert02Icon } from "@hugeicons/core-free-icons";
import { useConvex, useConvexAuth } from "convex/react";
import { useEffect, useState } from "react";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";

/** How long the app may wait for Convex before it says so. */
const STALL_MS = 15_000;

const reload = () => {
  window.location.reload();
};

/**
 * Whether the Convex WebSocket is open. Read only on the client, in an effect:
 * `useConvexConnectionState` reads the client's connection state while
 * rendering, which on the server would start a WebSocket for the request.
 */
const useSocketConnected = () => {
  const convex = useConvex();
  const [connected, setConnected] = useState(true);
  useEffect(() => {
    const update = () =>
      setConnected(convex.connectionState().isWebSocketConnected);
    update();
    return convex.subscribeToConnectionState(update);
  }, [convex]);
  return connected;
};

/**
 * DESIGN.md 5.18 offline bar. Every page under the signed-in layout needs an
 * open, authenticated Convex connection for its data; when that hasn't
 * happened for 15s (socket down, or the auth token couldn't be fetched) the
 * skeletons would otherwise spin forever, so say so and offer a retry.
 */
export const ConnectionBar = () => {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const isWebSocketConnected = useSocketConnected();
  const healthy = isWebSocketConnected && isAuthenticated && !isLoading;
  const [stalled, setStalled] = useState(false);

  useEffect(() => {
    if (healthy) {
      setStalled(false);
      return;
    }
    const timer = window.setTimeout(() => setStalled(true), STALL_MS);
    return () => window.clearTimeout(timer);
  }, [healthy]);

  if (!stalled) {
    return null;
  }
  return (
    <div
      className="flex items-center gap-2.5 border-b bg-[color-mix(in_srgb,var(--amber)_12%,transparent)] px-3.5 py-[7px] text-sm"
      role="status"
    >
      <Icon
        aria-hidden
        className="text-amber size-3.5 shrink-0"
        icon={Alert02Icon}
      />
      <span className="min-w-0 flex-1">
        {isWebSocketConnected
          ? "Still signing you in to live data…"
          : "Still connecting…"}
      </span>
      <Button onClick={reload} size="xs" variant="secondary">
        Retry
      </Button>
    </div>
  );
};
