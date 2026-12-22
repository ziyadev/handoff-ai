import type { ReactNode } from "react";
import { lazy, Suspense, useCallback, useState } from "react";
import { useStartGithubInstall } from "#/lib/repositories.ts";
import { useSetupStatus } from "#/lib/setup.ts";

const AddRepositoriesDialog = lazy(async () => {
  const module = await import(
    "#/components/repositories/add-repositories-dialog.tsx"
  );
  return { default: module.AddRepositoriesDialog };
});

/**
 * The one step to a connected repository, from anywhere: GitHub's install
 * screen first, then the repository picker in place. Render `dialog`.
 */
export const useConnectGithub = ({
  beforeLeave,
  installed: installedOnAccount,
}: {
  /** Runs right before the browser goes to GitHub. */
  beforeLeave?: () => void;
  /** Whether the app is on the wanted account; default: on any account. */
  installed?: boolean;
} = {}): { connect: () => void; dialog: ReactNode; pending: boolean } => {
  const onAnyAccount = useSetupStatus()?.github.installed ?? false;
  const installed = installedOnAccount ?? onAnyAccount;
  const { pending, start } = useStartGithubInstall();
  const [open, setOpen] = useState(false);
  const leave = useCallback(() => {
    beforeLeave?.();
    start().catch(() => undefined);
  }, [beforeLeave, start]);
  const connect = useCallback(() => {
    if (installed) {
      setOpen(true);
      return;
    }
    leave();
  }, [installed, leave]);
  const dialog = open ? (
    <Suspense>
      <AddRepositoriesDialog
        connecting={pending}
        onConnectAnother={leave}
        onOpenChange={setOpen}
        open
      />
    </Suspense>
  ) : null;
  return { connect, dialog, pending };
};
