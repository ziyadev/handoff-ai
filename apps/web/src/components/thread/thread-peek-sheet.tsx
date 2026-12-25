import {
  ArrowUpRight01Icon,
  Cancel01Icon,
  MessageMultiple01Icon,
} from "@hugeicons/core-free-icons";
import { Link, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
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

// The sheet behind ThreadPeekProvider (thread-peek.tsx), loaded on first use:
// it holds the whole thread page.

interface SessionSelection {
  agentId?: string;
  runId?: string;
}

const NotFound = () => (
  <EmptyState
    description="It may have been deleted, or the link is from another workspace."
    icon={MessageMultiple01Icon}
    title="Task not found"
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

export const PeekSheet = ({
  threadId,
  onClose,
}: {
  onClose: () => void;
  threadId: string | null;
}) => {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  // Following any link inside the sheet leaves the list behind; close it. The
  // sheet first mounts already open, so only a changed path counts.
  const shownOn = useRef(pathname);
  useEffect(() => {
    if (shownOn.current !== pathname) {
      shownOn.current = pathname;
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
        <SheetTitle className="sr-only">Task</SheetTitle>
        <SheetDescription className="sr-only">
          The task, opened beside your list.
        </SheetDescription>
        <div
          className="flex h-9 shrink-0 items-center justify-end gap-1 border-b px-2"
          data-peek-header=""
        >
          {threadId ? (
            <Button asChild size="sm" variant="ghost">
              <Link params={{ threadId }} to="/threads/$threadId">
                <Icon icon={ArrowUpRight01Icon} />
                Full page
              </Link>
            </Button>
          ) : null}
          <Button
            aria-label="Close task"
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
