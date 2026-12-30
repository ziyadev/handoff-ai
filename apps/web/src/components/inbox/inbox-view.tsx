import { api } from "@handoff/backend/convex/_generated/api";
import { InboxIcon, TickDouble01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useMutation } from "convex/react";
import type { KeyboardEvent } from "react";
import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { EmptyState } from "#/components/empty-state.tsx";
import { CustomerInbox } from "#/components/inbox/customer-inbox.tsx";
import { InboxPreview } from "#/components/inbox/inbox-preview.tsx";
import { InboxRow, InboxRowsSkeleton } from "#/components/inbox/inbox-row.tsx";
import type { InboxController } from "#/components/inbox/use-inbox.ts";
import { useInbox } from "#/components/inbox/use-inbox.ts";
import type { FilterTabOption } from "#/components/threads/filter-tabs.tsx";
import { FilterTabs } from "#/components/threads/filter-tabs.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  customerConnectionsQuery,
  customerConversationsQuery,
} from "#/lib/customer-inbox.ts";
import type { InboxFilter, InboxView as InboxItem } from "#/lib/inbox.ts";
import { INBOX_PAGE_SIZE, isPendingApproval } from "#/lib/inbox.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

/** The Inbox page's views: the notification filters, and customer messages. */
export type InboxPageFilter = InboxFilter | "customers";

const CUSTOMERS_TAB = { value: "customers", label: "Customers" } as const;

const FILTERS: { label: string; value: InboxFilter }[] = [
  { value: "open", label: "Open" },
  { value: "approvals", label: "Approvals" },
  { value: "requests", label: "Requests" },
  { value: "mentions", label: "Mentions" },
  { value: "failures", label: "Failed" },
  { value: "read", label: "Read" },
  { value: "archived", label: "Archived" },
  { value: "all", label: "All" },
];

const emptyCopy: Record<InboxFilter, { description: string; title: string }> = {
  open: {
    title: "You're all caught up",
    description:
      "Nothing needs you right now. Approvals, questions agents ask you, mentions and assignments land here.",
  },
  unread: {
    title: "Nothing unread",
    description: "New approvals, requests, mentions and assignments land here.",
  },
  approvals: {
    title: "No open approvals",
    description: "When an agent asks before acting, it shows up here.",
  },
  mentions: {
    title: "No unread mentions",
    description: "Messages that @mention you in a task show up here.",
  },
  requests: {
    title: "No open requests",
    description:
      "When an agent can't go on without your input, it asks you here.",
  },
  reviews: {
    title: "No PRs to review",
    description: "Older PR notifications show up here.",
  },
  failures: {
    title: "No failures",
    description: "Failed runs and tasks you're on show up here.",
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
      "Approvals, requests from agents, mentions and assignments will show up here.",
  },
};

const ARROW_STEP: Record<string, number> = {
  ArrowDown: 1,
  ArrowUp: -1,
  j: 1,
  k: -1,
};

/** What 1, 2… do on the selected row: pick that quick reply, or Approve / Deny. */
const useAnswerKeys = (inbox: InboxController) => {
  const resolve = useMutation(api.threads.resolveApproval);
  const { reply } = inbox;
  return useCallback(
    (item: InboxItem, index: number): boolean => {
      const { detail } = item;
      if (detail?.kind === "request" && detail.open) {
        const choice = detail.choices?.[index];
        if (choice) {
          reply(item, choice).catch(() => undefined);
          return true;
        }
        return false;
      }
      if (isPendingApproval(item) && item.activityId && index < 2) {
        resolve({ activityId: item.activityId, approve: index === 0 }).catch(
          (error: unknown) => {
            toast.error(
              threadErrorMessage(error, "Couldn't save your answer.")
            );
          }
        );
        return true;
      }
      return false;
    },
    [reply, resolve]
  );
};

const CHOICE_KEY = /^[1-4]$/u;

const InboxList = ({ inbox }: { inbox: InboxController }) => {
  const { archive, items, select, selected } = inbox;
  const answer = useAnswerKeys(inbox);

  // ↑/↓ (or j/k) move between rows and open them; 1-4 answer the open row
  // (a quick reply, or Approve / Deny); e archives it.
  const keyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (selected && CHOICE_KEY.test(event.key)) {
        if (answer(selected, Number(event.key) - 1)) {
          event.preventDefault();
        }
        return;
      }
      if (selected && event.key === "e" && selected.archivedAt === undefined) {
        event.preventDefault();
        archive(selected);
        return;
      }
      const step = ARROW_STEP[event.key];
      if (step === undefined) {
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
    [answer, archive, items, select, selected]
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
    requests: counts.byKind.request,
    failures: counts.byKind.failure,
  };
  return byFilter[filter] || undefined;
};

/** Gap kept between the active tab and the strip's edge when scrolling to it. */
const TAB_SCROLL_PAD = 24;

/**
 * Keeps the active filter tab visible in the horizontally scrolling strip
 * (narrow screens) and flags `data-more-start` / `data-more-end` on the
 * wrapper while tabs are cut off, so the strip fades out at that edge instead
 * of ending in a clipped label beside the action.
 */
