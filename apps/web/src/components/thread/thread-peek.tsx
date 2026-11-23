import {
  ArrowUpRight01Icon,
  Cancel01Icon,
  MessageMultiple01Icon,
} from "@hugeicons/core-free-icons";
import { Link, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
import type { ThreadPeekValue } from "#/components/thread/thread-link.tsx";
import { ThreadPeekContext } from "#/components/thread/thread-link.tsx";
import { ThreadView } from "#/components/thread/thread-page.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import { keyFromParam } from "#/lib/threads.ts";

// "Open threads in: Side panel" (Settings > Preferences). Thread links in the
// lists (inbox, threads, Home cards) open the thread in a right-hand sheet
// instead of navigating, so the list keeps its place. Modifier-clicks, middle
// clicks and "Full page" still open the real route in the usual way.

interface SessionSelection {
  agentId?: string;
  runId?: string;
}

const NotFound = () => (
  <EmptyState
    description="It may have been deleted, or the link is from another workspace."
    icon={MessageMultiple01Icon}
    title="Thread not found"
  />
);

const PeekBody = ({ threadId }: { threadId: string }) => {
  const [selection, setSelection] = useState<SessionSelection>({});
  const openSession = useCallback(
    (agentId: string, runId?: string) => setSelection({ agentId, runId }),
    []
  );
  const closeSession = useCallback(() => setSelection({}), []);
  const key = keyFromParam(threadId);
  if (!key) {
    return <NotFound />;
  }
  return (
    <ThreadView
      key={key}
      missing={<NotFound />}
      onCloseSession={closeSession}
      onOpenSession={openSession}
      runId={selection.runId}
      sessionId={selection.agentId}
      threadKey={key}
    />
  );
};

const PeekSheet = ({
  threadId,
  onClose,
}: {
  onClose: () => void;
  threadId: string | null;
}) => {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  // Following any link inside the sheet leaves the list behind; close it.
  useEffect(() => {
    if (pathname) {
      onClose();
    }
  }, [onClose, pathname]);
  const onOpenChange = useCallback(
    (next: boolean) => {
      if (!next) {
        onClose();
      }
    },
    [onClose]
  );
  return (
    <Sheet onOpenChange={onOpenChange} open={threadId !== null}>
      <SheetContent
        className="w-[min(960px,100vw)] gap-0 p-0 sm:max-w-none"
        showCloseButton={false}
      >
        <SheetTitle className="sr-only">Thread</SheetTitle>
        <SheetDescription className="sr-only">
          The thread, opened beside your list.
        </SheetDescription>
        <div className="flex h-9 shrink-0 items-center justify-end gap-1 border-b px-2">
          {threadId ? (
            <Button asChild size="sm" variant="ghost">
              <Link params={{ threadId }} to="/threads/$threadId">
                <Icon icon={ArrowUpRight01Icon} />
                Full page
              </Link>
            </Button>
          ) : null}
          <Button
            aria-label="Close thread"
            onClick={onClose}
            size="icon-sm"
            variant="ghost"
          >
            <Icon icon={Cancel01Icon} />
          </Button>
        </div>
        <div className="min-h-0 flex-1">
          {threadId ? <PeekBody key={threadId} threadId={threadId} /> : null}
        </div>
      </SheetContent>
    </Sheet>
  );
};

/** Mounted once in the app shell; renders the sheet `ThreadLink`s open. */
export const ThreadPeekProvider = ({ children }: { children: ReactNode }) => {
  const [threadId, setThreadId] = useState<string | null>(null);
  const close = useCallback(() => setThreadId(null), []);
  const value = useMemo<ThreadPeekValue>(() => ({ open: setThreadId }), []);
  return (
    <ThreadPeekContext.Provider value={value}>
      {children}
      <PeekSheet onClose={close} threadId={threadId} />
    </ThreadPeekContext.Provider>
  );
};
