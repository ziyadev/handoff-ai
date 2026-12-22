import { Edit02Icon, RepeatIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import { AssigneeAvatar } from "#/components/thread/assignee-avatar.tsx";
import { liveOf, TypingHint } from "#/components/thread/live-activity.tsx";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import {
  agentStateLabel,
  formatUsd,
  MessageBody,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import { PriorityIcon } from "#/components/threads/priority.tsx";
import { ScheduledStartBadge } from "#/components/threads/schedule-start.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { useNow } from "#/lib/signals.ts";
import type { AgentParticipant, AgentState } from "#/lib/thread-types.ts";
import type { ThreadListItem, ThreadSource } from "#/lib/threads.ts";
import {
  formatAgoAt,
  listStatusGlyph,
  listStatusLabel,
  sourceLabel,
} from "#/lib/threads.ts";
import { membersQuery } from "#/lib/workspace.ts";

const MAX_AGENTS = 4;

const agentDot: Record<AgentState, string> = {
  working: "bg-st-progress animate-pulse",
  "needs-you": "bg-brand",
  done: "bg-green",
  error: "bg-red",
  paused: "bg-gray",
};

/** Brand glyph for the signal source; manual threads get a pencil. */
export const SourceIcon = ({
  source,
  size = 12,
}: {
  size?: number;
  source: ThreadSource;
}) => {
  if (source === "manual" || source === "routine") {
    return (
      <Icon
        aria-label={sourceLabel[source]}
        className="text-fg-4 shrink-0"
        icon={source === "manual" ? Edit02Icon : RepeatIcon}
        role="img"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <IntegrationIcon label={sourceLabel[source]} name={source} size={size} />
  );
};

/** Agent avatar with a 6px state dot (DESIGN.md 5.11 presence placement). */
const AgentWithDot = ({ agent }: { agent: AgentParticipant }) => (
  <span className="relative inline-flex shrink-0">
    <ParticipantAvatar
      className="[--face-ring:var(--background)]"
      participant={agent}
      showState
      size={20}
    />
    <span
      className={cn(
        "ring-background absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-2",
        agentDot[agent.status]
      )}
    />
  </span>
);

export const AgentStack = ({ agents }: { agents: AgentParticipant[] }) => {
  const shown = agents.slice(0, MAX_AGENTS);
  const label = agents
    .map((item) => `${item.name}: ${agentStateLabel[item.status]}`)
    .join(", ");
  return (
    <span className="inline-flex items-center [&>*+*]:-ml-1" title={label}>
      <span className="sr-only">{label}</span>
      {shown.map((item) => (
        <AgentWithDot agent={item} key={item.id} />
      ))}
    </span>
  );
};

const StatusBadge = ({ thread }: { thread: ThreadListItem }) => {
  if (thread.status === "needs-you") {
    return <Badge variant="brand">Needs you</Badge>;
  }
  if (thread.status === "failed") {
    return <Badge variant="red">Failed</Badge>;
  }
  if (thread.status === "review") {
    return <Badge variant="violet">In review</Badge>;
  }
  return null;
};

const USER_PREFIX = "user:";

/** Display name of a participant key: an agent of the row, else a member. */
const useAuthorName = (thread: ThreadListItem, key: string | undefined) => {
  const { data: members } = useQuery(membersQuery);
  if (!key) {
    return;
  }
  if (key.startsWith(USER_PREFIX)) {
    const userId = key.slice(USER_PREFIX.length);
    return members?.members.find((member) => member.userId === userId)?.name;
  }
  return thread.agents.find((agent) => agent.id === key)?.name;
};

/** "Fixer: last update text" under the title (else the source). */
const LastUpdate = ({ thread }: { thread: ThreadListItem }) => {
  const author = useAuthorName(thread, thread.lastUpdate?.authorKey);
  // Only when an orchestrator is mid-turn (its `live`, from threads.liveForWorkspace).
  const typing = thread.agents.filter((agent) => liveOf(agent) !== undefined);
  return (
    <span className="text-fg-3 flex min-w-0 items-center gap-1.5 text-xs">
      <SourceIcon source={thread.source} />
      <span className="truncate">
        {thread.lastUpdate ? (
          <>
            {author ? (
              <span className="text-fg-2 font-medium">{author}: </span>
            ) : null}
            <MessageBody body={thread.lastUpdate.text} />
          </>
        ) : (
          <>
            {sourceLabel[thread.source]}
            {thread.sourceRef ? (
              <span className="font-mono text-[11px]"> {thread.sourceRef}</span>
            ) : null}
          </>
        )}
      </span>
      {typing.length > 0 ? (
        <TypingHint names={typing.map((agent) => agent.name).join(", ")} />
      ) : null}
    </span>
  );
};

/** Column headers matching ThreadRow's widths; hidden on phones. */
export const ThreadListHeader = () => (
  <div
    aria-hidden="true"
    className="text-fg-3 border-border flex h-8 items-center gap-3 border-b px-3.5 text-xs font-medium max-sm:hidden"
  >
    <span className="w-1.5" />
    <span className="flex-1">Thread</span>
    <span className="w-[76px]">Agents</span>
    <span className="max-wide:hidden w-[132px]">Repo</span>
    <span className="w-12 text-right">Cost</span>
    <span className="w-4" />
    <span className="w-[68px] text-right">Updated</span>
  </div>
);

// DESIGN.md 5.8 list row, two lines: key + title, then source + last update.
export const ThreadRow = ({ thread }: { thread: ThreadListItem }) => {
  const now = useNow();
  const isDone = thread.status === "done" || thread.status === "cancelled";
  return (
    <li className="border-divider border-b last:border-b-0">
      <ThreadLink
        className="group hover:bg-surface-2 flex min-h-(--row-h-2) items-center gap-3 px-3.5 py-2 transition-colors in-data-[density=compact]:py-1"
        threadId={thread.id}
      >
        <span
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            thread.status === "needs-you" ? "bg-brand" : "bg-transparent"
          )}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2 text-base max-sm:items-start">
            <PriorityIcon
              className="max-sm:mt-[3px]"
              priority={thread.priority}
            />
            <StatusIcon
              className="max-sm:mt-[3px]"
              status={listStatusGlyph[thread.status]}
            />
            <span className="text-fg-3 shrink-0 font-mono text-[11px] max-sm:mt-[3px]">
              {thread.key}
            </span>
            <span
              className={cn(
                "decoration-border-strong truncate underline-offset-3 group-hover:underline max-sm:line-clamp-2 max-sm:whitespace-normal",
                thread.status === "needs-you" ? "font-medium" : "font-[450]",
                isDone && "text-fg-3"
              )}
            >
              {thread.title}
            </span>
            <span className="shrink-0 max-sm:hidden">
              <StatusBadge thread={thread} />
            </span>
            {thread.scheduledStartAt === undefined ? null : (
              <ScheduledStartBadge
                at={thread.scheduledStartAt}
                className="max-sm:hidden"
              />
            )}
          </span>
          <LastUpdate thread={thread} />
        </span>
        <span className="w-[76px] shrink-0 max-sm:hidden">
          <AgentStack agents={thread.agents} />
        </span>
        <span className="text-fg-2 max-wide:hidden w-[132px] shrink-0 truncate text-xs">
          {thread.repo}
        </span>
        <span className="text-fg-2 w-12 shrink-0 text-right text-xs tabular-nums max-sm:hidden">
          {formatUsd(thread.cost)}
        </span>
        <span className="grid w-4 shrink-0 place-items-center">
          <AssigneeAvatar userId={thread.assigneeUserId} />
        </span>
        <span className="text-fg-3 w-[68px] shrink-0 text-right text-xs tabular-nums max-sm:w-auto">
          <span className="sr-only">
            {listStatusLabel[thread.status]}, updated{" "}
          </span>
          <time dateTime={new Date(thread.updatedAt).toISOString()}>
            {formatAgoAt(thread.updatedAt, now)}
          </time>
        </span>
      </ThreadLink>
    </li>
  );
};

const SKELETON_ROWS = ["a", "b", "c", "d", "e"] as const;

/** Rows of placeholders at the list's row height (DESIGN.md 5.18). */
export const ThreadListSkeleton = () => (
  <div aria-busy="true" className="overflow-hidden rounded-xl border">
    <span className="sr-only">Loading threads</span>
    <ThreadListHeader />
    {SKELETON_ROWS.map((item) => (
      <div
        className="border-divider flex min-h-(--row-h-2) items-center gap-3 border-b px-3.5 py-2 last:border-b-0 in-data-[density=compact]:py-1"
        key={item}
      >
        <span className="size-1.5 shrink-0" />
        <div className="flex flex-1 flex-col gap-1.5">
          <Skeleton className="rounded-pill h-3.5 w-[min(360px,70%)]" />
          <Skeleton className="rounded-pill h-3 w-[min(240px,50%)]" />
        </div>
        <Skeleton className="rounded-pill h-5 w-[60px] max-sm:hidden" />
        <Skeleton className="rounded-pill h-3 w-12" />
      </div>
    ))}
  </div>
);
