import { Alert02Icon } from "@hugeicons/core-free-icons";
import { useConvex, useConvexAuth } from "convex/react";
import { useEffect, useState } from "react";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { reloadUnlessSending } from "#/lib/pending-sends.ts";

/** How long the first connection may take before the app says so. */
const STALL_MS = 15_000;
/** A connection that was up and dropped: long enough to hide a short blip. */
const DROPPED_MS = 4000;

/**
 * Whether the Convex WebSocket is open. Read only on the client, in an effect:
 * `useConvexConnectionState` reads the client's connection state while
 * rendering, which on the server would start a WebSocket for the request.
 */
const useSocketConnected = () => {
  const convex = useConvex();
  const [connected, setConnected] = useState(true);
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    const update = () => {
      const state = convex.connectionState();
      setConnected(state.isWebSocketConnected);
      setWaiting(state.inflightMutations);
    };
    update();
    return convex.subscribeToConnectionState(update);
  }, [convex]);
  return { connected, waiting };
};

/** "2 messages waiting to send." once something is queued. */
const waitingNote = (waiting: number): string => {
  if (waiting === 0) {
    return "";
  }
  return waiting === 1
    ? " 1 message or change is waiting to send."
    : ` ${waiting} messages or changes are waiting to send.`;
};

/**
 * What the bar says. On the desktop app the "connection" is Handoff's own
 * background service on this computer, not the internet.
 */
const barMessage = (connected: boolean, wasHealthy: boolean): string => {
  if (connected) {
    return IS_DESKTOP
      ? "Still starting up…"
      : "Still signing you in to live data…";
  }
  if (!wasHealthy) {
    return IS_DESKTOP
      ? "Still starting Handoff's background service…"
      : "Still connecting…";
  }
  return IS_DESKTOP
    ? "Lost touch with Handoff's background service. Reconnecting… Messages you send go out once it's back."
    : "Connection lost. Reconnecting… Messages you send go out once it's back.";
};

/**
 * DESIGN.md 5.18 offline bar. Every page under the signed-in layout needs an
 * open, authenticated Convex connection for its data; when that hasn't
 * happened for 15s (socket down, or the auth token couldn't be fetched) the
 * skeletons would otherwise spin forever, so say so and offer a retry. Once it
 * has worked, a drop shows sooner: sent messages wait for the connection.
 */
export const ConnectionBar = () => {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const convex = useConvex();
  const { connected: isWebSocketConnected, waiting } = useSocketConnected();
  const healthy = isWebSocketConnected && isAuthenticated && !isLoading;
  const [stalled, setStalled] = useState(false);
  const [wasHealthy, setWasHealthy] = useState(false);

  useEffect(() => {
    if (healthy) {
      setStalled(false);
      setWasHealthy(true);
      return;
    }
    const timer = window.setTimeout(
      () => setStalled(true),
      wasHealthy ? DROPPED_MS : STALL_MS
    );
    return () => window.clearTimeout(timer);
  }, [healthy, wasHealthy]);

  if (!stalled) {
    return null;
  }
  const message = `${barMessage(isWebSocketConnected, wasHealthy)}${waitingNote(waiting)}`;
  // A reload drops what is waiting to send: it asks first.
  const retry = () => reloadUnlessSending(convex);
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
      <span className="min-w-0 flex-1">{message}</span>
      <Button onClick={retry} size="xs" variant="secondary">
        Retry
      </Button>
    </div>
  );
};
