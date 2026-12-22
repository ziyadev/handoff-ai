import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { AutoApproveRule } from "@handoff/backend/convex/threadModel";
import { CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useMutation } from "convex/react";
import { useCallback } from "react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import { autoApproveText } from "#/lib/auto-approve.ts";
import { threadErrorMessage } from "#/lib/threads.ts";
import { useCan } from "#/lib/workspace.ts";

const RuleRow = ({
  canRevoke,
  index,
  onRevoke,
  rule,
}: {
  canRevoke: boolean;
  index: number;
  onRevoke: (index: number) => void;
  rule: AutoApproveRule;
}) => {
  const text = autoApproveText(rule);
  const revoke = useCallback(() => onRevoke(index), [index, onRevoke]);
  return (
    <li className="flex min-h-8 items-center gap-2 px-2 text-sm">
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{text}</span>
      {canRevoke ? (
        <Button
          aria-label={`Ask again: ${text}`}
          onClick={revoke}
          size="sm"
          variant="ghost"
        >
          Ask again
        </Button>
      ) : null}
    </li>
  );
};

/**
 * What people chose to always allow in a thread, with a way back for each.
 * Renders nothing when there is none.
 */
export const AutoAllowedChip = ({
  threadId,
  threadKey,
}: {
  threadId: Id<"threads">;
  /** `HND-12`: shares the thread page's own subscription. */
  threadKey: string;
}) => {
  const { data } = useQuery(convexQuery(api.threads.get, { key: threadKey }));
  const canRevoke = useCan("thread:create");
  const revoke = useMutation(api.threads.revokeAutoApprove);
  const onRevoke = useCallback(
    (index: number) => {
      revoke({ threadId, index }).catch((error: unknown) => {
        toast.error(
          threadErrorMessage(error, "Couldn't change that. Try again.")
        );
      });
    },
    [revoke, threadId]
  );
  const rules = data?.thread.autoApprove ?? [];
  if (rules.length === 0) {
    return null;
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          className="text-fg-2 hover:bg-surface-2 hover:text-foreground data-[state=open]:bg-surface-2 inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
          type="button"
        >
          <Icon className="size-3.5" icon={CheckmarkCircle02Icon} />
          {rules.length} always allowed
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[300px]">
        <p className="text-fg-3 px-2 pt-1.5 pb-1 text-xs">
          Agents do these in this thread without asking
        </p>
        <ul>
          {rules.map((rule, index) => (
            <RuleRow
              canRevoke={canRevoke}
              index={index}
              key={`${rule.kind}:${rule.tool ?? ""}`}
              onRevoke={onRevoke}
              rule={rule}
            />
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
};
