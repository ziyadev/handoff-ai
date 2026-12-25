import {
  ArrowReloadHorizontalIcon,
  CheckmarkCircle02Icon,
} from "@hugeicons/core-free-icons";
import { useCallback } from "react";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { ThreadStatus } from "#/lib/thread-types.ts";
import { useCan } from "#/lib/workspace.ts";

interface FindingsClosedProps {
  /** The agents' answer; "Show findings" scrolls to it. */
  findingsId: string | undefined;
  onReveal: (id: string) => void;
  onSetStatus: (status: ThreadStatus) => void;
  status: ThreadStatus;
}

const closedText = (status: ThreadStatus, hasFindings: boolean): string => {
  if (status === "done") {
    return hasFindings ? "Closed — findings above" : "Closed";
  }
  return status === "failed" ? "Closed — it failed" : "Closed — cancelled";
};

/**
 * Over the composer of a closed research task (no folder or repository):
 * nothing to merge or ship, just the answer above. "Reopen" puts it back in
 * progress; a follow-up in the composer works too.
 */
export const FindingsClosed = ({
  findingsId,
  onReveal,
  onSetStatus,
  status,
}: FindingsClosedProps) => {
  const canEdit = useCan("thread:create");
  const reveal = useCallback(() => {
    if (findingsId) {
      onReveal(findingsId);
    }
  }, [findingsId, onReveal]);
  const reopen = useCallback(() => onSetStatus("progress"), [onSetStatus]);
  return (
    <div
      className="bg-card mb-2 flex min-h-10 items-center gap-2 rounded-lg border px-3 py-1.5 text-sm"
      role="status"
    >
      <Icon
        className={status === "done" ? "text-green" : "text-fg-3"}
        icon={CheckmarkCircle02Icon}
        size={16}
      />
      <span className="text-fg-2 min-w-0 flex-1 truncate">
        {closedText(status, findingsId !== undefined)}
        <span className="text-fg-3 max-sm:hidden">
          {" "}
          · Ask a follow-up below to pick it up again.
        </span>
      </span>
      {findingsId ? (
        <Button onClick={reveal} size="sm" variant="ghost">
          Show findings
        </Button>
      ) : null}
      {canEdit ? (
        <Button onClick={reopen} size="sm" variant="secondary">
          <Icon icon={ArrowReloadHorizontalIcon} />
          Reopen
        </Button>
      ) : null}
    </div>
  );
};
