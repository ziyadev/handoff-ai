import { useEffect, useLayoutEffect, useRef } from "react";
import type { OpenSession } from "#/components/thread/thread-timeline.tsx";
import { recallThread, rememberThread } from "#/lib/thread-memory.ts";
import { useViewer } from "#/lib/viewer.ts";

/**
 * Opens a thread with the panels it was left with: the side panel folded or
 * not, and the session sheet. A link that names a session or an entry wins.
 */
export const useRememberPanels = ({
  collapsed,
  onOpenSession,
  sessionId,
  setCollapsed,
  threadId,
}: {
  collapsed: boolean;
  onOpenSession: OpenSession;
  sessionId: string | undefined;
  setCollapsed: (collapsed: boolean) => void;
  threadId: string | undefined;
}) => {
  const { id: userId } = useViewer();
  const restored = useRef<boolean>(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on opening the thread
  useLayoutEffect(() => {
    const { panelCollapsed, session } = recallThread(userId, threadId);
    if (panelCollapsed !== undefined && panelCollapsed !== collapsed) {
      setCollapsed(panelCollapsed);
    }
    if (session && !(sessionId || window.location.hash)) {
      onOpenSession(session);
    }
  }, []);
  useEffect(() => {
    // The first run still has the state from before the restore above.
    if (!restored.current) {
      restored.current = true;
      return;
    }
    rememberThread(userId, threadId, { panelCollapsed: collapsed });
  }, [collapsed, threadId, userId]);
  const sheet = useRef(sessionId);
  useEffect(() => {
    if (sheet.current !== sessionId) {
      sheet.current = sessionId;
      rememberThread(userId, threadId, { session: sessionId });
    }
  }, [sessionId, threadId, userId]);
};
