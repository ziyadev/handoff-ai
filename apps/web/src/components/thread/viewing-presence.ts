import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useEffect } from "react";

// Viewing presence (convex/threadPresence.ts `viewing`): while the thread page
// is open and its tab visible, report it on mount, every VIEW_HEARTBEAT_MS
// and when the tab comes back. Each report also marks the viewer's inbox rows
// for the thread read, and the server stops notifying a member who is looking
// (it counts a report for 60s, so a hidden tab drops out on its own).

const VIEW_HEARTBEAT_MS = 25_000;

const isVisible = () => document.visibilityState === "visible";

export const useViewingPresence = (threadId: Id<"threads"> | undefined) => {
  const report = useMutation(api.threadPresence.viewing);
  useEffect(() => {
    if (!threadId) {
      return;
    }
    const beat = () => {
      if (!isVisible()) {
        return;
      }
      report({ threadId }).catch(() => {
        // Best-effort; the next heartbeat tries again.
      });
    };
    beat();
    const timer = window.setInterval(beat, VIEW_HEARTBEAT_MS);
    document.addEventListener("visibilitychange", beat);
    window.addEventListener("focus", beat);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", beat);
      window.removeEventListener("focus", beat);
    };
  }, [report, threadId]);
};
