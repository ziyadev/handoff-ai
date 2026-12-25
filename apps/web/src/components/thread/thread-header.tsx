import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  ArrowDown01Icon,
  Clock01Icon,
  FolderOpenIcon,
  InformationCircleIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useCallback, useMemo, useRef, useState } from "react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { RepoKindIcon } from "#/components/repositories/repo-kind-icon.tsx";
import { StatusIcon, statusLabel } from "#/components/status-icon.tsx";
import { groupAgents } from "#/components/thread/agents-panel.tsx";
import { AssigneePicker } from "#/components/thread/assignee-picker.tsx";
import {
  CostWarning,
  costNeedsLook,
  ThreadCost,
} from "#/components/thread/thread-cost.tsx";
import { ParticipantAvatar } from "#/components/thread/thread-parts.tsx";
import { useLiveAgents } from "#/components/thread/use-live-agents.ts";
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
import { ResearchTag } from "#/components/threads/research-tag.tsx";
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
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { useOpenFolder } from "#/lib/open-folder.ts";
import { useRepoLabel } from "#/lib/repositories.ts";
import { isFolderless, statusLabelFor } from "#/lib/thread-kind.ts";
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
 * Avatars side by side in one 22px box each, agents showing what they are
 * doing. Nothing overlaps, so every mark stays readable.
 */
