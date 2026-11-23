import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { useCallback } from "react";
import { Icon } from "#/components/ui/icon.tsx";
import { useComposerNotes } from "#/lib/composer-notes.ts";

/**
 * One line under the composer: agents you start run on your own harness
 * subscription (docs/plans/team-launch.md 1.5). Links to Settings >
 * Harnesses; dismissible, and the dismissal sticks on this device.
 */
export const RunAccountNote = () => {
  const [notes, patch] = useComposerNotes();
  const dismiss = useCallback(
    () => patch({ runAccountDismissed: true }),
    [patch]
  );
  if (notes.runAccountDismissed) {
    return null;
  }
  return (
    <p className="text-fg-3 mt-1.5 flex items-center gap-1.5 px-1 text-xs">
      <span className="min-w-0">
        Agents you start run on your Claude subscription.{" "}
        <Link
          className="text-fg-2 hover:text-foreground underline underline-offset-3"
          to="/harnesses"
        >
          Manage connections
        </Link>
      </span>
      <button
        aria-label="Dismiss this note"
        className="text-fg-3 hover:text-foreground hover:bg-surface-2 -my-1 ml-auto grid size-5 shrink-0 place-items-center rounded-md outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
        onClick={dismiss}
        type="button"
      >
        <Icon className="size-3" icon={Cancel01Icon} />
      </button>
    </p>
  );
};
