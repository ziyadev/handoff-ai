import type { Capability } from "@handoff/backend/convex/permissions";
import {
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import type { ReactNode } from "react";
import { useCallback } from "react";
import { useApprovalAnswer } from "#/components/thread/use-approval-answer.ts";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { ApprovalChange } from "#/lib/thread-types.ts";
import { useCan } from "#/lib/workspace.ts";

interface ApprovalActionsProps {
  approvalId: string;
  /** The viewer may allow this action for the rest of the thread. */
  canAlways?: boolean;
  /** A workspace change also needs its own permission to approve. */
  change?: Pick<ApprovalChange, "capability">;
  /** Shorter "Always allow" label, for the pinned bar. */
  compact?: boolean;
  /** Text after the buttons, when the viewer can approve. */
  note?: ReactNode;
  size?: "default" | "sm";
}

/**
 * The buttons under every ask, wherever it shows (timeline card, pinned bar,
 * inbox): Approve, Always allow in this thread, Deny.
 */
export const ApprovalActions = ({
  approvalId,
  canAlways = false,
  change,
  compact = false,
  note,
  size = "sm",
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
        Your role can't answer this. Ask a teammate.
      </span>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {hasCapability ? (
        <Button onClick={approve} size={size}>
          <Icon icon={Tick02Icon} />
          Approve
        </Button>
      ) : null}
      {hasCapability && canAlways && mayAlways ? (
        <Button
          onClick={always}
          size={size}
          title="Stops asking for this action in this thread"
          variant="secondary"
        >
          <Icon icon={CheckmarkCircle02Icon} />
          <span>
            Always allow
            <span className={compact ? "sr-only" : undefined}>
              {" in this thread"}
            </span>
          </span>
        </Button>
      ) : null}
      <Button onClick={deny} size={size} variant="secondary">
        <Icon icon={Cancel01Icon} />
        Deny
      </Button>
      {hasCapability ? (
        note
      ) : (
        <span className="text-fg-3 text-xs">
          Needs someone with the {change?.capability} permission to approve
        </span>
      )}
    </div>
  );
};
