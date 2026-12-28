import { UserIcon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import { RepoKindIcon } from "#/components/repositories/repo-kind-icon.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import { liveOf, TypingHint } from "#/components/thread/live-activity.tsx";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import { formatUsd, MessageBody } from "#/components/thread/thread-parts.tsx";
import { PriorityIcon, priorityLabel } from "#/components/threads/priority.tsx";
import { ResearchTag } from "#/components/threads/research-tag.tsx";
import { ScheduledStartBadge } from "#/components/threads/schedule-start.tsx";
import {
  CELL_CLASS,
  CELL_TEXT_CLASS,
  COLUMN_HIDE,
  FIRST_CELL_CLASS,
  HEADER_CELL_CLASS,
  HEADER_ROW_CLASS,
  LAST_CELL_CLASS,
  ROW_CLASS,
} from "#/components/threads/table/thread-groups.ts";
import { AgentStack, SourceIcon } from "#/components/threads/thread-row.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { colorFor } from "#/lib/person-color.ts";
import { REPO_NOUN } from "#/lib/repo-label.ts";
import { useRepoLabel } from "#/lib/repositories.ts";
import { isFolderless, statusLabelFor } from "#/lib/thread-kind.ts";
import type { ThreadListItem, ThreadListStatus } from "#/lib/threads.ts";
import {
  formatAgoAt,
  listStatusGlyph,
  listStatusLabel,
  sourceLabel,
} from "#/lib/threads.ts";

/** What a row needs to know about a workspace member. */
export interface TableMember {
  image: string | null;
  name: string;
}

export type TableMembers = ReadonlyMap<string, TableMember>;

const USER_PREFIX = "user:";
const ASSIGNEE_AVATAR = 20;
const PHONE_AVATAR = 16;
const SNIPPET_ICON = 12;

/** Status cell colour: attention in brand, failure in red, the rest quiet. */
const statusTextClass: Record<ThreadListStatus, string> = {
  backlog: "text-fg-2",
  cancelled: "text-fg-2",
  done: "text-fg-2",
  failed: "text-red",
  "needs-you": "text-brand font-medium",
  queued: "text-fg-2",
  review: "text-fg-2",
  running: "text-fg-2",
};

/** Header cells, in grid order, with the same hide classes as the rows. */
export const ThreadTableHeader = () => (
  <div aria-hidden="true" className={HEADER_ROW_CLASS}>
    <span className={cn(HEADER_CELL_CLASS, "max-nav:pl-4 pl-6")}>Task</span>
    <span className={cn(HEADER_CELL_CLASS, COLUMN_HIDE.status)}>Status</span>
    <span className={cn(HEADER_CELL_CLASS, COLUMN_HIDE.priority)}>
      Priority
    </span>
    <span className={cn(HEADER_CELL_CLASS, COLUMN_HIDE.agents)}>Agents</span>
    <span
      className={cn(
        HEADER_CELL_CLASS,
        COLUMN_HIDE.assignee,
        "justify-center @4xl:justify-start"
      )}
      title="Assignee"
    >
      <Icon className="text-fg-3 size-3.5 @4xl:hidden" icon={UserIcon} />
      <span className="hidden @4xl:inline">Assignee</span>
    </span>
    <span className={cn(HEADER_CELL_CLASS, COLUMN_HIDE.repo)}>{REPO_NOUN}</span>
    <span className={cn(HEADER_CELL_CLASS, COLUMN_HIDE.cost, "justify-end")}>
      Cost
    </span>
    <span className={cn(HEADER_CELL_CLASS, "max-nav:pr-4 justify-end pr-6")}>
      Updated
    </span>
  </div>
);

/** Display name of a participant key: an agent of the row, else a member. */
const authorName = (
  thread: ThreadListItem,
  members: TableMembers,
  key: string | undefined
): string | undefined => {
  if (!key) {
    return;
  }
  if (key.startsWith(USER_PREFIX)) {
    return members.get(key.slice(USER_PREFIX.length))?.name;
  }
  return thread.agents.find((agent) => agent.id === key)?.name;
};

/** "Author: last update", else the source label and its ref. */
const SnippetText = ({
  members,
  thread,
}: {
  members: TableMembers;
  thread: ThreadListItem;
}) => {
  if (!thread.lastUpdate) {
    return (
      <>
        {sourceLabel[thread.source]}
        {thread.sourceRef ? (
          <span className="font-mono text-[12px]"> {thread.sourceRef}</span>
        ) : null}
      </>
    );
  }
  const author = authorName(thread, members, thread.lastUpdate.authorKey);
  return (
    <>
      {author ? (
        <span className="text-fg-2 font-medium">{author}: </span>
      ) : null}
      <MessageBody body={thread.lastUpdate.text} />
    </>
  );
};

/** Key, title and inline extras; the snippet text shows from @7xl only. */
const ThreadCell = ({
  members,
  thread,
}: {
  members: TableMembers;
  thread: ThreadListItem;
}) => {
  const needsYou = thread.status === "needs-you";
  const isClosed = thread.status === "done" || thread.status === "cancelled";
  // Only when an orchestrator is mid-turn (its `live`, from threads.liveForWorkspace).
  const typing = thread.agents.filter((agent) => liveOf(agent) !== undefined);
  return (
    <span className={cn(FIRST_CELL_CLASS, "max-sm:items-start")}>
      {needsYou ? (
        <span className="bg-brand max-nav:left-1.5 absolute top-1/2 left-2.5 size-1.5 -translate-y-1/2 rounded-full" />
      ) : null}
      <PriorityIcon
        className="max-sm:mt-[3px] @2xl:hidden"
        priority={thread.priority}
      />
      <StatusIcon
        className="max-sm:mt-[3px] @xl:hidden"
        status={listStatusGlyph[thread.status]}
      />
      <span
        className={cn(
          "decoration-border-strong min-w-0 truncate text-base underline-offset-3 group-hover:underline max-sm:line-clamp-2 max-sm:whitespace-normal @7xl:max-w-[62%] @7xl:shrink-0",
          needsYou ? "font-medium" : "font-[450]",
          isClosed && "text-fg-3"
        )}
      >
        {thread.title}
      </span>
      {/* The key is secondary: the title says what the work is. */}
      <span className="text-fg-3 shrink-0 font-mono text-[12px] tabular-nums max-sm:hidden">
        {thread.key}
      </span>
      {isFolderless(thread) ? (
        // The Repo column shows it on wide tables.
        <ResearchTag className="shrink-0 max-sm:hidden @6xl:hidden" />
      ) : null}
      {thread.scheduledStartAt === undefined ? null : (
        <span className="hidden shrink-0 @3xl:inline-flex">
          <ScheduledStartBadge at={thread.scheduledStartAt} />
        </span>
      )}
      {typing.length > 0 ? (
        <TypingHint names={typing.map((agent) => agent.name).join(", ")} />
      ) : null}
      <span className="text-fg-3 ml-auto flex min-w-0 items-center gap-1.5 text-xs max-sm:mt-[3px] @7xl:flex-1">
        <SourceIcon size={SNIPPET_ICON} source={thread.source} />
        <span className="hidden min-w-0 truncate @7xl:block">
          <SnippetText members={members} thread={thread} />
        </span>
      </span>
    </span>
  );
};

const PriorityCell = ({ thread }: { thread: ThreadListItem }) => {
  if (thread.priority === "none") {
    return (
      <span className={cn(CELL_CLASS, COLUMN_HIDE.priority)}>
        <span aria-hidden="true" className="text-fg-4 text-sm">
          —
        </span>
        <span className="sr-only">No priority</span>
      </span>
    );
  }
  return (
    <span className={cn(CELL_CLASS, COLUMN_HIDE.priority)}>
      <PriorityIcon decorative priority={thread.priority} />
      <span className="sr-only">Priority: </span>
      <span className={CELL_TEXT_CLASS}>{priorityLabel[thread.priority]}</span>
    </span>
  );
};

/** Avatar plus first name from @4xl; a centred avatar alone below that. */
const AssigneeCell = ({
  member,
  userId,
}: {
  member: TableMember | undefined;
  userId: string | undefined;
}) => {
  if (!userId) {
    return (
      <span className={cn(CELL_CLASS, COLUMN_HIDE.assignee)}>
        <span className="text-fg-3 hidden truncate text-sm @4xl:block">
          Unassigned
        </span>
        <span className="sr-only @4xl:hidden">Unassigned</span>
      </span>
    );
  }
  const name = member?.name ?? "A teammate";
  const firstName = name.split(" ")[0] ?? name;
  return (
    <span
      className={cn(
        CELL_CLASS,
        COLUMN_HIDE.assignee,
        "justify-center @4xl:justify-start"
      )}
      title={`Assigned to ${name}`}
    >
      <UserAvatar
        color={colorFor(userId)}
        image={member?.image}
        name={name}
        size={ASSIGNEE_AVATAR}
      />
      <span className="sr-only">Assigned to {name}</span>
      <span
        aria-hidden="true"
        className={cn(CELL_TEXT_CLASS, "hidden @4xl:block")}
      >
        {firstName}
      </span>
    </span>
  );
};

const RepoCell = ({
  hasFolder,
  repo,
}: {
  hasFolder: boolean;
  repo: string;
}) => {
  const repoLabel = useRepoLabel();
  if (isFolderless({ hasFolder })) {
    return (
      <span className={cn(CELL_CLASS, COLUMN_HIDE.repo)}>
        <ResearchTag />
      </span>
    );
  }
  const shortName = repo.startsWith("local/")
    ? repoLabel(repo)
    : repo.slice(repo.indexOf("/") + 1);
  return (
    <span className={cn(CELL_CLASS, COLUMN_HIDE.repo)} title={repo}>
      <RepoKindIcon size={12} />
      <span className="sr-only">Repository </span>
      <span className={CELL_TEXT_CLASS}>{shortName}</span>
    </span>
  );
};

/** Phones: the assignee avatar sits before the time (the column is hidden). */
const PhoneAssignee = ({
  member,
  userId,
}: {
  member: TableMember | undefined;
  userId: string | undefined;
}) => {
  if (!userId) {
    return null;
  }
  const name = member?.name ?? "A teammate";
  return (
    <span className="inline-flex shrink-0 @xl:hidden" title={name}>
      <span className="sr-only">Assigned to {name}, </span>
      <UserAvatar
        color={colorFor(userId)}
        image={member?.image}
        name={name}
        size={PHONE_AVATAR}
      />
    </span>
  );
};

interface ThreadTableRowProps {
  active: boolean;
  members: TableMembers;
  now: number;
  thread: ThreadListItem;
}

/** One thread: a single ThreadLink laid out on the shared `--cols` grid. */
export const ThreadTableRow = ({
  active,
  members,
  now,
  thread,
}: ThreadTableRowProps) => {
  const member = thread.assigneeUserId
    ? members.get(thread.assigneeUserId)
    : undefined;
  const statusLabel = statusLabelFor(
    thread.status,
    listStatusLabel[thread.status],
    isFolderless(thread)
  );
  return (
    <li>
      <ThreadLink
        className={ROW_CLASS}
        data-active={active}
        threadId={thread.id}
      >
        <ThreadCell members={members} thread={thread} />
        <span className={cn(CELL_CLASS, COLUMN_HIDE.status)}>
          <StatusIcon status={listStatusGlyph[thread.status]} />
          <span
            className={cn("truncate text-sm", statusTextClass[thread.status])}
          >
            {statusLabel}
          </span>
        </span>
        <PriorityCell thread={thread} />
        <span className={cn(CELL_CLASS, COLUMN_HIDE.agents)}>
          {thread.agents.length > 0 ? (
            <AgentStack agents={thread.agents} />
          ) : null}
        </span>
        <AssigneeCell member={member} userId={thread.assigneeUserId} />
        <RepoCell hasFolder={thread.hasFolder} repo={thread.repo} />
        <span
          className={cn(
            CELL_CLASS,
            COLUMN_HIDE.cost,
            "text-fg-2 justify-end text-sm tabular-nums"
          )}
        >
          {formatUsd(thread.cost)}
        </span>
        <span
          className={cn(
            LAST_CELL_CLASS,
            "text-fg-3 text-xs tabular-nums max-sm:items-start max-sm:py-2"
          )}
        >
          <PhoneAssignee member={member} userId={thread.assigneeUserId} />
          <span className="sr-only">{statusLabel}, updated </span>
          <time
            className="whitespace-nowrap"
            dateTime={new Date(thread.updatedAt).toISOString()}
          >
            {formatAgoAt(thread.updatedAt, now)}
          </time>
        </span>
      </ThreadLink>
    </li>
  );
};
