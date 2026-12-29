import type { Capability } from "@handoff/backend/convex/permissions";
import {
  Cancel01Icon,
  HandIcon,
  PencilEdit02Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useCallback } from "react";
import { PeekLink } from "#/components/team/peek/peek-link.tsx";
import { useApprovalAnswer } from "#/components/thread/use-approval-answer.ts";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { PeekTarget } from "#/lib/peek.ts";
import type { ApprovalChange } from "#/lib/thread-types.ts";
import { useCan } from "#/lib/workspace.ts";

interface ApprovalActionsProps {
  approvalId: string;
  /** A workspace change also needs its own permission to approve. */
  change?: Pick<ApprovalChange, "capability">;
  /** Shorter labels, for the pinned bar and Home. */
  compact?: boolean;
  /** The yes is destructive (archive, delete). */
  destructive?: boolean;
  /** A role or team that exists: "Change something…" opens its peek. */
  edit?: PeekTarget;
  /** The no button ("Not now", "Deny"). */
  no?: string;
  /** Text after the buttons, when the viewer can approve. */
  note?: ReactNode;
  size?: "default" | "sm";
  /** The yes button, phrased for what it does ("Yes, add it"). */
  yes?: string;
}

/**
 * The buttons under every ask, wherever it shows (timeline card, pinned bar,
 * inbox, Home): the yes, the no, "Change something…" for a role or team,
 * and (not compact) the way to the Ask me first list that decides what
 * agents ask about.
 */
export const ApprovalActions = ({
  approvalId,
  change,
  compact = false,
  destructive = false,
  edit,
  no = "Deny",
  note,
  size = "sm",
  yes = "Approve",
}: ApprovalActionsProps) => {
  const answer = useApprovalAnswer(approvalId);
  const canAnswer = useCan("thread:create");
  const hasCapability = useCan(
    (change?.capability ?? "thread:create") as Capability
  );
  const approve = useCallback(() => answer({ approve: true }), [answer]);
  const deny = useCallback(() => answer({ approve: false }), [answer]);

  if (!canAnswer) {
    return (
      <span className="text-fg-3 text-xs">
        Only teammates who can start tasks can answer this.
      </span>
    );
  }
  // DESIGN.md 4.2: tap targets of 40px+ below 640px (a phone says yes here).
  return (
    <div className="flex flex-wrap items-center gap-1.5 max-sm:gap-2 max-sm:[&_a]:min-h-11 max-sm:[&_button]:min-h-11">
      {hasCapability ? (
        <Button
          onClick={approve}
          size={size}
          variant={destructive ? "destructive" : "default"}
        >
          <Icon icon={Tick02Icon} />
          {yes}
        </Button>
      ) : null}
      <Button onClick={deny} size={size} variant="secondary">
        <Icon icon={Cancel01Icon} />
        {no}
      </Button>
      {edit && hasCapability && !compact ? (
        <Button asChild size={size} variant="ghost">
          <PeekLink peek={edit}>
            <Icon icon={PencilEdit02Icon} />
            Change something…
          </PeekLink>
        </Button>
      ) : null}
      {change || compact ? null : (
        <Button asChild size={size} variant="ghost">
          <Link to="/settings/ask-first">
            <Icon icon={HandIcon} />
            Ask me first…
          </Link>
        </Button>
      )}
      {hasCapability ? (
        note
      ) : (
        <span className="text-fg-3 text-xs">Only admins can approve this.</span>
      )}
    </div>
  );
};
