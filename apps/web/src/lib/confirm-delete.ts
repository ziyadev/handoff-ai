import type { MouseEvent } from "react";
import { useCallback } from "react";
import { usePreferences } from "#/lib/preferences.ts";

/**
 * Whether destructive actions (delete, remove, revoke, stop a run) ask first
 * (Settings > Preferences > Confirm before deleting).
 */
export const useConfirmDelete = (): boolean =>
  usePreferences().preferences.confirmDelete;

/**
 * Runs `action` at once, in place of opening a confirm dialog, when the user
 * turned confirmations off. Returns `true` when it ran the action.
 *
 * For a dialog opened by a Radix `AlertDialogTrigger`, pass the handler as the
 * trigger's own `onClick`: preventing default stops the dialog from opening.
 */
export const useSkipConfirm = (action: () => unknown) => {
  const confirmDelete = useConfirmDelete();
  return useCallback(
    (event: MouseEvent) => {
      if (confirmDelete) {
        return;
      }
      event.preventDefault();
      action();
    },
    [action, confirmDelete]
  );
};

/** `ask` opens the confirm dialog; with confirmations off, `action` runs instead. */
export const useAskOrRun = (ask: () => void, action: () => unknown) => {
  const confirmDelete = useConfirmDelete();
  return useCallback(() => {
    if (confirmDelete) {
      ask();
      return;
    }
    action();
  }, [action, ask, confirmDelete]);
};