const ParticipantStack = ({
  participants,
  threadId,
  onOpen,
}: {
  onOpen: () => void;
  participants: Participant[];
  threadId: Id<"threads"> | undefined;
}) => {
  const agents = useMemo(() => participants.filter(isAgent), [participants]);
  const live = useLiveAgents(agents, threadId);
  const ordered = stackOrder([
    ...live,
    // The desktop app's one person needn't see their own face here.
    ...(IS_DESKTOP ? [] : participants.filter((item) => !isAgent(item))),
  ]);
  const shown = ordered.slice(0, MAX_VISIBLE);
  const extra = ordered.length - shown.length;
  const label = `${ordered.length} in this task`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={`${label}: ${ordered.map((item) => item.name).join(", ")}`}
          className="group/stack hover:bg-surface-2 -my-0.5 flex items-center rounded-md p-0.5 transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
          onClick={onOpen}
          type="button"
        >
          <span aria-hidden="true" className="flex items-center gap-1">
            {shown.map((item) => (
              <ParticipantAvatar
                key={item.id}
                participant={item}
                showState
                size={STACK_SIZE}
              />
            ))}
            {extra > 0 ? (
              <span className="bg-surface-2 group-hover/stack:bg-surface-3 text-fg-2 text-2xs relative grid size-[24px] shrink-0 place-items-center rounded-full font-semibold tabular-nums">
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
  folderless,
  live,
  onSchedule,
  onSetStatus,
  scheduled,
  status,
  threadKey,
}: {
  attention: "none" | "needs-you";
  /** No folder or repository: "In review" reads "Findings ready". */
  folderless: boolean;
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
  const shownLabel = statusLabelFor(shown, listStatusLabel[shown], folderless);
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
          <DropdownMenuLabel>Move task to</DropdownMenuLabel>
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
        <span className="text-fg-3 font-mono text-[12px] font-normal">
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

/** Where the work happens: the folder or repository, or "Research" without one. */
const RepoTag = ({ hasFolder, repo }: { hasFolder: boolean; repo: string }) => {
  if (isFolderless({ hasFolder })) {
    return <ResearchTag />;
  }
  if (IS_DESKTOP && repo.startsWith("local/")) {
    return <OpenFolderChip repo={repo} />;
  }
  return <RepoName repo={repo} />;
};

const RepoName = ({ repo }: { repo: string }) => {
  const repoLabel = useRepoLabel();
  return (
    <span className="text-fg-3 flex min-w-0 items-center gap-1.5 text-xs">
      <RepoKindIcon size={12} />
      <span className="truncate font-mono text-[12px]">{repoLabel(repo)}</span>
    </span>
  );
};

/** Desktop app: the thread's folder, a click shows it in the file manager. */
const OpenFolderChip = ({ repo }: { repo: string }) => {
  const { open, pending } = useOpenFolder();
  const repoLabel = useRepoLabel();
  const onClick = useCallback(() => open(repo), [open, repo]);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          className="text-fg-3 hover:bg-surface-2 hover:text-foreground flex h-6 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-xs transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)] disabled:opacity-60"
          disabled={pending}
          onClick={onClick}
          type="button"
        >
          <Icon className="size-3.5 shrink-0" icon={FolderOpenIcon} />
          <span className="truncate font-mono text-[12px]">
            {repoLabel(repo)}
          </span>
        </button>
      </TooltipTrigger>
      <TooltipContent>Open folder</TooltipContent>
    </Tooltip>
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

const DetailRow = ({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) => (
  <div className="flex min-h-8 items-center gap-3">
    <dt className="text-fg-3 w-20 shrink-0 text-sm">{label}</dt>
    <dd className="flex min-w-0 flex-1 items-center text-sm">{children}</dd>
  </div>
);

/** Everything about the thread that isn't needed at a glance. */
const ThreadDetails = ({
  participants,
  thread,
  threadId,
}: Pick<ThreadHeaderProps, "participants" | "thread" | "threadId">) => (
  <Popover>
    <PopoverTrigger asChild>
      <Button
        aria-label={
          IS_DESKTOP
            ? "Task details: priority, cost"
            : "Task details: priority, assignee, cost"
        }
        className="text-fg-3 data-[state=open]:bg-surface-2 data-[state=open]:text-foreground size-7 shrink-0"
        size="icon-sm"
        variant="ghost"
      >
        <Icon className="size-4" icon={InformationCircleIcon} />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" className="w-80 p-3">
      <dl className="flex flex-col">
        <DetailRow label="Task">
          <span className="font-mono text-xs">{thread.key}</span>
          <span className="text-fg-3 ml-auto text-xs">
            Opened {thread.opened}
          </span>
        </DetailRow>
        <DetailRow label="Priority">
          <span className="-ml-2">
            <PriorityControl priority={thread.priority} threadId={threadId} />
          </span>
        </DetailRow>
        {threadId && !IS_DESKTOP ? (
          <DetailRow label="Assignee">
            <span className="-ml-1.5">
              <AssigneePicker threadId={threadId} />
            </span>
          </DetailRow>
        ) : null}
        {thread.source.icon === "manual" ? null : (
          <DetailRow label="Source">
            <SourceBadge source={thread.source} />
          </DetailRow>
        )}
      </dl>
      <div className="border-divider mt-2 border-t pt-3">
        <ThreadCost budget={thread.budget} participants={participants} />
      </div>
    </PopoverContent>
  </Popover>
);

interface ThreadHeaderProps {
  onOpenPanel: () => void;
  onSetStatus: (status: ThreadStatus) => void;
  participants: Participant[];
  thread: ThreadDetail;
  threadId?: Id<"threads">;
}

/**
 * Title, status, repository and who is in the thread; the rest is one click
 * away in the details. The key is in the breadcrumb above.
 */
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
  const folderless = isFolderless(thread);
  const statusControl = (
    <StatusControl
      attention={attention}
      folderless={folderless}
      live={live}
      onSchedule={schedulable ? openPicker : undefined}
      onSetStatus={onSetStatus}
      scheduled={scheduledAt !== undefined}
      status={thread.status}
      threadKey={thread.key}
    />
  );
  return (
    <header className="max-nav:px-4 flex shrink-0 flex-col gap-1 border-b px-6 pt-3 pb-2 max-sm:pt-2 max-sm:pb-1.5">
      <div className="flex items-center gap-2">
        <h1
          className="min-w-0 flex-1 truncate text-lg leading-[1.3] font-semibold tracking-[-0.014em] max-sm:text-base"
          title={thread.title}
        >
          {thread.title}
        </h1>
        <ParticipantStack
          onOpen={onOpenPanel}
          participants={participants}
          threadId={threadId}
        />
        <ThreadDetails
          participants={participants}
          thread={thread}
          threadId={threadId}
        />
      </div>
      <div className="-ml-2 flex min-w-0 items-center gap-x-2">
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
        <RepoTag hasFolder={thread.hasFolder} repo={thread.repo} />
        {costNeedsLook(thread.budget) ? (
          <CostWarning budget={thread.budget} />
        ) : null}
      </div>
    </header>
  );
};
