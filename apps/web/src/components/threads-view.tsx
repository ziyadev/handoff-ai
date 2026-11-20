// MOCK: the thread list renders lib/mock-threads.ts. It used to read
// api.threads.list from Convex; swap the data source back when threads exist.

import { PlusIcon, SearchIcon, SearchXIcon } from "lucide-react";
import type { ChangeEvent } from "react";
import { useCallback, useMemo, useState } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
import type { FilterTabOption } from "#/components/threads/filter-tabs.tsx";
import { FilterTabs } from "#/components/threads/filter-tabs.tsx";
import { NewThreadDialog } from "#/components/threads/new-thread-dialog.tsx";
import {
  SourceIcon,
  ThreadListHeader,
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
  ThreadListStatus,
  ThreadSource,
  ThreadSummary,
} from "#/lib/mock-threads.ts";
import { mockThreads, REPOS, sourceLabel } from "#/lib/mock-threads.ts";

type Tab = "all" | "needs-you" | "running" | "review" | "done" | "failed";

const ALL = "all";
const SOURCES: ThreadSource[] = [
  "sentry",
  "posthog",
  "clickhouse",
  "github",
  "manual",
];

/** Which list statuses each tab shows; queued work counts as running. */
const tabStatuses: Record<Exclude<Tab, "all">, ThreadListStatus[]> = {
  "needs-you": ["needs-you"],
  running: ["running", "queued"],
  review: ["review"],
  done: ["done"],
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

const inTab = (thread: ThreadSummary, tab: Tab) =>
  tab === "all" || tabStatuses[tab].includes(thread.status);

const matchesQuery = (thread: ThreadSummary, query: string) => {
  if (!query) {
    return true;
  }
  const haystack =
    `${thread.key} ${thread.title} ${thread.repo} ${thread.lastUpdate.text}`.toLowerCase();
  return haystack.includes(query.toLowerCase());
};

export const NewThreadButton = () => {
  const [open, setOpen] = useState(false);
  const show = useCallback(() => setOpen(true), []);
  return (
    <>
      <Button onClick={show}>
        <PlusIcon />
        New thread
      </Button>
      <NewThreadDialog onOpenChange={setOpen} open={open} />
    </>
  );
};

const SourceFilter = ({
  value,
  onChange,
}: {
  onChange: (value: string) => void;
  value: string;
}) => {
  const selected = SOURCES.find((source) => source === value);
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
        {SOURCES.map((source) => (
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
  value,
  onChange,
}: {
  onChange: (value: string) => void;
  value: string;
}) => {
  const label = REPOS.find((repo) => repo === value) ?? "All repos";
  return (
    <Select onValueChange={onChange} value={value}>
      <SelectTrigger aria-label="Filter by repository" size="sm">
        <SelectValue>{label}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All repos</SelectItem>
        {REPOS.map((repo) => (
          <SelectItem key={repo} value={repo}>
            {repo}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

export const ThreadsView = () => {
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
  const filtered = useMemo(
    () =>
      mockThreads
        .filter(
          (thread) =>
            matchesQuery(thread, query.trim()) &&
            (source === ALL || thread.source === source) &&
            (repo === ALL || thread.repo === repo)
        )
        .sort((a, b) => a.updatedMinutesAgo - b.updatedMinutesAgo),
    [query, source, repo]
  );

  const tabs: FilterTabOption<Tab>[] = TAB_LABELS.map(([value, label]) => ({
    value,
    label,
    count: filtered.filter((thread) => inTab(thread, value)).length,
  }));
  const visible = filtered.filter((thread) => inTab(thread, tab));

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
        <SourceFilter onChange={setSource} value={source} />
        <RepoFilter onChange={setRepo} value={repo} />
      </div>
      {visible.length === 0 ? (
        <EmptyState
          description="No threads match these filters."
          icon={SearchXIcon}
          title="Nothing here"
        >
          <Button onClick={clearFilters} size="sm" variant="secondary">
            Clear filters
          </Button>
        </EmptyState>
      ) : (
        <div className="overflow-hidden rounded-xl border">
          <ThreadListHeader />
          <ul>
            {visible.map((thread) => (
              <ThreadRow key={thread.id} thread={thread} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
