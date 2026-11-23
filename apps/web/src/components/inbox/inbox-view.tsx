import { InboxIcon, TickDouble01Icon } from "@hugeicons/core-free-icons";
import type { KeyboardEvent } from "react";
import { useCallback } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
import { InboxPreview } from "#/components/inbox/inbox-preview.tsx";
import { InboxRow, InboxRowsSkeleton } from "#/components/inbox/inbox-row.tsx";
import type { InboxController } from "#/components/inbox/use-inbox.ts";
import { useInbox } from "#/components/inbox/use-inbox.ts";
import type { FilterTabOption } from "#/components/threads/filter-tabs.tsx";
import { FilterTabs } from "#/components/threads/filter-tabs.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { InboxFilter } from "#/lib/inbox.ts";
import { INBOX_PAGE_SIZE } from "#/lib/inbox.ts";

const FILTERS: { label: string; value: InboxFilter }[] = [
  { value: "open", label: "Open" },
  { value: "approvals", label: "Approvals" },
  { value: "mentions", label: "Mentions" },
  { value: "reviews", label: "Reviews" },
  { value: "failures", label: "Failed" },
  { value: "read", label: "Read" },
  { value: "archived", label: "Archived" },
  { value: "all", label: "All" },
];

const emptyCopy: Record<InboxFilter, { description: string; title: string }> = {
  open: {
    title: "You're all caught up",
    description:
      "Nothing needs you right now. New approvals, mentions, PRs to review and failed runs land here.",
  },
  unread: {
    title: "Nothing unread",
    description: "New approvals, mentions, reviews and failures land here.",
  },
  approvals: {
    title: "No open approvals",
    description: "When an agent asks before acting, it shows up here.",
  },
  mentions: {
    title: "No unread mentions",
    description: "Messages that @mention you in a thread show up here.",
  },
  reviews: {
    title: "No PRs to review",
    description: "PRs opened or marked ready on your threads show up here.",
  },
  failures: {
    title: "No failures",
    description: "Failed runs and threads you're on show up here.",
  },
  read: {
    title: "Nothing read yet",
    description: "Items you've opened stay here until you archive them.",
  },
  archived: {
    title: "Nothing archived",
    description: "Archived items stay here until you move them back.",
  },
  all: {
    title: "Your inbox is empty",
    description:
      "Approvals, mentions, PRs to review and failed runs will show up here.",
  },
};

const ARROW_STEP: Record<string, number> = {
  ArrowDown: 1,
  ArrowUp: -1,
  j: 1,
  k: -1,
};

const InboxList = ({ inbox }: { inbox: InboxController }) => {
  const { items, select, selected } = inbox;

  // ↑/↓ (or j/k) move between rows and open them.
  const keyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      const step = ARROW_STEP[event.key];
      if (step === undefined || event.metaKey || event.ctrlKey) {
        return;
      }
      const index = items.findIndex((item) => item._id === selected?._id);
      const next = items[Math.min(items.length - 1, Math.max(0, index + step))];
      if (!next) {
        return;
      }
      event.preventDefault();
      select(next);
      event.currentTarget
        .closest("ul")
        ?.querySelector<HTMLElement>(`[data-inbox-row="${next._id}"]`)
        ?.focus();
    },
    [items, select, selected]
  );

  return (
    <ul aria-label="Inbox">
      {items.map((item) => {
        const isSelected = selected?._id === item._id;
        return (
          <li
            className="border-divider border-t first:border-t-0"
            key={item._id}
          >
            <InboxRow
              item={item}
              onKeyDown={keyDown}
              onSelect={select}
              selected={isSelected}
            />
            {isSelected ? (
              <div className="border-divider bg-background nav:hidden border-t px-3.5 py-4">
                <InboxPreview inbox={inbox} item={item} />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
};

const tabCount = (
  filter: InboxFilter,
  counts: InboxController["counts"]
): number | undefined => {
  if (!counts) {
    return;
  }
  const byFilter: Partial<Record<InboxFilter, number>> = {
    open: counts.open,
    approvals: counts.byKind.approval,
    mentions: counts.byKind.mention,
    reviews: counts.byKind.review,
    failures: counts.byKind.failure,
  };
  return byFilter[filter] || undefined;
};

interface InboxViewProps {
  filter: InboxFilter;
  onFilterChange: (filter: InboxFilter) => void;
}

export const InboxView = ({ filter, onFilterChange }: InboxViewProps) => {
  const inbox = useInbox(filter, onFilterChange);
  const { changeFilter, counts, items, status, loadMore } = inbox;
  const more = useCallback(() => loadMore(INBOX_PAGE_SIZE), [loadMore]);
  const showOpen = useCallback(() => changeFilter("open"), [changeFilter]);

  const tabs: FilterTabOption<InboxFilter>[] = FILTERS.map((option) => ({
    ...option,
    count: tabCount(option.value, counts),
  }));
  const loading = status === "LoadingFirstPage";
  const shown = inbox.selected ?? items[0] ?? null;

  let body = (
    <div className="nav:grid nav:grid-cols-[minmax(0,380px)_minmax(0,1fr)] overflow-hidden rounded-xl border">
      <div className="nav:max-h-[calc(100dvh-220px)] nav:overflow-y-auto nav:border-r bg-background scrollbar-none">
        <InboxList inbox={inbox} />
        {status === "CanLoadMore" || status === "LoadingMore" ? (
          <div className="border-divider border-t p-2">
            <Button
              className="w-full"
              disabled={status === "LoadingMore"}
              onClick={more}
              size="sm"
              variant="ghost"
            >
              {status === "LoadingMore" ? "Loading…" : "Load more"}
            </Button>
          </div>
        ) : null}
      </div>
      <div className="max-nav:hidden nav:max-h-[calc(100dvh-220px)] overflow-y-auto px-6 py-5">
        {shown ? <InboxPreview inbox={inbox} item={shown} /> : null}
      </div>
    </div>
  );
  if (loading) {
    body = (
      <div className="overflow-hidden rounded-xl border">
        <InboxRowsSkeleton />
      </div>
    );
  } else if (items.length === 0) {
    body = (
      <EmptyState
        description={emptyCopy[filter].description}
        icon={InboxIcon}
        title={emptyCopy[filter].title}
      >
        {filter === "open" ? null : (
          <Button
            onClick={showOpen}
            size="sm"
            type="button"
            variant="secondary"
          >
            Back to open items
          </Button>
        )}
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <FilterTabs
            label="Inbox filter"
            onChange={changeFilter}
            options={tabs}
            value={filter}
          />
        </div>
        <Button
          className="mb-1 shrink-0"
          disabled={!counts || counts.unread === 0}
          onClick={inbox.markAllRead}
          size="sm"
          variant="ghost"
        >
          <Icon icon={TickDouble01Icon} />
          <span className="max-sm:sr-only">Mark all read</span>
        </Button>
      </div>
      {body}
    </div>
  );
};
