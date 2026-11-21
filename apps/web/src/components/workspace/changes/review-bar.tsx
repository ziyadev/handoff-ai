import { cn } from "cn";
import { CheckIcon, MessageSquareIcon, UndoIcon } from "lucide-react";
import { useCallback } from "react";
import { Button } from "#/components/ui/button.tsx";
import { plural } from "#/components/workspace/changes/changes-model.ts";
import type { ReviewVerdict } from "#/lib/thread-types.ts";

interface ReviewBarProps {
  agent: string;
  /** The viewer drives the session: comments wait for hand-back. */
  driving: boolean;
  onSubmit: (verdict: ReviewVerdict) => void;
  pending: number;
}

/**
 * Sticky footer of the diff column: "N pending comments" and the review
 * verdicts. While the viewer drives, the comments queue for the hand-back.
 */
export const ReviewBar = ({
  agent,
  driving,
  onSubmit,
  pending,
}: ReviewBarProps) => {
  const comment = useCallback(() => onSubmit("comment"), [onSubmit]);
  const requestChanges = useCallback(
    () => onSubmit("request-changes"),
    [onSubmit]
  );
  const approve = useCallback(() => onSubmit("approve"), [onSubmit]);
  const none = pending === 0;
  const summary = none
    ? "No pending comments"
    : plural(pending, "pending comment");
  return (
    <section
      aria-label="Review"
      className="bg-background flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-t px-3 py-1.5 sm:px-4"
    >
      <p
        aria-live="polite"
        className={cn(
          "flex min-w-0 items-center gap-1.5 text-sm",
          none ? "text-fg-3" : "text-foreground font-medium"
        )}
      >
        <MessageSquareIcon
          aria-hidden="true"
          className={cn("size-3.5", none ? "text-fg-4" : "text-brand")}
          strokeWidth={1.8}
        />
        <span className="tabular-nums">{summary}</span>
        {driving && !none ? (
          <span className="text-fg-3 hidden font-normal md:inline">
            · {agent} gets them when you hand back
          </span>
        ) : null}
      </p>
      <div className="ml-auto flex items-center gap-1.5">
        {driving ? (
          <Button disabled={none} onClick={comment} size="sm">
            <UndoIcon strokeWidth={1.8} />
            Queue for hand-back
          </Button>
        ) : (
          <>
            <Button
              disabled={none}
              onClick={comment}
              size="sm"
              variant="secondary"
            >
              Comment
            </Button>
            <Button
              disabled={none}
              onClick={requestChanges}
              size="sm"
              variant="secondary"
            >
              Request changes
            </Button>
            <Button onClick={approve} size="sm">
              <CheckIcon strokeWidth={2} />
              Approve
            </Button>
          </>
        )}
      </div>
    </section>
  );
};
