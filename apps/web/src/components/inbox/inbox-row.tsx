import {
  PlugSocketIcon,
  RepeatIcon,
  UserAdd01Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { KeyboardEvent } from "react";
import { useCallback } from "react";
import { InlineMarkdown } from "#/components/markdown.tsx";
import { ParticipantAvatar } from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { inboxTitle } from "#/lib/approval-summary.ts";
import type { InboxView } from "#/lib/inbox.ts";
import { actionText, actorParticipant, subjectOf } from "#/lib/inbox.ts";
import { useNow } from "#/lib/signals.ts";
import { formatAgoAt } from "#/lib/threads.ts";

interface StateBadgeInfo {
  label: string;
  variant: "green" | "red" | "default";
}

/** A superseded ask's badge, by why it was superseded. */
const SUPERSEDED_LABELS = {
  bypass: "Withdrawn",
  interrupted: "Stopped",
  newer: "Replaced",
} as const;

/** Approved / Denied / Recovered once an item no longer needs anyone. */
export const stateBadgeOf = (item: InboxView): StateBadgeInfo | null => {
  if (item.detail?.kind === "approval") {
    if (item.detail.state === "approved") {
      return { label: "Approved", variant: "green" };
    }
    if (item.detail.state === "denied") {
      return { label: "Denied", variant: "red" };
    }
    if (item.detail.state === "superseded") {
      return {
        label: SUPERSEDED_LABELS[item.detail.supersededReason ?? "newer"],
        variant: "default",
      };
    }
    return null;
  }
  if (item.kind === "failure" && item.resolvedAt !== undefined) {
    return { label: "Recovered", variant: "default" };
  }
  if (item.kind === "routine" && item.resolvedAt !== undefined) {
    return { label: "Running again", variant: "default" };
  }
  return null;
};

export const StateBadge = ({ item }: { item: InboxView }) => {
  const badge = stateBadgeOf(item);
  return badge ? <Badge variant={badge.variant}>{badge.label}</Badge> : null;
};

/** Icon chip for the kinds that read differently from a thread update. */
const KindChip = ({ item }: { item: InboxView }) => {
  if (item.kind === "assignment") {
    return (
      <Icon
        aria-label="Assignment"
        className="text-fg-3 size-3 shrink-0"
        icon={UserAdd01Icon}
        role="img"
      />
    );
  }
  if (item.kind === "connection") {
    const limited =
      item.detail?.kind === "connection" &&
      item.detail.errorCode === "usage_limit";
    return (
      <Icon
        aria-label={limited ? "Usage limit" : "Needs a connection"}
        className="text-brand size-3 shrink-0"
        icon={PlugSocketIcon}
        role="img"
      />
    );
  }
  if (item.kind === "routine") {
    return (
      <Icon
        aria-label="Routine"
        className="text-fg-3 size-3 shrink-0"
        icon={RepeatIcon}
        role="img"
      />
    );
  }
  return null;
};

interface InboxRowProps {
  item: InboxView;
  /** Arrow-key navigation between rows (set by the list). */
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onSelect: (item: InboxView) => void;
  selected: boolean;
}

// DESIGN.md 5.17 notification row; unread rows get a faint brand wash.
export const InboxRow = ({
  item,
  selected,
  onSelect,
  onKeyDown,
}: InboxRowProps) => {
  const now = useNow();
  const unread = item.readAt === undefined;
  const choose = useCallback(() => onSelect(item), [item, onSelect]);
  const subject = subjectOf(item);

  return (
    <button
      aria-current={selected ? "true" : undefined}
      className={cn(
        "hover:bg-surface-2 nav:pr-4 nav:pl-6 flex w-full items-start gap-3 px-3.5 py-[11px] text-left transition-colors",
        unread && "bg-[color-mix(in_srgb,var(--brand)_3.5%,transparent)]",
        selected && "bg-surface-2 shadow-[inset_2px_0_0_var(--brand)]"
      )}
      data-inbox-row={item._id}
      onClick={choose}
      onKeyDown={onKeyDown}
      type="button"
    >
      <ParticipantAvatar
        className="mt-px"
        participant={actorParticipant(item.actor)}
        size={22}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-sm">
          <span className="min-w-0 truncate">
            <span className="font-medium">{item.actor.name}</span>{" "}
            <span className="text-fg-2">{actionText(item)}</span>
          </span>
          <span className="text-fg-3 ml-auto shrink-0 text-xs tabular-nums">
            {formatAgoAt(item.createdAt, now)}
          </span>
          <span
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              unread ? "bg-brand" : "bg-transparent"
            )}
          >
            {unread ? <span className="sr-only">Unread</span> : null}
          </span>
        </span>
        <span
          className={cn(
            "line-clamp-2 text-base leading-[1.45]",
            unread ? "font-medium" : "text-fg-2"
          )}
        >
          <InlineMarkdown text={inboxTitle(item)} />
        </span>
        {item.kind === "assignment" && item.preview ? (
          <span className="text-fg-2 line-clamp-2 text-sm leading-[1.45]">
            <InlineMarkdown text={item.preview} />
          </span>
        ) : null}
        <span className="text-fg-3 flex min-w-0 items-center gap-2 text-xs">
          <KindChip item={item} />
          <span className="shrink-0 font-mono text-[12px]">{subject.key}</span>
          <span className="truncate">{subject.title}</span>
          <span className="ml-auto shrink-0">
            <StateBadge item={item} />
          </span>
        </span>
      </span>
    </button>
  );
};

const SKELETON_ROWS = ["a", "b", "c", "d"] as const;

/** Placeholder rows at the notification row's height (DESIGN.md 5.18). */
export const InboxRowsSkeleton = () => (
  <div aria-busy="true">
    <span className="sr-only">Loading inbox</span>
    {SKELETON_ROWS.map((key) => (
      <div
        className="border-divider nav:pr-4 nav:pl-6 flex items-start gap-3 border-t px-3.5 py-[11px] first:border-t-0"
        key={key}
      >
        <Skeleton className="size-[24px] shrink-0 rounded-full" />
        <div className="flex flex-1 flex-col gap-1.5">
          <Skeleton className="rounded-pill h-3 w-[min(200px,60%)]" />
          <Skeleton className="rounded-pill h-3.5 w-[min(300px,85%)]" />
          <Skeleton className="rounded-pill h-3 w-[min(160px,40%)]" />
        </div>
      </div>
    ))}
  </div>
);
