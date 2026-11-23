import { AlertCircleIcon, UserCircleIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { EmptyState } from "#/components/empty-state.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import {
  ThreadListSkeleton,
  ThreadRow,
} from "#/components/threads/thread-row.tsx";
import { useThreadListItems } from "#/components/threads-view.tsx";
import type { ThreadStatus } from "#/lib/thread-types.ts";
import type { ThreadListItem, ThreadListStatus } from "#/lib/threads.ts";
import { membersQuery } from "#/lib/workspace.ts";

interface Group {
  glyph: ThreadStatus;
  id: string;
  statuses: ThreadListStatus[];
  title: string;
}

// Failed threads sit with "Needs you": someone has to decide what's next.
const GROUPS: Group[] = [
  {
    id: "needs-you",
    title: "Needs you",
    glyph: "review",
    statuses: ["needs-you", "review", "failed"],
  },
  {
    id: "active",
    title: "Active",
    glyph: "progress",
    statuses: ["running", "queued"],
  },
  {
    id: "backlog",
    title: "Backlog",
    glyph: "backlog",
    statuses: ["backlog"],
  },
  {
    id: "done",
    title: "Recently done",
    glyph: "done",
    statuses: ["done", "cancelled"],
  },
];

const ThreadGroup = ({
  group,
  threads,
}: {
  group: Group;
  threads: ThreadListItem[];
}) => {
  const headingId = `my-threads-${group.id}`;
  return (
    <section aria-labelledby={headingId}>
      {/* DESIGN.md 5.8 group header: glyph, name, count. */}
      <h2
        className="flex h-9 items-center gap-2 text-sm font-semibold"
        id={headingId}
      >
        <StatusIcon status={group.glyph} />
        {group.title}
        <span className="text-fg-3 font-medium tabular-nums">
          {threads.length}
        </span>
      </h2>
      {threads.length === 0 ? (
        <p className="text-fg-3 border-divider rounded-xl border px-3.5 py-3 text-sm">
          Nothing here right now.
        </p>
      ) : (
        <ul className="overflow-hidden rounded-xl border">
          {threads.map((thread) => (
            <ThreadRow key={thread.id} thread={thread} />
          ))}
        </ul>
      )}
    </section>
  );
};

/**
 * Threads the viewer is part of: opened, @mentioned in, or asked to approve
 * in. Falls back to "opened by the viewer" while a row has no
 * `involvesViewer`.
 */
export const MyThreadsView = () => {
  const { threads, isPending, isError } = useThreadListItems();
  const { data: members } = useQuery(membersQuery);
  const viewerId = members?.members.find((member) => member.isViewer)?.userId;
  const mine = threads
    .filter(
      (thread) =>
        thread.involvesViewer ??
        (viewerId !== undefined && thread.createdBy === viewerId)
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);

  if (isPending || members === undefined) {
    return <ThreadListSkeleton />;
  }
  if (isError) {
    return (
      <EmptyState
        description="Check your connection and reload the page."
        icon={AlertCircleIcon}
        title="Couldn't load threads"
        tone="error"
      />
    );
  }
  if (mine.length === 0) {
    return (
      <EmptyState
        description="Threads you open, or are brought into, show up here."
        icon={UserCircleIcon}
        title="No threads yet"
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {GROUPS.map((group) => (
        <ThreadGroup
          group={group}
          key={group.id}
          threads={mine.filter((thread) =>
            group.statuses.includes(thread.status)
          )}
        />
      ))}
    </div>
  );
};
