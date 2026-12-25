import { AlertCircleIcon, UserCircleIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
import type { FilterTabOption } from "#/components/threads/filter-tabs.tsx";
import { FilterTabs } from "#/components/threads/filter-tabs.tsx";
import type { ThreadTableGroup } from "#/components/threads/table/thread-groups.ts";
import { ThreadTable } from "#/components/threads/table/thread-table.tsx";
import { ThreadTableSkeleton } from "#/components/threads/table/thread-table-skeleton.tsx";
import { useThreadListItems } from "#/components/threads-view.tsx";
import { CHECK_CONNECTION_AND_RELOAD } from "#/lib/desktop.ts";
import type { ThreadStatus } from "#/lib/thread-types.ts";
import type { ThreadListItem, ThreadListStatus } from "#/lib/threads.ts";
import { membersQuery } from "#/lib/workspace.ts";

interface Group {
  glyph: ThreadStatus;
  id: string;
  statuses: ThreadListStatus[];
  title: string;
}

// "Needs you" is the thread's attention, never its status: only threads an
// agent explicitly waits on a person for (an approval, a question). In review
// and Failed are still active (the orchestrator may retry or escalate).
const GROUPS: Group[] = [
  {
    id: "needs-you",
    title: "Needs you",
    glyph: "review",
    statuses: ["needs-you"],
  },
  {
    id: "active",
    title: "Active",
    glyph: "progress",
    statuses: ["running", "queued", "review", "failed"],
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
  const groups: ThreadTableGroup[] = GROUPS.map(
    ({ glyph, id, statuses, title }) => ({
      glyph,
      id,
      title,
      threads: mine.filter((thread) => statuses.includes(thread.status)),
    })
  );
  const options: FilterTabOption<MineTab>[] = MINE_TABS.map((value) => ({
    value,
    label: TAB_LABELS[value],
    count: byTab[value].length,
  }));

  if (isPending || members === undefined) {
    return <ThreadTableSkeleton />;
  }
  if (isError) {
    return (
      <EmptyState
        description={CHECK_CONNECTION_AND_RELOAD}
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
        <ThreadTable groups={groups} showEmptyGroups />
      )}
    </div>
  );
};
