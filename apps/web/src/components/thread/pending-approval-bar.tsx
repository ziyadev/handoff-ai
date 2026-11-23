import { Cancel01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { useCallback } from "react";
import { InlineMarkdown } from "#/components/markdown.tsx";
import { useCanApprove } from "#/components/thread/timeline-cards.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type {
  ApprovalActivity,
  ApprovalAnswer,
  Participant,
} from "#/lib/thread-types.ts";

// The approvals an agent is waiting on, pinned above the thread composer so
// an ask is always where people are, however far up the timeline its card
// sits. Same brand tint as the timeline's ApprovalCard (DESIGN.md 5.6).

interface PendingApprovalRowProps {
  approval: ApprovalActivity;
  author: Participant | undefined;
  onResolve: (id: string, state: ApprovalAnswer) => void;
}

const PendingApprovalRow = ({
  approval,
  author,
  onResolve,
}: PendingApprovalRowProps) => {
  const approve = useCallback(
    () => onResolve(approval.id, "approved"),
    [approval.id, onResolve]
  );
  const deny = useCallback(
    () => onResolve(approval.id, "denied"),
    [approval.id, onResolve]
  );
  const canApprove = useCanApprove(approval.change);
  const labelId = `${approval.id}-pinned`;
  const who = author?.name ?? "The agent";

  return (
    <li
      aria-labelledby={labelId}
      className="border-brand-line flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border bg-[color-mix(in_srgb,var(--brand)_3.5%,var(--background))] px-3 py-2"
    >
      <div className="min-w-0 flex-1">
        <p className="text-fg-3 text-2xs font-semibold tracking-[0.06em] uppercase">
          {who} is waiting for your approval
          {approval.purpose ? (
            <span className="font-normal tracking-normal normal-case">
              {" "}
              · {approval.purpose}
            </span>
          ) : null}
        </p>
        <p className="truncate text-sm font-medium" id={labelId}>
          <InlineMarkdown text={approval.question} />
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {canApprove ? (
          <Button onClick={approve} size="sm">
            <Icon icon={Tick02Icon} />
            Approve
          </Button>
        ) : null}
        <Button onClick={deny} size="sm" variant="secondary">
          <Icon icon={Cancel01Icon} />
          Deny
        </Button>
      </div>
    </li>
  );
};

interface PendingApprovalBarProps {
  approvals: readonly ApprovalActivity[];
  byId: ReadonlyMap<string, Participant>;
  onResolve: (id: string, state: ApprovalAnswer) => void;
}

/** Every pending approval of the thread, newest last, above the composer. */
export const PendingApprovalBar = ({
  approvals,
  byId,
  onResolve,
}: PendingApprovalBarProps) => {
  if (approvals.length === 0) {
    return null;
  }
  return (
    <section aria-label="Waiting for your approval" className="mb-2">
      <ul className="flex flex-col gap-1.5">
        {approvals.map((approval) => (
          <PendingApprovalRow
            approval={approval}
            author={byId.get(approval.authorId)}
            key={approval.id}
            onResolve={onResolve}
          />
        ))}
      </ul>
    </section>
  );
};
