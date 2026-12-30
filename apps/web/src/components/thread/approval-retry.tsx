import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button.tsx";
import { threadErrorMessage } from "#/lib/threads.ts";
import { useCan } from "#/lib/workspace.ts";

interface ApprovalRetryProps {
  approvalId: string;
  /** Who asked ("Fixer"), for the sentence. */
  asker?: string;
}

/**
 * Under an ask the app closed on before anyone answered, and whose agent
 * couldn't pick it back up (approvalRestart.ts): what happened, and Try
 * again, which has the step done again (the agent asks again first).
 */
export const ApprovalRetry = ({ approvalId, asker }: ApprovalRetryProps) => {
  const retry = useMutation(api.approvalRestart.retry);
  const canRetry = useCan("thread:create");
  const [busy, setBusy] = useState(false);
  const onRetry = useCallback(() => {
    setBusy(true);
    retry({ activityId: approvalId as Id<"threadActivities"> })
      .catch((error: unknown) => {
        toast.error(threadErrorMessage(error, "Couldn't try again."));
      })
      .finally(() => setBusy(false));
  }, [approvalId, retry]);

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 max-sm:[&_button]:min-h-11">
      <p className="text-fg-2 min-w-[min(100%,220px)] flex-1 text-sm">
        {asker ?? "The agent"} stopped when Handoff closed, before you answered.
        Nothing was done. Try again and it asks you first.
      </p>
      {canRetry ? (
        <Button disabled={busy} onClick={onRetry} size="sm" variant="secondary">
          Try again
        </Button>
      ) : null}
    </div>
  );
};
