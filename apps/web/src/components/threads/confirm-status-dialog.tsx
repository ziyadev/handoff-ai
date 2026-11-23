import { useCallback } from "react";
import { boardStatusLabel } from "#/components/threads/board/board-model.ts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#/components/ui/alert-dialog.tsx";
import { buttonVariants } from "#/components/ui/button.tsx";
import type { ThreadStatus } from "#/lib/thread-types.ts";

// Asked before a person moves a thread its agents are still working on
// (board drag, card menu, thread header). Done / Cancelled / Failed stop the
// running agents; Backlog parks the thread and pauses them (work saved).

export interface PendingStatusMove {
  /** Thread key, e.g. "HND-12". */
  key: string;
  status: ThreadStatus;
}

const describe = (status: ThreadStatus, label: string) =>
  status === "backlog"
    ? "Agents are still working on this thread. Parking it pauses them — their work is saved — until you move it out of Backlog."
    : `Agents are still working on this thread. Moving it to ${label} stops them, and the orchestrator won't restart the work.`;

interface ConfirmStatusDialogProps {
  onCancel: () => void;
  onConfirm: () => void;
  pending: PendingStatusMove | null;
}

export const ConfirmStatusDialog = ({
  onCancel,
  onConfirm,
  pending,
}: ConfirmStatusDialogProps) => {
  const change = useCallback(
    (open: boolean) => {
      if (!open) {
        onCancel();
      }
    },
    [onCancel]
  );
  const status = pending?.status ?? "done";
  const label = boardStatusLabel[status];
  const parks = status === "backlog";
  return (
    <AlertDialog onOpenChange={change} open={pending !== null}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {parks ? "Park this thread?" : `Move ${pending?.key} to ${label}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {describe(status, label)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          {/* Closing stops agents: destructive. Parking only pauses them: primary. */}
          <AlertDialogAction
            className={
              parks ? buttonVariants({ variant: "default" }) : undefined
            }
            onClick={onConfirm}
          >
            {parks
              ? "Pause agents and park"
              : `Stop agents and move to ${label}`}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
