import {
  ArrowRight01Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  RefreshIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useCallback, useId, useState } from "react";
import { InlineMarkdown } from "#/components/markdown.tsx";
import { ApprovalActions } from "#/components/thread/approval-actions.tsx";
import { RememberCard } from "#/components/thread/remember-card.tsx";
import { ChangeDiff } from "#/components/thread/timeline-cards.tsx";
import { Collapse } from "#/components/ui/collapse.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { ApprovalActivity, Participant } from "#/lib/thread-types.ts";

interface Outcome {
  icon: AppIcon;
  text: string;
  tone: string;
}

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
      return {
        icon: RefreshIcon,
        text:
          approval.supersededReason === "bypass"
            ? "No longer needed: this thread stopped asking"
            : "Replaced by a newer request below",
        tone: "text-fg-4",
      };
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
  if (approval.note !== undefined) {
    return <RememberCard approval={approval} note={approval.note} />;
  }
  const outcome = outcomeOf(approval, resolver);
  const waiting = outcome === null;

  return (
    <section
      aria-label={approval.question}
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
              <InlineMarkdown text={approval.question} />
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
            <p className="text-fg-3 text-2xs mb-1 font-semibold tracking-[0.06em] uppercase">
              Approval needed
              {approval.purpose ? (
                <span className="font-normal tracking-normal normal-case">
                  {" "}
                  · {approval.purpose}
                </span>
              ) : null}
            </p>
          ) : null}
          <h3 className="text-base font-semibold">
            <InlineMarkdown text={approval.question} />
          </h3>
          <p className="text-fg-2 mt-0.5 text-sm leading-[1.55]">
            <InlineMarkdown text={approval.detail} />
          </p>
          {approval.change ? <ChangeDiff change={approval.change} /> : null}
        </div>
      </Collapse>
      <Collapse open={waiting}>
        <div className="px-3.5 pb-3">
          <ApprovalActions
            approvalId={approval.id}
            canAlways={approval.canAlways}
            change={approval.change}
            note={
              <span className="text-fg-3 text-xs">
                {author?.name ?? "The agent"} is waiting on you
              </span>
            }
          />
        </div>
      </Collapse>
    </section>
  );
};
