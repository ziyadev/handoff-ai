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
import type { HarnessConnection } from "#/lib/harness-types.ts";

interface ReplaceConnectionDialogProps {
  connection: HarnessConnection;
  harnessName: string;
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/**
 * Asked before an admin connects over someone else's workspace connection:
 * there is one per harness, so connecting again switches every run.
 */
export const ReplaceConnectionDialog = ({
  connection,
  harnessName,
  onConfirm,
  onOpenChange,
  open,
}: ReplaceConnectionDialogProps) => {
  const account = connection.account.email ?? connection.account.name;
  const whose = connection.connectedBy
    ? `${connection.connectedBy.name}'s connection`
    : "the current connection";
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Replace {harnessName} connection?</AlertDialogTitle>
          <AlertDialogDescription>
            This replaces {whose} ({account}). Every thread in this workspace
            will run on the new account.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>Replace</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