const useTabStrip = (activeIndex: number) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const wrapper = ref.current;
    const strip = wrapper?.querySelector<HTMLElement>("[role=radiogroup]");
    if (!(wrapper && strip)) {
      return;
    }
    const sync = () => {
      const end = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1;
      wrapper.toggleAttribute("data-more-start", strip.scrollLeft > 1);
      wrapper.toggleAttribute("data-more-end", end);
    };
    const active = strip.children[activeIndex];
    if (active) {
      const box = strip.getBoundingClientRect();
      const tab = active.getBoundingClientRect();
      if (tab.right > box.right - TAB_SCROLL_PAD) {
        strip.scrollLeft += tab.right - box.right + TAB_SCROLL_PAD;
      } else if (tab.left < box.left) {
        strip.scrollLeft -= box.left - tab.left;
      }
    }
    sync();
    strip.addEventListener("scroll", sync, { passive: true });
    const observer = new ResizeObserver(sync);
    observer.observe(strip);
    return () => {
      strip.removeEventListener("scroll", sync);
      observer.disconnect();
    };
  }, [activeIndex]);

  return ref;
};

interface InboxViewProps {
  filter: InboxPageFilter;
  onFilterChange: (filter: InboxPageFilter) => void;
}

/** The tabs, with Customers after Approvals once an account is connected. */
const useTabs = (
  filter: InboxPageFilter,
  counts: InboxController["counts"]
): FilterTabOption<InboxPageFilter>[] => {
  const { data: connections = [] } = useQuery(customerConnectionsQuery);
  const { data: conversations = [] } = useQuery(customerConversationsQuery);
  const tabs: FilterTabOption<InboxPageFilter>[] = FILTERS.map((option) => ({
    ...option,
    count: tabCount(option.value, counts),
  }));
  if (filter === "customers" || connections.length > 0) {
    const waiting = conversations.filter((row) => row.awaitingApproval).length;
    tabs.splice(2, 0, { ...CUSTOMERS_TAB, count: waiting || undefined });
  }
  return tabs;
};

export const InboxView = ({ filter, onFilterChange }: InboxViewProps) => {
  const customers = filter === "customers";
  const inbox = useInbox(customers ? "open" : filter, onFilterChange);
  const { changeFilter, counts, items, status, loadMore } = inbox;
  const tabs = useTabs(filter, counts);
  const tabStrip = useTabStrip(
    tabs.findIndex((option) => option.value === filter)
  );
  const more = useCallback(() => loadMore(INBOX_PAGE_SIZE), [loadMore]);
  const showOpen = useCallback(() => changeFilter("open"), [changeFilter]);
  const pickTab = useCallback(
    (next: InboxPageFilter) => {
      if (next === "customers") {
        onFilterChange(next);
        return;
      }
      changeFilter(next);
    },
    [changeFilter, onFilterChange]
  );
  const loading = status === "LoadingFirstPage";
  const shown = inbox.selected ?? items[0] ?? null;

  let list = (
    <>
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
    </>
  );
  if (loading) {
    list = <InboxRowsSkeleton />;
  }

  // Desktop: list and preview run flush from the tab row to the bottom of the
  // window and scroll on their own. Below `nav` it stays a bordered card with
  // the selected item's preview inline.
  let body = (
    <div className="nav:grid nav:grid-cols-[minmax(0,380px)_minmax(0,1fr)] nav:min-h-0 nav:flex-1 max-nav:mx-4 max-nav:mt-3 max-nav:overflow-hidden max-nav:rounded-xl max-nav:border">
      <div className="nav:min-h-0 nav:overflow-y-auto nav:border-r bg-background scrollbar-none">
        {list}
      </div>
      <div className="max-nav:hidden nav:min-h-0 overflow-y-auto px-8 py-6">
        {shown && !loading ? <InboxPreview inbox={inbox} item={shown} /> : null}
      </div>
    </div>
  );
  if (customers) {
    body = <CustomerInbox />;
  } else if (!loading && items.length === 0) {
    body = (
      <div className="nav:min-h-0 nav:flex-1 flex flex-col items-center justify-center overflow-y-auto">
        <EmptyState
          description={emptyCopy[inbox.filter].description}
          icon={InboxIcon}
          title={emptyCopy[inbox.filter].title}
        >
          {inbox.filter === "open" ? null : (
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
      </div>
    );
  }

  return (
    <div className="nav:min-h-0 nav:flex-1 flex flex-col">
      <div className="max-nav:px-4 flex shrink-0 items-end gap-2 border-b px-6 [&_[role=radiogroup]]:border-b-0">
        <div
          className="-ml-2.5 min-w-0 flex-1 data-more-end:[mask-image:linear-gradient(to_right,black_calc(100%-32px),transparent)] data-more-start:[mask-image:linear-gradient(to_right,transparent,black_32px)] data-more-start:data-more-end:[mask-image:linear-gradient(to_right,transparent,black_32px,black_calc(100%-32px),transparent)]"
          ref={tabStrip}
        >
          <FilterTabs
            label="Inbox filter"
            onChange={pickTab}
            options={tabs}
            value={filter}
          />
        </div>
        <Button
          className={customers ? "hidden" : "mb-1 shrink-0"}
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
