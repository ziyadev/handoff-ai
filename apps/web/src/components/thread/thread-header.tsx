import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  ArrowDown01Icon,
  BotIcon,
  Clock01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { useCallback, useRef, useState } from "react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { StatusIcon, statusLabel } from "#/components/status-icon.tsx";
import { groupAgents } from "#/components/thread/agents-panel.tsx";
import { AssigneePicker } from "#/components/thread/assignee-picker.tsx";
import { ThreadCost } from "#/components/thread/thread-cost.tsx";
import { ParticipantAvatar } from "#/components/thread/thread-parts.tsx";
import { isAgent } from "#/components/thread/use-thread-state.ts";
import { confirmsWhenLive } from "#/components/threads/board/board-model.ts";
import type { PendingStatusMove } from "#/components/threads/confirm-status-dialog.tsx";
import { ConfirmStatusDialog } from "#/components/threads/confirm-status-dialog.tsx";
import type { ThreadPriority } from "#/components/threads/priority.tsx";
import {
  PriorityIcon,
  PriorityPicker,
  priorityLabel,
} from "#/components/threads/priority.tsx";
import type { ScheduleMode } from "#/components/threads/schedule-start.tsx";
import {
  ScheduledStartBadge,
  ScheduledStartControl,
} from "#/components/threads/schedule-start.tsx";
import { SourceIcon } from "#/components/threads/thread-row.tsx";
import { useSetThreadPriority } from "#/components/threads/thread-writes.ts";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type {
  HumanParticipant,
  Participant,
  ThreadDetail,
  ThreadStatus,
} from "#/lib/thread-types.ts";
import {
  listStatusGlyph,
  listStatusLabel,
  THREAD_STATUSES,
  toListStatus,
} from "#/lib/threads.ts";
import { isViewerId } from "#/lib/viewer.ts";
import { useCan } from "#/lib/workspace.ts";

const MAX_VISIBLE = 5;
const STACK_SIZE = 22;

/** Lead, specialists, then workers, then people with the viewer first. */
const stackOrder = (participants: Participant[]): Participant[] => {
  const humans = participants.filter(
    (item): item is HumanParticipant => item.kind === "human"
  );
  const { groups } = groupAgents(participants.filter(isAgent));
  return [
    ...groups.map((group) => group.orchestrator),
    ...groups.flatMap((group) => group.workers),
    ...humans.filter((item) => isViewerId(item.id)),
    ...humans.filter((item) => !isViewerId(item.id)),
  ];
};

/**
 * Overlapping avatars in one 22px box each. Every item gets its own stacking
 * slot, highest first: each avatar sits above the one after it, so its corner
 * badge (which hangs over the next avatar) is never covered. The +N chip is
 * lowest. The ring follows the avatar's own shape: round for people, the
 * silhouette (`--face-ring`) for agents. `--stack-ring` matches whatever sits behind the stack (hover fill included).
 */
const ParticipantStack = ({
  participants,
  onOpen,
}: {
  onOpen: () => void;
  participants: Participant[];
}) => {
  const ordered = stackOrder(participants);
  const shown = ordered.slice(0, MAX_VISIBLE);
  const extra = ordered.length - shown.length;
  const label = `${ordered.length} in this thread`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={`${label}: ${ordered.map((item) => item.name).join(", ")}`}
          className="group/stack hover:bg-surface-2 -my-0.5 flex items-center rounded-md p-0.5 transition-colors outline-none [--stack-ring:var(--background)] hover:[--stack-ring:var(--surface-2)] focus-visible:shadow-[0_0_0_2px_var(--ring)]"
          onClick={onOpen}
          type="button"
        >
          <span aria-hidden="true" className="flex items-center -space-x-1.5">
            {shown.map((item, index) => (
              <span
                className="relative grid shrink-0"
                key={item.id}
                style={{ zIndex: shown.length - index + 1 }}
              >
                <ParticipantAvatar
                  className="ring-2 ring-(--stack-ring) transition-[box-shadow] [--face-ring:var(--stack-ring)]"
                  participant={item}
                  size={STACK_SIZE}
                />
              </span>
            ))}
            {extra > 0 ? (
              <span
                className="bg-surface-2 group-hover/stack:bg-surface-3 text-fg-2 text-2xs relative grid size-[22px] shrink-0 place-items-center rounded-full font-semibold tabular-nums ring-2 ring-(--stack-ring) transition-[box-shadow]"
                style={{ zIndex: 1 }}
              >
                +{extra}
              </span>
            ) : null}
          </span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
};

