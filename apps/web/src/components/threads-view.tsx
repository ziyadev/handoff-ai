// /threads: a board (default; components/threads/board) or the list
// (api.threads.list, live, split by status tabs). Search and the source /
// repo filters narrow both.

import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  Add01Icon,
  AlertCircleIcon,
  KanbanIcon,
  LeftToRightListBulletIcon,
  MessageMultiple01Icon,
  Search01Icon,
  SearchRemoveIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import type { ChangeEvent, ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import type { BoardFilters } from "#/components/threads/board/board-model.ts";
import { boardFocusStatus } from "#/components/threads/board/board-model.ts";
import { BoardView } from "#/components/threads/board/board-view.tsx";
import type { ThreadsViewMode } from "#/components/threads/board/view-preference.ts";
import type { FilterTabOption } from "#/components/threads/filter-tabs.tsx";
import { FilterTabs } from "#/components/threads/filter-tabs.tsx";
import type { NewThreadStatus } from "#/components/threads/new-thread-dialog.tsx";
import { NewThreadDialog } from "#/components/threads/new-thread-dialog.tsx";
import { groupByStatus } from "#/components/threads/table/thread-groups.ts";
import { ThreadTable } from "#/components/threads/table/thread-table.tsx";
import { ThreadTableSkeleton } from "#/components/threads/table/thread-table-skeleton.tsx";
import { SourceIcon } from "#/components/threads/thread-row.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import { useMediaQuery } from "#/hooks/use-media-query.ts";
import { CHECK_CONNECTION_AND_RELOAD, IS_DESKTOP } from "#/lib/desktop.ts";
import { useThreadSearch } from "#/lib/recent-threads.ts";
import { repositoriesOverviewQuery, useRepoLabel } from "#/lib/repositories.ts";
import type { OrchestratorId } from "#/lib/team-types.ts";
import type { ThreadStatus } from "#/lib/thread-types.ts";
import type {
  ThreadListItem,
  ThreadListStatus,
  ThreadSource,
} from "#/lib/threads.ts";
import {
  listStatusGlyph,
  liveIndex,
  sourceLabel,
  threadListQuery,
  toListItem,
  withLive,
  workspaceLiveQuery,
} from "#/lib/threads.ts";
import { membersQuery, useCan } from "#/lib/workspace.ts";

type Tab = "all" | "needs-you" | "running" | "review" | "done" | "failed";

const ALL = "all";
const ME = "me";
const UNASSIGNED = "unassigned";
/** Filter order; only sources that appear in the list are offered. */
const SOURCE_ORDER: ThreadSource[] = [
  "sentry",
  "posthog",
  "github",
  "vercel",
  "linear",
  "grafana",
  "webhook",
  "routine",
  "customer",
  "manual",
];

/** Which list statuses each tab shows; queued work counts as running. */
const tabStatuses: Record<Exclude<Tab, "all">, ThreadListStatus[]> = {
  "needs-you": ["needs-you"],
  running: ["running", "queued"],
  review: ["review"],
  done: ["done", "cancelled"],
  failed: ["failed"],
};

const TAB_LABELS: [Tab, string][] = [
  ["all", "All"],
  ["needs-you", "Needs you"],
  ["running", "In progress"],
  ["review", "Ready for you"],
  ["done", "Done"],
  ["failed", "Failed"],
];

const pickedAssignee = (value: string): BoardFilters["assignee"] => {
  if (value === ME || value === UNASSIGNED) {
    return value;
  }
};

/** Board columns a tab narrows to; every column on "All". */
const boardTabStatuses = (tab: Tab): ThreadStatus[] | undefined => {
  if (tab === "all") {
    return undefined;
  }
  // Attention is independent of status: needs-you can sit in any open column.
  if (tab === "needs-you") {
    return ["backlog", "todo", "progress", "review"];
  }
  return tabStatuses[tab].map((status) => listStatusGlyph[status]);
};

/**
 * All of a newcomer's tasks done: open the board on Done, not on four empty
 * columns (only on "All"; a tab already narrows the columns).
 */
const boardFocusOf = (tab: Tab, threads: ThreadListItem[]) =>
  tab === "all"
    ? boardFocusStatus(threads.map((thread) => listStatusGlyph[thread.status]))
    : undefined;

const tabHasStatus = (status: ThreadListStatus, tab: Tab) =>
  tab === "all" || tabStatuses[tab].includes(status);

const inTab = (thread: ThreadListItem, tab: Tab) =>
  tabHasStatus(thread.status, tab);

const matchesAssignee = (
  thread: ThreadListItem,
  assignee: string,
  viewerId: string | undefined
) => {
  if (assignee === ME) {
    return viewerId !== undefined && thread.assigneeUserId === viewerId;
  }
  if (assignee === UNASSIGNED) {
    return thread.assigneeUserId === undefined;
  }
  return true;
};

const matchesQuery = (
  thread: ThreadListItem,
  query: string,
  /** Keys the full-text search found (what was said in them). */
  found: ReadonlySet<string>
) => {
  if (!query) {
    return true;
  }
  const haystack =
    `${thread.key} ${thread.title} ${thread.repo} ${thread.lastUpdate?.text ?? ""}`.toLowerCase();
  return haystack.includes(query.toLowerCase()) || found.has(thread.key);
};

const NO_KEYS: ReadonlySet<string> = new Set();

export const NewThreadButton = ({ size }: { size?: "sm" }) => {
  const [open, setOpen] = useState(false);
  const show = useCallback(() => setOpen(true), []);
  return (
    <>
      <Button onClick={show} size={size}>
        <Icon icon={Add01Icon} />
        New task
      </Button>
      <NewThreadDialog onOpenChange={setOpen} open={open} />
    </>
  );
};

const SourceFilter = ({
  sources,
  value,
  onChange,
}: {
  onChange: (value: string) => void;
  sources: ThreadSource[];
  value: string;
}) => {
  const selected = sources.find((source) => source === value);
  return (
    <Select onValueChange={onChange} value={value}>
      <SelectTrigger aria-label="Filter by source" size="sm">
        {/* Explicit label: Radix renders an empty value until the menu mounts. */}
        <SelectValue>
          {selected ? sourceLabel[selected] : "All sources"}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All sources</SelectItem>
        {sources.map((source) => (
          <SelectItem key={source} value={source}>
            <SourceIcon source={source} />
            {sourceLabel[source]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

const RepoFilter = ({
  repos,
  value,
  onChange,
}: {
  onChange: (value: string) => void;
  repos: string[];
  value: string;
}) => {
  const repoLabel = useRepoLabel();
  const all = IS_DESKTOP ? "All folders" : "All repos";
  const picked = repos.find((repo) => repo === value);
  const label = picked ? repoLabel(picked) : all;
  return (
    <Select onValueChange={onChange} value={value}>
      <SelectTrigger
        aria-label={IS_DESKTOP ? "Filter by folder" : "Filter by repository"}
        size="sm"
      >
        <SelectValue>{label}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{all}</SelectItem>
        {repos.map((repo) => (
          <SelectItem key={repo} value={repo}>
            {repoLabel(repo)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

const SEARCH_PLACEHOLDER = "Search tasks and what was said in them";

const AssigneeFilter = ({
  onChange,
  value,
}: {
  onChange: (value: string) => void;
  value: string;
}) => {
  // One person uses the desktop app: no one else to filter by.
  if (IS_DESKTOP) {
    return null;
  }
  const labels: Record<string, string> = {
    [ALL]: "Anyone",
    [ME]: "Assigned to me",
    [UNASSIGNED]: "Unassigned",
  };
  return (
    <Select onValueChange={onChange} value={value}>
      <SelectTrigger aria-label="Filter by assignee" size="sm">
        <SelectValue>{labels[value] ?? "Anyone"}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>Anyone</SelectItem>
        <SelectItem value={ME}>Assigned to me</SelectItem>
        <SelectItem value={UNASSIGNED}>Unassigned</SelectItem>
      </SelectContent>
    </Select>
  );
};

/** The status filter as a select (embedded views, where page tabs switch views). */
const StatusFilter = ({
  onChange,
  options,
  value,
}: {
  onChange: (value: Tab) => void;
  options: FilterTabOption<Tab>[];
  value: Tab;
}) => {
  const change = useCallback(
    (next: string) => {
      const match = options.find((option) => option.value === next);
      if (match) {
        onChange(match.value);
      }
    },
    [onChange, options]
  );
  const labelOf = (option: FilterTabOption<Tab>) =>
    option.value === "all" ? "All statuses" : option.label;
  const selected = options.find((option) => option.value === value);
  return (
    <Select onValueChange={change} value={value}>
      <SelectTrigger aria-label="Filter by status" size="sm">
        <SelectValue>
          {selected ? labelOf(selected) : "All statuses"}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {labelOf(option)}
            <span className="text-fg-3 tabular-nums">{option.count}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

const ViewSwitch = ({
  onChange,
  value,
}: {
  onChange: (view: ThreadsViewMode) => void;
  value: ThreadsViewMode;
}) => {
  const change = useCallback(
    (next: string) => {
      if (next === "board" || next === "list") {
        onChange(next);
      }
    },
    [onChange]
  );
  return (
    <ToggleGroup
      aria-label="View"
      className="ml-auto"
      onValueChange={change}
      type="single"
      value={value}
    >
      <ToggleGroupItem aria-label="Board view" value="board">
        <Icon icon={KanbanIcon} />
        <span className="max-sm:hidden">Board</span>
      </ToggleGroupItem>
      <ToggleGroupItem aria-label="List view" value="list">
        <Icon icon={LeftToRightListBulletIcon} />
        <span className="max-sm:hidden">List</span>
      </ToggleGroupItem>
    </ToggleGroup>
  );
};

const EMPTY_LIST: ThreadListItem[] = [];

/** The workspace's threads as list rows (live). */
export const useThreadListItems = () => {
  const { data, isError } = useQuery(threadListQuery);
  // Typing dots: orchestrators mid-turn, from the light live query.
  const { data: liveRows } = useQuery(workspaceLiveQuery);
  const threads = useMemo(() => {
    if (!data) {
      return EMPTY_LIST;
    }
    const live = liveIndex(liveRows);
    return data.map((row) => {
      const item = toListItem(row);
      return { ...item, agents: withLive(item.agents, row._id, live) };
    });
  }, [data, liveRows]);
  return { threads, isPending: data === undefined && !isError, isError };
};

/** Narrows the view to one orchestrator's threads (its page). */
export interface ThreadsScope {
  /** Specialist: only threads it joined. Unset for the lead (it is on every thread). */
  orchestratorId?: OrchestratorId;
  /** Thread ids in scope; undefined while loading. Ignored when orchestratorId is unset. */
  threadIds?: ReadonlySet<string>;
}

/** The workspace's threads, narrowed to `scope` when it names a specialist. */
const useScopedThreads = (scope: ThreadsScope | undefined) => {
  const { threads, isPending, isError } = useThreadListItems();
  const scopeId = scope?.orchestratorId;
  const scopeIds = scope?.threadIds;
  const scoped = useMemo(() => {
    if (scopeId === undefined) {
      return threads;
    }
    if (scopeIds === undefined) {
      return EMPTY_LIST;
    }
    return threads.filter((thread) => scopeIds.has(thread.threadId));
  }, [scopeId, scopeIds, threads]);
  const idsPending = scopeId !== undefined && scopeIds === undefined;
  return { threads: scoped, isPending: isPending || idsPending, isError };
};

/** DESIGN.md 4.2: below 640px rows stack and the board gives way. */
const NARROW_QUERY = "(max-width: 639px)";

/**
 * A phone's width can't hold the board's columns: the list (one band per
 * status, stacked) instead, and no switch. The choice is kept for wider.
 */
const useFittingView = (chosen: ThreadsViewMode, embedded: boolean) => {
  const narrow = useMediaQuery(NARROW_QUERY);
  return {
    showSwitch: !(embedded || narrow),
    view: narrow ? ("list" as const) : chosen,
  };
};

interface ThreadsViewProps {
  /** Default true; false hides the "+" on list bands and board columns. */
  allowAdd?: boolean;
  /** Inside a page with its own view tabs: no view switch, status as a select. */
  embedded?: boolean;
  /** The "No threads yet" action; defaults to "New thread". */
  emptyAction?: ReactNode;
  /** The "No threads yet" description. */
  emptyDescription?: string;
  onViewChange: (view: ThreadsViewMode) => void;
  /** Default: the whole workspace. */
  scope?: ThreadsScope;
  view: ThreadsViewMode;
}

export const ThreadsView = ({
  allowAdd = true,
  emptyAction,
  emptyDescription = "Describe a problem and Handoff starts on it. Alerts can open tasks too.",
  embedded = false,
  onViewChange,
  scope,
  view: chosen,
}: ThreadsViewProps) => {
  const { showSwitch, view } = useFittingView(chosen, embedded);
  const { threads, isPending, isError } = useScopedThreads(scope);
  const scopeId = scope?.orchestratorId;
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  const [showCancelled, setShowCancelled] = useState(false);
  const [addStatus, setAddStatus] = useState<NewThreadStatus | null>(null);
  const closeAdd = useCallback((open: boolean) => {
    if (!open) {
      setAddStatus(null);
    }
  }, []);
  const toggleCancelled = useCallback(
    () => setShowCancelled((current) => !current),
    []
  );
  const add = useCallback((status: ThreadStatus) => {
    setAddStatus(status === "backlog" ? "backlog" : "todo");
  }, []);
  const canCreate = useCan("thread:create");
  const [tab, setTab] = useState<Tab>("all");
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<string>(ALL);
  const [repo, setRepo] = useState<string>(ALL);
  const [assignee, setAssignee] = useState<string>(ALL);
  const { data: members } = useQuery(membersQuery);
  const viewerId = members?.members.find((member) => member.isViewer)?.userId;
  // Also what was said in a task: messages, agents' updates and reports.
  const said = useThreadSearch(query);
  const foundKeys = useMemo(
    () => (said ? new Set(said.map((hit) => hit.key)) : NO_KEYS),
    [said]
  );

  const onQuery = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
    []
  );
  const clearFilters = useCallback(() => {
    setQuery("");
    setSource(ALL);
    setRepo(ALL);
    setAssignee(ALL);
    setTab("all");
    setShowCancelled(false);
  }, []);

  // Search and the source/repo filters narrow the set; tabs split it.
  const sources = useMemo(
    () =>
      SOURCE_ORDER.filter((item) =>
        threads.some((thread) => thread.source === item)
      ),
    [threads]
  );
  const repos = useMemo(
    () => [...new Set(threads.map((thread) => thread.repo))].sort(),
    [threads]
  );
  const filtered = useMemo(
    () =>
      threads
        .filter(
          (thread) =>
            matchesQuery(thread, query.trim(), foundKeys) &&
            (source === ALL || thread.source === source) &&
            (repo === ALL || thread.repo === repo) &&
            matchesAssignee(thread, assignee, viewerId)
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [threads, query, source, repo, assignee, viewerId, foundKeys]
  );

  const tabs: FilterTabOption<Tab>[] = TAB_LABELS.map(([value, label]) => ({
    value,
    label,
    count: filtered.filter((thread) => inTab(thread, value)).length,
  }));
  const visible = filtered.filter((thread) => inTab(thread, tab));
  const boardFocus = boardFocusOf(tab, filtered);

  // The board filters on the server where it can (repository id, source
  // kind) and on the client for the rest (search, "No repository").
  const repositoryId = overview?.repositories.find(
    (item) => item.fullName === repo
  )?._id as Id<"repositories"> | undefined;
  const pickedSource = sources.find((item) => item === source);
  const boardFilters = useMemo<BoardFilters>(
    () => ({
      assignee: pickedAssignee(assignee),
      listStatus:
        tab === "all"
          ? undefined
          : (status: ThreadListStatus) => tabHasStatus(status, tab),
      orchestratorId: scopeId,
      repo: repo === ALL ? undefined : repo,
      repositoryId,
      search: query,
      searchKeys: foundKeys,
      source: pickedSource,
    }),
    [assignee, foundKeys, pickedSource, query, repo, repositoryId, scopeId, tab]
  );
  const onAdd = allowAdd ? add : undefined;

  // The board's columns load on their own; it only gives way to the
  // "No threads yet" state.
  const noThreads = !(isPending || isError) && threads.length === 0;
  let body: ReactNode;
  if (view === "board" && !noThreads) {
    body = (
      <BoardView
        filters={boardFilters}
        focusStatus={boardFocus}
        onAdd={onAdd}
        showCancelled={showCancelled}
        statuses={boardTabStatuses(tab)}
      />
    );
  } else if (isPending) {
    body = <ThreadTableSkeleton />;
  } else if (isError) {
    body = (
      <EmptyState
        description={CHECK_CONNECTION_AND_RELOAD}
        icon={AlertCircleIcon}
        title="Couldn't load tasks"
        tone="error"
      />
    );
  } else if (threads.length === 0) {
    body = (
      <EmptyState
        description={emptyDescription}
        icon={MessageMultiple01Icon}
        title="No tasks yet"
      >
        {emptyAction ?? <NewThreadButton size="sm" />}
      </EmptyState>
    );
  } else if (visible.length === 0) {
    body = (
      <EmptyState
        description="No tasks match these filters."
        icon={SearchRemoveIcon}
        title="Nothing here"
      >
        <Button onClick={clearFilters} size="sm" variant="secondary">
          Clear filters
        </Button>
      </EmptyState>
    );
  } else {
    body = (
      <ThreadTable
        groups={groupByStatus(visible)}
        onAdd={canCreate ? onAdd : undefined}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {embedded ? null : (
        <FilterTabs
          label="Task status"
          onChange={setTab}
          options={tabs}
          value={tab}
        />
      )}
      <div
        className={
          embedded
            ? "flex min-h-[30px] flex-wrap items-center gap-2"
            : "flex flex-wrap items-center gap-2"
        }
      >
        <div className="relative min-w-0 flex-1 max-sm:basis-full sm:max-w-[320px]">
          <Icon
            aria-hidden="true"
            className="text-fg-4 absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
            icon={Search01Icon}
          />
          <Input
            aria-label="Search tasks"
            className="h-6.5 pl-[30px] text-sm"
            onChange={onQuery}
            placeholder={embedded ? "Search tasks" : SEARCH_PLACEHOLDER}
            type="search"
            value={query}
          />
        </div>
        {embedded ? (
          <StatusFilter onChange={setTab} options={tabs} value={tab} />
        ) : null}
        <SourceFilter onChange={setSource} sources={sources} value={source} />
        <RepoFilter onChange={setRepo} repos={repos} value={repo} />
        <AssigneeFilter onChange={setAssignee} value={assignee} />
        {view === "board" ? (
          <Button
            aria-pressed={showCancelled}
            className="aria-pressed:border-brand-line aria-pressed:bg-brand-soft aria-pressed:text-foreground"
            onClick={toggleCancelled}
            size="sm"
            variant="secondary"
          >
            <StatusIcon status="cancelled" />
            Cancelled
          </Button>
        ) : null}
        {showSwitch ? (
          <ViewSwitch onChange={onViewChange} value={view} />
        ) : null}
      </div>
      {body}
      <NewThreadDialog
        initialStatus={addStatus ?? "todo"}
        onOpenChange={closeAdd}
        open={addStatus !== null}
      />
    </div>
  );
};
