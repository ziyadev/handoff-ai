import { cn } from "cn";
import { useCallback } from "react";
import type { Resolution } from "#/components/inbox/use-inbox.ts";
import { ParticipantAvatar } from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import type { InboxItem } from "#/lib/mock-inbox.ts";
import { formatAgo, mockThreads } from "#/lib/mock-threads.ts";
import { useParticipant, useViewer, withViewerMentions } from "#/lib/viewer.ts";

export const threadFor = (item: InboxItem) =>
  mockThreads.find((thread) => thread.id === item.threadId);

/** "asks for approval", "mentioned you", ... after the author's name. */
export const actionText = (item: InboxItem): string => {
  if (item.kind === "approval") {
    return "asks for approval";
  }
  if (item.kind === "mention") {
    return "mentioned you";
  }
  if (item.kind === "review") {
    return `opened PR #${item.number}`;
  }
  return item.variant === "failed" ? "failed" : "is stalled";
};

/** The line a human scans for: the question, PR title or failure reason. */
export const headline = (item: InboxItem): string => {
  if (item.kind === "approval") {
    return item.question;
  }
  if (item.kind === "mention") {
    return item.body;
  }
  if (item.kind === "review") {
    return item.title;
  }
  return item.reason;
};

const resolutionBadge: Record<
  Resolution,
  { label: string; variant: "green" | "red" | "default" }
> = {
  approved: { label: "Approved", variant: "green" },
  denied: { label: "Denied", variant: "red" },
  retried: { label: "Retrying", variant: "default" },
};

export const ResolutionBadge = ({
  resolution,
}: {
  resolution: Resolution | undefined;
}) => {
  if (!resolution) {
    return null;
  }
  const { label, variant } = resolutionBadge[resolution];
  return <Badge variant={variant}>{label}</Badge>;
};

interface InboxRowProps {
  item: InboxItem;
  onSelect: (id: string) => void;
  resolution: Resolution | undefined;
  selected: boolean;
}

// DESIGN.md 5.17 notification row; unread rows get a faint brand wash.
export const InboxRow = ({
  item,
  selected,
  resolution,
  onSelect,
}: InboxRowProps) => {
  const author = useParticipant(item.authorId);
  const viewer = useViewer();
  const thread = threadFor(item);
  const choose = useCallback(() => onSelect(item.id), [item.id, onSelect]);

  return (
    <button
      aria-current={selected ? "true" : undefined}
      className={cn(
        "hover:bg-surface-2 flex w-full items-start gap-3 px-3.5 py-[11px] text-left transition-colors",
        item.unread && "bg-[color-mix(in_srgb,var(--brand)_3.5%,transparent)]",
        selected && "bg-surface-2 shadow-[inset_2px_0_0_var(--brand)]"
      )}
      onClick={choose}
      type="button"
    >
      <ParticipantAvatar className="mt-px" participant={author} size={22} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-sm">
          <span className="min-w-0 truncate">
            <span className="font-medium">{author?.name}</span>{" "}
            <span className="text-fg-2">{actionText(item)}</span>
          </span>
          <span className="text-fg-3 ml-auto shrink-0 text-xs tabular-nums">
            {formatAgo(item.minutesAgo)}
          </span>
          <span
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              item.unread ? "bg-brand" : "bg-transparent"
            )}
          >
            {item.unread ? <span className="sr-only">Unread</span> : null}
          </span>
        </span>
        <span
          className={cn(
            "line-clamp-2 text-base leading-[1.45]",
            item.unread ? "font-medium" : "text-fg-2"
          )}
        >
          {withViewerMentions(headline(item), viewer)}
        </span>
        <span className="text-fg-3 flex min-w-0 items-center gap-2 text-xs">
          <span className="shrink-0 font-mono text-[11px]">{thread?.key}</span>
          <span className="truncate">{thread?.title}</span>
          <span className="ml-auto shrink-0">
            <ResolutionBadge resolution={resolution} />
          </span>
        </span>
      </span>
    </button>
  );
};
