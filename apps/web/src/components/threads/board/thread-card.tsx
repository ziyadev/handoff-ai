import { useDraggable } from "@dnd-kit/core";
import { MoreHorizontalIcon, MoveToIcon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useCallback } from "react";
import { StatusIcon } from "#/components/status-icon.tsx";
import { AssigneeAvatar } from "#/components/thread/assignee-avatar.tsx";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import { formatUsd } from "#/components/thread/thread-parts.tsx";
import type { BoardCard } from "#/components/threads/board/board-model.ts";
import {
  boardStatusLabel,
  MOVE_TARGETS,
} from "#/components/threads/board/board-model.ts";
import { CardAvatars } from "#/components/threads/board/card-avatars.tsx";
import {
  PlanProgress,
  RepoChip,
  WorkingChip,
} from "#/components/threads/board/card-chips.tsx";
import type { ThreadPriority } from "#/components/threads/priority.tsx";
import {
  PriorityIcon,
  PriorityRadioItems,
} from "#/components/threads/priority.tsx";
import { ScheduledStartBadge } from "#/components/threads/schedule-start.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { ThreadStatus } from "#/lib/thread-types.ts";
import { threadParam } from "#/lib/threads.ts";

// DESIGN.md 5.7 kanban card for a thread: label row (working, needs you,
// repository), title, plan progress, then key, priority, cost and the lead +
// worker avatars. Drag it to another column, or use its "…" menu (the
// keyboard path) to move it or change its priority.

export interface CardActions {
  /** Absent without `thread:create`: the card is read-only. */
  onMove?: (card: BoardCard, status: ThreadStatus) => void;
  onPriority?: (card: BoardCard, priority: ThreadPriority) => void;
}

const isClosed = (status: ThreadStatus) =>
  status === "done" || status === "cancelled";

const costTitle = (card: BoardCard) =>
  card.budgetLimitUsd > 0
    ? `Spent ${formatUsd(card.costUsd)} of ${formatUsd(card.budgetLimitUsd)}`
    : `Spent ${formatUsd(card.costUsd)}`;

/** The card's content; also the drag ghost. */
export const ThreadCardBody = ({ card }: { card: BoardCard }) => {
  const needsYou = card.attention === "needs-you" && !isClosed(card.status);
  const hasLabels = card.live || needsYou || card.repoFullName !== undefined;
  return (
    <>
      {hasLabels ? (
        <span className="flex min-w-0 flex-wrap items-center gap-1 pr-7">
          {needsYou ? <Badge variant="brand">Needs you</Badge> : null}
          {card.live ? <WorkingChip /> : null}
          {card.repoFullName ? <RepoChip fullName={card.repoFullName} /> : null}
        </span>
      ) : null}
      <span
        className={cn(
          "text-base leading-[1.4] font-[450] break-words",
          isClosed(card.status) && "text-fg-3 line-through",
          hasLabels ? null : "pr-7"
        )}
      >
        {card.title}
      </span>
      {card.planTotal > 0 ? (
        <PlanProgress done={card.planDone} total={card.planTotal} />
      ) : null}
      <span className="text-fg-3 flex min-w-0 items-center gap-2.5 text-xs">
        <span className="font-mono text-[12px]">{card.key}</span>
        <PriorityIcon priority={card.priority} />
        {card.scheduledStartAt === undefined ? null : (
          <ScheduledStartBadge
            at={card.scheduledStartAt}
            className="min-w-0 overflow-hidden"
          />
        )}
        <span className="shrink-0 tabular-nums" title={costTitle(card)}>
          <span className="sr-only">Cost </span>
          {formatUsd(card.costUsd)}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          <CardAvatars card={card} />
          <AssigneeAvatar size={20} userId={card.assigneeUserId} />
        </span>
      </span>
    </>
  );
};

export const CARD_CLASS =
  "bg-card shadow-card flex flex-col gap-2 rounded-lg px-3 py-2.5 text-left";

/** The ghost under the pointer while dragging (DESIGN.md 5.7). */
export const ThreadCardGhost = ({ card }: { card: BoardCard }) => (
  <div className={cn(CARD_CLASS, "shadow-drag w-[268px] rotate-[1.5deg]")}>
    <ThreadCardBody card={card} />
  </div>
);

const MoveItem = ({
  card,
  onMove,
  status,
}: {
  card: BoardCard;
  onMove: NonNullable<CardActions["onMove"]>;
  status: ThreadStatus;
}) => {
  const select = useCallback(
    () => onMove(card, status),
    [card, onMove, status]
  );
  return (
    <DropdownMenuItem onSelect={select}>
      <StatusIcon status={status} />
      {boardStatusLabel[status]}
    </DropdownMenuItem>
  );
};

const CardMenu = ({
  card,
  onMove,
  onPriority,
}: {
  card: BoardCard;
  onMove: NonNullable<CardActions["onMove"]>;
  onPriority: NonNullable<CardActions["onPriority"]>;
}) => {
  const changePriority = useCallback(
    (priority: ThreadPriority) => onPriority(card, priority),
    [card, onPriority]
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={`Actions for ${card.key}`}
          className="text-fg-2"
          size="icon-xs"
          variant="ghost"
        >
          <Icon icon={MoreHorizontalIcon} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[200px]">
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Icon icon={MoveToIcon} />
            Move to…
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-[180px]">
            {MOVE_TARGETS.filter((status) => status !== card.status).map(
              (status) => (
                <MoveItem
                  card={card}
                  key={status}
                  onMove={onMove}
                  status={status}
                />
              )
            )}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <PriorityIcon decorative priority={card.priority} />
            Priority
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-[180px]">
            <DropdownMenuLabel>Priority</DropdownMenuLabel>
            <PriorityRadioItems
              onChange={changePriority}
              value={card.priority}
            />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

interface ThreadCardProps extends CardActions {
  card: BoardCard;
}

export const ThreadCard = ({ card, onMove, onPriority }: ThreadCardProps) => {
  const editable = onMove !== undefined && onPriority !== undefined;
  const { listeners, setNodeRef, isDragging } = useDraggable({
    id: card._id,
    data: { card },
    disabled: !editable,
  });
  return (
    <li
      className={cn(
        "group relative transition-opacity",
        isDragging && "opacity-35"
      )}
      ref={setNodeRef}
      {...listeners}
    >
      <ThreadLink
        className={cn(
          CARD_CLASS,
          "transition-shadow duration-180 outline-none hover:shadow-[0_2px_6px_-2px_rgba(0,0,0,.08),0_0_0_1px_var(--border-strong)] focus-visible:shadow-[0_0_0_2px_var(--ring)]",
          editable && "cursor-pointer"
        )}
        draggable={false}
        threadId={threadParam(card.key)}
      >
        <ThreadCardBody card={card} />
      </ThreadLink>
      {editable ? (
        <div className="bg-card absolute top-1.5 right-1.5 rounded-md p-px opacity-0 shadow-[0_0_0_1px_var(--border)] transition-opacity group-hover:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100 pointer-coarse:opacity-100">
          <CardMenu card={card} onMove={onMove} onPriority={onPriority} />
        </div>
      ) : null}
    </li>
  );
};
