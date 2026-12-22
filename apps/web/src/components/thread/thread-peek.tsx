import type { ReactNode } from "react";
import { lazy, Suspense, useCallback, useMemo, useState } from "react";
import type { ThreadPeekValue } from "#/components/thread/thread-link.tsx";
import { ThreadPeekContext } from "#/components/thread/thread-link.tsx";

// "Open threads in: Side panel" (Settings > Preferences). Thread links in the
// lists (inbox, threads, Home cards) open the thread in a right-hand sheet
// instead of navigating, so the list keeps its place. Modifier-clicks, middle
// clicks and "Full page" still open the real route in the usual way.

const PeekSheet = lazy(() =>
  import("#/components/thread/thread-peek-sheet.tsx").then((module) => ({
    default: module.PeekSheet,
  }))
);

/** Mounted once in the app shell; renders the sheet `ThreadLink`s open. */
export const ThreadPeekProvider = ({ children }: { children: ReactNode }) => {
  const [threadId, setThreadId] = useState<string | null>(null);
  const close = useCallback(() => setThreadId(null), []);
  // Stays mounted once opened, so closing can animate out.
  const [opened, setOpened] = useState(false);
  if (threadId !== null && !opened) {
    setOpened(true);
  }
  const value = useMemo<ThreadPeekValue>(() => ({ open: setThreadId }), []);
  return (
    <ThreadPeekContext.Provider value={value}>
      {children}
      <Suspense>
        {opened ? <PeekSheet onClose={close} threadId={threadId} /> : null}
      </Suspense>
    </ThreadPeekContext.Provider>
  );
};
