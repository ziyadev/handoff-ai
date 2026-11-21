import type { MouseEvent, ReactNode } from "react";
import { useCallback, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "#/components/ui/alert-dialog.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useSkipConfirm } from "#/lib/confirm-delete.ts";

interface ConfirmActionProps {
  confirmLabel: string;
  description: ReactNode;
  disabled?: boolean;
  /** Resolve `false` to keep the dialog open (e.g. on error). */
  onConfirm: () => Promise<boolean | undefined>;
  title: string;
  triggerLabel: string;
}

/** Danger-zone button that asks for confirmation first (DESIGN.md 10.3). */
export const ConfirmAction = ({
  triggerLabel,
  title,
  description,
  confirmLabel,
  onConfirm,
  disabled,
}: ConfirmActionProps) => {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const confirm = useCallback(
    async (event?: MouseEvent<HTMLButtonElement>) => {
      event?.preventDefault();
      setPending(true);
      const ok = await onConfirm();
      setPending(false);
      if (ok !== false) {
        setOpen(false);
      }
    },
    [onConfirm]
  );
  const skipConfirm = useSkipConfirm(confirm);
  const actionLabel = pending ? "Working…" : confirmLabel;
  return (
    <AlertDialog onOpenChange={setOpen} open={open}>
      <AlertDialogTrigger asChild onClick={skipConfirm}>
        <Button
          className="border-[color-mix(in_srgb,var(--red)_35%,transparent)]"
          disabled={disabled}
          variant="destructive-ghost"
        >
          {triggerLabel}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={pending} onClick={confirm}>
            {actionLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
