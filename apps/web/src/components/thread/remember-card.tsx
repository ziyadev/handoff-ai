import { Tick02Icon } from "@hugeicons/core-free-icons";
import { useCallback } from "react";
import { useApprovalAnswer } from "#/components/thread/use-approval-answer.ts";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { ApprovalActivity } from "#/lib/thread-types.ts";
import { useCan } from "#/lib/workspace.ts";

const outcomeText: Partial<Record<ApprovalActivity["state"], string>> = {
  approved: "Saved to team notes",
  denied: "Dismissed",
};

/** A team note an agent suggests keeping. Nothing waits for the answer. */
export const RememberCard = ({
  approval,
  note,
}: {
  approval: ApprovalActivity;
  note: string;
}) => {
  const answer = useApprovalAnswer(approval.id);
  const canSave = useCan("agent:manage");
  const canDismiss = useCan("thread:create");
  const remember = useCallback(() => answer({ approve: true }), [answer]);
  const dismiss = useCallback(() => answer({ approve: false }), [answer]);
  const titleId = `${approval.id}-note`;
  const outcome = outcomeText[approval.state];

  return (
    <section
      aria-labelledby={titleId}
      className="bg-card rounded-xl border px-3.5 py-3"
    >
      <h3 className="text-fg-3 text-xs" id={titleId}>
        Remember this for later threads?
      </h3>
      <p className="mt-0.5 text-base leading-[1.55] [overflow-wrap:anywhere]">
        {note}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {outcome ? (
          <span aria-live="polite" className="text-fg-3 text-xs">
            {outcome}
          </span>
        ) : (
          <>
            {canSave ? (
              <Button onClick={remember} size="sm" variant="secondary">
                <Icon icon={Tick02Icon} />
                Remember
              </Button>
            ) : (
              <span className="text-fg-3 text-xs">An admin can save it.</span>
            )}
            {canDismiss ? (
              <Button onClick={dismiss} size="sm" variant="ghost">
                Dismiss
              </Button>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
};
