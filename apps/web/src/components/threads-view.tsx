// The thread list (api.threads.list, live): tabs split it by list status,
// search and the source / repo filters narrow it.

import { useQuery } from "@tanstack/react-query";
import {
  CircleAlertIcon,
  MessagesSquareIcon,
  PlusIcon,
  SearchIcon,
  SearchXIcon,
} from "lucide-react";
import type { ChangeEvent, ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
import type { FilterTabOption } from "#/components/threads/filter-tabs.tsx";
import { FilterTabs } from "#/components/threads/filter-tabs.tsx";
import { NewThreadDialog } from "#/components/threads/new-thread-dialog.tsx";
import {
  SourceIcon,
  ThreadListHeader,
  ThreadListSkeleton,
  ThreadRow,
} from "#/components/threads/thread-row.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import type {
  ThreadListItem,
  ThreadListStatus,
  ThreadSource,
} from "#/lib/threads.ts";
import {
  liveIndex,
  sourceLabel,
  threadListQuery,
  toListItem,
  withLive,
  workspaceLiveQuery,
} from "#/lib/threads.ts";

type Tab = "all" | "needs-you" | "running" | "review" | "done" | "failed";

const ALL = "all";
/** Filter order; only sources that appear in the list are offered. */
const SOURCE_ORDER: ThreadSource[] = [
  "sentry",
  "posthog",
  "github",
  "vercel",
  "linear",
  "grafana",
  "webhook",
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
  ["running", "Running"],
  ["review", "Review"],
  ["done", "Done"],
  ["failed", "Failed"],
];

const inTab = (thread: ThreadListItem, tab: Tab) =>
  tab === "all" || tabStatuses[tab].includes(thread.status);

const matchesQuery = (thread: ThreadListItem, query: string) => {
  if (!query) {
    return true;
  }
  const haystack =
    `${thread.key} ${thread.title} ${thread.repo} ${thread.lastUpdate?.text ?? ""}`.toLowerCase();
  return haystack.includes(query.toLowerCase());
};

export const NewThreadButton = ({ size }: { size?: "sm" }) => {
  const [open, setOpen] = useState(false);
  const show = useCallback(() => setOpen(true), []);
  return (
    <>
      <Button onClick={show} size={size}>
        <PlusIcon />
        New thread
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
  const label = repos.find((repo) => repo === value) ?? "All repos";
  return (
    <Select onValueChange={onChange} value={value}>
      <SelectTrigger aria-label="Filter by repository" size="sm">
        <SelectValue>{label}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All repos</SelectItem>
        {repos.map((repo) => (
          <SelectItem key={repo} value={repo}>
            {repo}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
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

export const ThreadsView = () => {
  const { threads, isPending, isError } = useThreadListItems();
  const [tab, setTab] = useState<Tab>("all");
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<string>(ALL);
  const [repo, setRepo] = useState<string>(ALL);

  const onQuery = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
    []
  );
  const clearFilters = useCallback(() => {
    setQuery("");
    setSource(ALL);
    setRepo(ALL);
    setTab("all");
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
            matchesQuery(thread, query.trim()) &&
            (source === ALL || thread.source === source) &&
            (repo === ALL || thread.repo === repo)
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [threads, query, source, repo]
  );

  const tabs: FilterTabOption<Tab>[] = TAB_LABELS.map(([value, label]) => ({
    value,
    label,
    count: filtered.filter((thread) => inTab(thread, value)).length,
  }));
  const visible = filtered.filter((thread) => inTab(thread, tab));

  let body: ReactNode;
  if (isPending) {
    body = <ThreadListSkeleton />;
  } else if (isError) {
    body = (
      <EmptyState
        description="Check your connection and reload the page."
        icon={CircleAlertIcon}
        title="Couldn't load threads"
        tone="error"
      />
    );
  } else if (threads.length === 0) {
    body = (
      <EmptyState
        description="Threads open from signals your rules match, or start one by hand."
        icon={MessagesSquareIcon}
        title="No threads yet"
      >
        <NewThreadButton size="sm" />
      </EmptyState>
    );
  } else if (visible.length === 0) {
    body = (
      <EmptyState
        description="No threads match these filters."
        icon={SearchXIcon}
        title="Nothing here"
      >
        <Button onClick={clearFilters} size="sm" variant="secondary">
          Clear filters
        </Button>
      </EmptyState>
    );
  } else {
    body = (
      <div className="overflow-hidden rounded-xl border">
        <ThreadListHeader />
        <ul>
          {visible.map((thread) => (
            <ThreadRow key={thread.id} thread={thread} />
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <FilterTabs
        label="Thread status"
        onChange={setTab}
        options={tabs}
        value={tab}
      />
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 max-sm:basis-full sm:max-w-[320px]">
          <SearchIcon
            aria-hidden="true"
            className="text-fg-4 absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
          />
          <Input
            aria-label="Search threads"
            className="h-6.5 pl-[30px] text-sm"
            onChange={onQuery}
            placeholder="Search by key, title or repo"
            type="search"
            value={query}
          />
        </div>
        <SourceFilter onChange={setSource} sources={sources} value={source} />
        <RepoFilter onChange={setRepo} repos={repos} value={repo} />
      </div>
      {body}
    </div>
  );
};
