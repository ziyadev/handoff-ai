import type { Capability } from "@handoff/backend/convex/permissions";
import {
  Cancel01Icon,
  CheckmarkCircle02Icon,
  PencilEdit02Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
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
  /** The viewer may allow this action for the rest of the thread. */
  canAlways?: boolean;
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
 * inbox, Home): the yes phrased for the ask, Always allow in this task,
 * the no, and "Change something…" for a role or team.
 */
export const ApprovalActions = ({
  approvalId,
  canAlways = false,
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
  const mayAlways = useCan("agent:manage");
  const approve = useCallback(() => answer({ approve: true }), [answer]);
  const always = useCallback(
    () => answer({ approve: true, always: true }),
    [answer]
  );
  const deny = useCallback(() => answer({ approve: false }), [answer]);

  if (!canAnswer) {
    return (
      <span className="text-fg-3 text-xs">
        Only teammates who can start tasks can answer this.
      </span>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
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
      {hasCapability && canAlways && mayAlways ? (
        <Button
          onClick={always}
          size={size}
          title="Stops asking for this action in this task"
          variant="secondary"
        >
          <Icon icon={CheckmarkCircle02Icon} />
          <span>
            Always allow
            <span className={compact ? "sr-only" : undefined}>
              {" in this task"}
            </span>
          </span>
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
      {hasCapability ? (
        note
      ) : (
        <span className="text-fg-3 text-xs">Only admins can approve this.</span>
      )}
    </div>
  );
};
