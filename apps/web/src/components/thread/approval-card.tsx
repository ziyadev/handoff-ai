import {
  AlertCircleIcon,
  ArrowRight01Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  RefreshIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useCallback, useId, useMemo, useState } from "react";
import { ApprovalSummary } from "#/components/approvals/approval-summary.tsx";
import { InlineMarkdown } from "#/components/markdown.tsx";
import { ApprovalActions } from "#/components/thread/approval-actions.tsx";
import { ApprovalRetry } from "#/components/thread/approval-retry.tsx";
import { Collapse } from "#/components/ui/collapse.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { plainApproval } from "#/lib/approval-summary.ts";
import type { ApprovalActivity, Participant } from "#/lib/thread-types.ts";

interface Outcome {
  icon: AppIcon;
  text: string;
  tone: string;
}

const SUPERSEDED_TEXT = {
  bypass: "No longer needed: this task stopped asking",
  newer: "Replaced by a newer request below",
} as const;

/** A superseded ask: replaced, withdrawn, or cut off by the app closing. */
const supersededOutcome = (approval: ApprovalActivity, by: string): Outcome => {
  if (approval.supersededReason === "interrupted") {
    return approval.retried
      ? {
          icon: RefreshIcon,
          text: `Stopped when Handoff closed · tried again by ${by}`,
          tone: "text-fg-4",
        }
      : {
          icon: AlertCircleIcon,
          text: "Stopped when Handoff closed",
          tone: "text-amber",
        };
  }
  return {
    icon: RefreshIcon,
    text: SUPERSEDED_TEXT[approval.supersededReason ?? "newer"],
    tone: "text-fg-4",
  };
};

/** What became of an ask, in a few words; null while it waits. */
const outcomeOf = (
  approval: ApprovalActivity,
  resolver: Participant | undefined
): Outcome | null => {
  const by = resolver?.name ?? "a teammate";
  switch (approval.state) {
    case "approved":
      return {
        icon: CheckmarkCircle02Icon,
        text: `Approved by ${by}${approval.used ? " · used" : ""}`,
        tone: "text-green",
      };
    case "denied":
      return { icon: Cancel01Icon, text: `Denied by ${by}`, tone: "text-red" };
    case "superseded":
      return supersededOutcome(approval, by);
    default:
      return null;
  }
};

interface ApprovalCardProps {
  approval: ApprovalActivity;
  author: Participant | undefined;
  resolver: Participant | undefined;
}

/**
 * An agent asks a human to approve a step before it continues. Once answered
 * the card closes down to one line, which opens the details again.
 */
export const ApprovalCard = ({
  approval,
  author,
  resolver,
}: ApprovalCardProps) => {
  const [reopened, setReopened] = useState(false);
  const toggle = useCallback(() => setReopened((current) => !current), []);
  const detailId = useId();
  const outcome = outcomeOf(approval, resolver);
  const waiting = outcome === null;
  // Cut off by the app closing: Try again stays on the card until pressed.
  const retryable =
    approval.supersededReason === "interrupted" && !approval.retried;
  const plain = useMemo(
    () =>
      plainApproval(
        approval.source ?? {
          question: approval.question,
          detail: approval.detail,
        }
      ),
    [approval.source, approval.question, approval.detail]
  );

  return (
    <section
      aria-label={plain.headline}
      className={cn(
        "overflow-hidden rounded-xl border transition-[background-color,border-color] duration-200",
        waiting
          ? "border-brand-line bg-[color-mix(in_srgb,var(--brand)_3.5%,transparent)]"
          : "bg-card"
      )}
    >
      <Collapse open={!waiting}>
        {outcome ? (
          <button
            aria-controls={detailId}
            aria-expanded={reopened}
            className="hover:bg-surface-2 flex min-h-9 w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
            onClick={toggle}
            type="button"
          >
            <Icon
              aria-hidden="true"
              className={cn("size-3.5 shrink-0", outcome.tone)}
              icon={outcome.icon}
            />
            <span aria-live="polite" className="shrink-0 font-medium">
              {outcome.text}
            </span>
            <span className="text-fg-3 min-w-0 flex-1 truncate">
              <InlineMarkdown text={plain.headline} />
            </span>
            <Icon
              aria-hidden="true"
              className={cn(
                "text-fg-4 ease-out-quint size-3 shrink-0 transition-transform duration-200",
                reopened && "rotate-90"
              )}
              icon={ArrowRight01Icon}
            />
          </button>
        ) : null}
      </Collapse>
      <Collapse id={detailId} open={waiting || reopened}>
        <div className={cn("px-3.5 pb-3", waiting ? "pt-3" : "pt-1.5")}>
          {waiting ? (
            <p className="text-fg-3 text-2xs mb-1.5 font-semibold tracking-[0.06em] uppercase">
              {author?.name ?? "The agent"} asks for your OK
            </p>
          ) : null}
          <ApprovalSummary plain={plain} />
        </div>
      </Collapse>
      <Collapse open={waiting}>
        <div className="px-3.5 pb-3">
          <ApprovalActions
            approvalId={approval.id}
            change={approval.change}
            destructive={plain.destructive}
            edit={plain.edit}
            no={plain.no}
            yes={plain.yes}
          />
        </div>
      </Collapse>
      <Collapse open={retryable}>
        <div className="px-3.5 pb-3">
          <ApprovalRetry approvalId={approval.id} asker={author?.name} />
        </div>
      </Collapse>
    </section>
  );
};
