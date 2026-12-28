import { useCallback, useMemo } from "react";
import { InlineMarkdown } from "#/components/markdown.tsx";
import { ApprovalActions } from "#/components/thread/approval-actions.tsx";
import { PresenceRow, ROW_EXIT_MS } from "#/components/thread/presence-row.tsx";
import type { PresenceTiming } from "#/components/thread/use-presence-transition.ts";
import { usePresenceTransition } from "#/components/thread/use-presence-transition.ts";
import { plainApproval } from "#/lib/approval-summary.ts";
import type { ApprovalActivity, Participant } from "#/lib/thread-types.ts";

// The approvals an agent is waiting on whose cards are out of sight, pinned
// above the thread composer so an ask is always where people are. While a
// card can be seen it is the only place to answer (use-offscreen-cards.ts).
// Same brand tint as the timeline's ApprovalCard (DESIGN.md 5.6).

interface PendingApprovalRowProps {
  approval: ApprovalActivity;
  author: Participant | undefined;
  onShow: (id: string) => void;
}

const PendingApprovalRow = ({
  approval,
  author,
  onShow,
}: PendingApprovalRowProps) => {
  const labelId = `${approval.id}-pinned`;
  const show = useCallback(() => onShow(approval.id), [approval.id, onShow]);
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
    <fieldset
      aria-labelledby={labelId}
      className="border-brand-line mb-2 flex items-center gap-x-3 gap-y-1.5 rounded-xl border bg-[color-mix(in_srgb,var(--brand)_3.5%,var(--background))] py-1.5 pr-2 pl-3 max-sm:flex-wrap"
    >
      <button
        className="min-w-0 flex-1 truncate rounded-sm text-left text-sm outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)] max-sm:basis-full"
        id={labelId}
        onClick={show}
        title="Show in the task"
        type="button"
      >
        <span className="text-fg-3">{author?.name ?? "The agent"} asks: </span>
        <span className="font-medium">
          <InlineMarkdown text={plain.headline} />
        </span>
      </button>
      <ApprovalActions
        approvalId={approval.id}
        canAlways={approval.canAlways}
        change={approval.change}
        compact
        destructive={plain.destructive}
        no={plain.no}
        yes={plain.yes}
      />
    </fieldset>
  );
};

const timing: PresenceTiming<ApprovalActivity> = {
  exitMs: ROW_EXIT_MS,
  minVisibleMs: 0,
  showAfterMs: 0,
};

interface PendingApprovalBarProps {
  approvals: readonly ApprovalActivity[];
  byId: ReadonlyMap<string, Participant>;
  /** Scrolls to the approval's card. */
  onShow: (id: string) => void;
}

/** Pending approvals whose cards can't be seen, newest last. */
export const PendingApprovalBar = ({
  approvals,
  byId,
  onShow,
}: PendingApprovalBarProps) => {
  const rows = usePresenceTransition(
    approvals.map((approval) => ({ key: approval.id, value: approval })),
    approvals
      .map(({ canAlways, id, question }) => `${id}|${canAlways}|${question}`)
      .join(),
    timing
  );
  if (rows.length === 0) {
    return null;
  }
  return (
    <section aria-label="Waiting for your approval">
      {rows.map((row) => (
        <PresenceRow key={row.key} state={row.state}>
          <PendingApprovalRow
            approval={row.value}
            author={byId.get(row.value.authorId)}
            onShow={onShow}
          />
        </PresenceRow>
      ))}
    </section>
  );
};
