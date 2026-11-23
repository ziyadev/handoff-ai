import { AlertCircleIcon, UserCircleIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import type { FilterTabOption } from "#/components/threads/filter-tabs.tsx";
import { FilterTabs } from "#/components/threads/filter-tabs.tsx";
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

const MINE_TABS: MineTab[] = ["assigned", "involved", "created"];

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

type MineTab = "assigned" | "involved" | "created";

const TAB_LABELS: Record<MineTab, string> = {
  assigned: "Assigned to me",
  involved: "Involved",
  created: "Created",
};

const EMPTY_COPY: Record<MineTab, { description: string; title: string }> = {
  assigned: {
    title: "Nothing assigned to you",
    description: "Threads someone assigns to you, or you take, show up here.",
  },
  involved: {
    title: "No threads yet",
    description: "Threads you open, or are brought into, show up here.",
  },
  created: {
    title: "You haven't opened a thread",
    description: "Threads you open show up here.",
  },
};

/**
 * Threads of the viewer: assigned to them, ones they're involved in (opened,
 * @mentioned in, or asked to approve in) and ones they created. Opens on
 * "Assigned to me" when they have any assignment. Falls back to "opened by
 * the viewer" while a row has no `involvesViewer`.
 */
export const MyThreadsView = () => {
  const { threads, isPending, isError } = useThreadListItems();
  const { data: members } = useQuery(membersQuery);
  const [picked, setPicked] = useState<MineTab | null>(null);
  const viewerId = members?.members.find((member) => member.isViewer)?.userId;
  const byTab = useMemo(() => {
    const isMine = (thread: ThreadListItem, scope: MineTab) => {
      if (viewerId === undefined) {
        return false;
      }
      if (scope === "assigned") {
        return thread.assigneeUserId === viewerId;
      }
      if (scope === "created") {
        return thread.createdBy === viewerId;
      }
      return thread.involvesViewer ?? thread.createdBy === viewerId;
    };
    const sorted = [...threads].sort((a, b) => b.updatedAt - a.updatedAt);
    return {
      assigned: sorted.filter((thread) => isMine(thread, "assigned")),
      involved: sorted.filter((thread) => isMine(thread, "involved")),
      created: sorted.filter((thread) => isMine(thread, "created")),
    } satisfies Record<MineTab, ThreadListItem[]>;
  }, [threads, viewerId]);
  const tab: MineTab =
    picked ?? (byTab.assigned.length > 0 ? "assigned" : "involved");
  const mine = byTab[tab];
  const options: FilterTabOption<MineTab>[] = MINE_TABS.map((value) => ({
    value,
    label: TAB_LABELS[value],
    count: byTab[value].length,
  }));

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

  return (
    <div className="flex flex-col gap-4">
      <FilterTabs
        label="My threads"
        onChange={setPicked}
        options={options}
        value={tab}
      />
      {mine.length === 0 ? (
        <EmptyState
          description={EMPTY_COPY[tab].description}
          icon={UserCircleIcon}
          title={EMPTY_COPY[tab].title}
        />
      ) : (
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
      )}
    </div>
  );
};
