import { useMemo } from "react";
import { HandOffButton } from "#/components/teammates/teammate-header.tsx";
import type { ThreadsViewMode } from "#/components/threads/board/view-preference.ts";
import type { ThreadsScope } from "#/components/threads-view.tsx";
import { ThreadsView, useThreadListItems } from "#/components/threads-view.tsx";
import { useOrchestratorThreadIds } from "#/lib/orchestrator-threads.ts";
import type { OrchestratorView } from "#/lib/team-types.ts";
import type { ThreadListStatus } from "#/lib/threads.ts";

// The orchestrator page's Board and List: the workspace threads view, scoped
// to the threads the orchestrator is on. The lead is on every thread, so its
// page shows the whole workspace; a specialist sees the threads it joined.

type ScopeSource = Pick<OrchestratorView, "_id" | "isLead">;

const CLOSED: ReadonlySet<ThreadListStatus> = new Set([
  "done",
  "cancelled",
  "failed",
]);

/** `ThreadsView`'s scope for this orchestrator (none for the lead). */
const useThreadsScope = (
  orchestrator: ScopeSource
): ThreadsScope | undefined => {
  const { _id: id, isLead } = orchestrator;
  const threadIds = useOrchestratorThreadIds(id, !isLead);
  return useMemo(
    () => (isLead ? undefined : { orchestratorId: id, threadIds }),
    [id, isLead, threadIds]
  );
};

/** Open threads in the orchestrator's scope (the Board tab's count). */
export const useOpenThreadCount = (
  orchestrator: ScopeSource
): number | undefined => {
  const { threads, isPending } = useThreadListItems();
  const scope = useThreadsScope(orchestrator);
  return useMemo(() => {
    if (isPending || (scope && scope.threadIds === undefined)) {
      return;
    }
    const ids = scope?.threadIds;
    return threads.filter(
      (thread) =>
        !CLOSED.has(thread.status) &&
        (ids === undefined || ids.has(thread.threadId))
    ).length;
  }, [isPending, scope, threads]);
};

interface OrchestratorThreadsProps {
  onViewChange: (view: ThreadsViewMode) => void;
  orchestrator: ScopeSource & Pick<OrchestratorView, "name">;
  view: ThreadsViewMode;
}

export const OrchestratorThreads = ({
  onViewChange,
  orchestrator,
  view,
}: OrchestratorThreadsProps) => {
  const scope = useThreadsScope(orchestrator);
  return (
    // A thread started from "+" would not be on a specialist's page: there,
    // "Hand off work" is the way in.
    <ThreadsView
      allowAdd={orchestrator.isLead}
      embedded
      emptyAction={
        <HandOffButton label={`Hand work to ${orchestrator.name} from Home`} />
      }
      emptyDescription={`Threads ${orchestrator.name} works on show up here.`}
      onViewChange={onViewChange}
      scope={scope}
      view={view}
    />
  );
};