const StatusOption = ({
  current,
  onSetStatus,
  status,
}: {
  current: boolean;
  onSetStatus: (status: ThreadStatus) => void;
  status: ThreadStatus;
}) => {
  const select = useCallback(() => {
    if (!current) {
      onSetStatus(status);
    }
  }, [current, onSetStatus, status]);
  return (
    <DropdownMenuItem onSelect={select}>
      <StatusIcon status={status} />
      {statusLabel[status]}
      {current ? (
        <Icon className="text-primary ml-auto" icon={Tick02Icon} />
      ) : null}
    </DropdownMenuItem>
  );
};

/**
 * DESIGN.md 5.9 status pill that opens a status picker (`thread:create`).
 * Closing (or parking) a thread whose agents are working asks first.
 */
const StatusControl = ({
  attention,
  live,
  onSchedule,
  onSetStatus,
  scheduled,
  status,
  threadKey,
}: {
  attention: "none" | "needs-you";
  /** An agent on the thread is working right now. */
  live: boolean;
  /** Opens the schedule picker; omitted when the thread can't be scheduled. */
  onSchedule?: () => void;
  onSetStatus: (status: ThreadStatus) => void;
  /** A start is already scheduled (the menu offers "Reschedule start…"). */
  scheduled: boolean;
  status: ThreadStatus;
  threadKey: string;
}) => {
  const canEdit = useCan("thread:create");
  const [pending, setPending] = useState<PendingStatusMove | null>(null);
  // Keep focus off the trigger when the menu hands over to the picker popover.
  const handingOver = useRef<boolean>(false);
  const schedule = useCallback(() => {
    handingOver.current = true;
  }, []);
  // Open the picker only once the menu has fully closed (it is modal: it holds
  // pointer events and focus until then, which dismissed the popover at once).
  const keepFocus = useCallback(
    (event: Event) => {
      if (handingOver.current) {
        handingOver.current = false;
        event.preventDefault();
        onSchedule?.();
      }
    },
    [onSchedule]
  );
  const request = useCallback(
    (next: ThreadStatus) => {
      if (live && confirmsWhenLive(next)) {
        setPending({ key: threadKey, status: next });
        return;
      }
      onSetStatus(next);
    },
    [live, onSetStatus, threadKey]
  );
  const confirm = useCallback(() => {
    if (pending) {
      onSetStatus(pending.status);
    }
    setPending(null);
  }, [onSetStatus, pending]);
  const cancel = useCallback(() => setPending(null), []);
  // Needs-you wins over "In progress" while the thread is open (as in the list).
  const shown = toListStatus(status, attention);
  const shownLabel = listStatusLabel[shown];
  const pill = (
    <>
      <StatusIcon className="size-3" status={listStatusGlyph[shown]} />
      {shownLabel}
    </>
  );
  if (!canEdit) {
    return <Badge>{pill}</Badge>;
  }
  return (
    <>
      <ConfirmStatusDialog
        onCancel={cancel}
        onConfirm={confirm}
        pending={pending}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            aria-label={`Status: ${shownLabel}. Change status`}
            className="text-fg-2 hover:bg-surface-2 data-[state=open]:bg-surface-3 inline-flex h-6.5 items-center gap-[5px] rounded-md border border-transparent bg-transparent px-2 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
            type="button"
          >
            {pill}
            <Icon
              aria-hidden="true"
              className="text-fg-3 size-3.5"
              icon={ArrowDown01Icon}
            />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-[200px]"
          onCloseAutoFocus={keepFocus}
        >
          <DropdownMenuLabel>Move thread to</DropdownMenuLabel>
          {THREAD_STATUSES.map((item) => (
            <StatusOption
              current={item === status}
              key={item}
              onSetStatus={request}
              status={item}
            />
          ))}
          {onSchedule ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={schedule}>
                <Icon icon={Clock01Icon} />
                {scheduled ? "Reschedule start…" : "Schedule start…"}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
};

/** Priority pill + picker (`thread:create`); read-only badge otherwise. */
const PriorityControl = ({
  priority,
  threadId,
}: {
  priority: ThreadPriority;
  threadId: Id<"threads"> | undefined;
}) => {
  const canEdit = useCan("thread:create");
  const setPriority = useSetThreadPriority();
  const change = useCallback(
    (next: ThreadPriority) => {
      if (threadId) {
        setPriority(threadId, next);
      }
    },
    [setPriority, threadId]
  );
  if (!(canEdit && threadId)) {
    return priority === "none" ? null : (
      <Badge>
        <PriorityIcon className="size-3" decorative priority={priority} />
        {priorityLabel[priority]}
      </Badge>
    );
  }
  return <PriorityPicker onChange={change} value={priority} variant="pill" />;
};

const SourceBadge = ({ source }: { source: ThreadDetail["source"] }) => {
  // A person opened it: the timeline already says who.
  if (source.icon === "manual") {
    return null;
  }
  const content = (
    <>
      {source.icon === "routine" ? (
        <SourceIcon source={source.icon} />
      ) : (
        <IntegrationIcon name={source.icon} size={12} />
      )}
      {source.label}
      {source.issueKey ? (
        <span className="text-fg-3 font-mono text-[11px] font-normal">
          {source.issueKey}
        </span>
      ) : null}
    </>
  );
  if (source.icon === "routine" && source.routineId) {
    return (
      <Badge asChild>
        <Link
          className="hover:bg-surface-3 transition-colors"
          params={{ routineId: source.routineId }}
          to="/routines/$routineId"
        >
          {content}
        </Link>
      </Badge>
    );
  }
  if (!source.url) {
    return <Badge>{content}</Badge>;
  }
  return (
    <Badge asChild>
      <a
        className="hover:bg-surface-3 transition-colors"
        href={source.url}
        rel="noopener noreferrer"
        target="_blank"
      >
        {content}
      </a>
    </Badge>
  );
};

/**
 * The thread's attention: the backend's flag when the detail carries it, else
 * whether any agent on the thread is waiting for a person.
 */
const threadAttention = (
  thread: ThreadDetail,
  participants: Participant[]
): "none" | "needs-you" => {
  if (thread.attention) {
    return thread.attention;
  }
  return participants.some(
    (participant) => isAgent(participant) && participant.status === "needs-you"
  )
    ? "needs-you"
    : "none";
};

interface ThreadHeaderProps {
  onOpenPanel: () => void;
  onSetStatus: (status: ThreadStatus) => void;
  participants: Participant[];
  thread: ThreadDetail;
  threadId?: Id<"threads">;
}

export const ThreadHeader = ({
  thread,
  participants,
  onOpenPanel,
  onSetStatus,
  threadId,
}: ThreadHeaderProps) => {
  const attention = threadAttention(thread, participants);
  const live = participants.some(
    (participant) => isAgent(participant) && participant.status === "working"
  );
  const canSchedule = useCan("thread:create");
  const [scheduleMode, setScheduleMode] = useState<ScheduleMode>("closed");
  const openPicker = useCallback(() => setScheduleMode("pick"), []);
  const inBacklog = thread.status === "backlog";
  const scheduledAt = inBacklog ? thread.scheduledStartAt : undefined;
  const schedulable = canSchedule && inBacklog && threadId !== undefined;
  const statusControl = (
    <StatusControl
      attention={attention}
      live={live}
      onSchedule={schedulable ? openPicker : undefined}
      onSetStatus={onSetStatus}
      scheduled={scheduledAt !== undefined}
      status={thread.status}
      threadKey={thread.key}
    />
  );
  return (
    <header className="max-nav:px-4 max-nav:pt-4 flex shrink-0 flex-col gap-2.5 border-b px-6 pt-5 pb-3.5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-fg-3 mb-1 font-mono text-[11px]">{thread.key}</p>
          <h1 className="text-xl leading-[1.3] font-semibold tracking-[-0.018em] text-balance">
            {thread.title}
          </h1>
        </div>
        <Button
          className="wide:hidden shrink-0"
          onClick={onOpenPanel}
          size="sm"
          variant="secondary"
        >
          <Icon icon={BotIcon} />
          Agents
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-x-1 gap-y-2">
        {schedulable ? (
          <ScheduledStartControl
            at={scheduledAt}
            mode={scheduleMode}
            onModeChange={setScheduleMode}
            threadId={threadId}
          >
            {statusControl}
          </ScheduledStartControl>
        ) : (
          <>
            {statusControl}
            {scheduledAt === undefined ? null : (
              <ScheduledStartBadge at={scheduledAt} />
            )}
          </>
        )}
        <PriorityControl priority={thread.priority} threadId={threadId} />
        {threadId ? <AssigneePicker threadId={threadId} /> : null}
        <SourceBadge source={thread.source} />
        <span className="text-fg-2 flex items-center gap-1.5 text-xs">
          <IntegrationIcon name="github" size={12} />
          <span className="font-mono text-[11px]">{thread.repo}</span>
        </span>
        <ThreadCost budget={thread.budget} participants={participants} />
        <span className="text-fg-3 text-xs max-sm:hidden">
          Opened {thread.opened}
        </span>
        <span className="ml-auto">
          <ParticipantStack onOpen={onOpenPanel} participants={participants} />
        </span>
      </div>
    </header>
  );
};
