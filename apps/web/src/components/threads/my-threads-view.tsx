import { CircleUserIcon } from "lucide-react";
import { EmptyState } from "#/components/empty-state.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import { ThreadRow } from "#/components/threads/thread-row.tsx";
import type { ThreadStatus } from "#/lib/mock-data.ts";
import type { ThreadListStatus, ThreadSummary } from "#/lib/mock-threads.ts";
import { isYours, mockThreads } from "#/lib/mock-threads.ts";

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
  { id: "done", title: "Recently done", glyph: "done", statuses: ["done"] },
];

const ThreadGroup = ({
  group,
  threads,
}: {
  group: Group;
  threads: ThreadSummary[];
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

export const MyThreadsView = () => {
  const mine = mockThreads
    .filter(isYours)
    .sort((a, b) => a.updatedMinutesAgo - b.updatedMinutesAgo);

  if (mine.length === 0) {
    return (
      <EmptyState
        description="Threads you opened, were added to or were @mentioned in show up here."
        icon={CircleUserIcon}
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
