import { CheckCheckIcon, InboxIcon } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
import { InboxPreview } from "#/components/inbox/inbox-preview.tsx";
import { InboxRow } from "#/components/inbox/inbox-row.tsx";
import type { InboxController } from "#/components/inbox/use-inbox.ts";
import { useInbox } from "#/components/inbox/use-inbox.ts";
import type { FilterTabOption } from "#/components/threads/filter-tabs.tsx";
import { FilterTabs } from "#/components/threads/filter-tabs.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { InboxItem, InboxKind } from "#/lib/mock-inbox.ts";
import { INBOX_KINDS, inboxKindLabel } from "#/lib/mock-inbox.ts";

type Tab = "all" | InboxKind;

const tabLabel: Record<Tab, string> = {
  all: "All",
  approval: "Approvals",
  mention: "Mentions",
  review: "Reviews",
  failure: "Failed",
};

const TABS: Tab[] = ["all", ...INBOX_KINDS];

const InboxGroup = ({
  kind,
  items,
  inbox,
}: {
  inbox: InboxController;
  items: InboxItem[];
  kind: InboxKind;
}) => {
  const headingId = `inbox-${kind}`;
  return (
    <section aria-labelledby={headingId}>
      {/* DESIGN.md 5.17 day-header recipe, used here as the group header. */}
      <h2
        className="text-fg-3 flex items-center gap-2 px-3.5 pt-3.5 pb-1 text-xs font-semibold tracking-[0.06em] uppercase"
        id={headingId}
      >
        {inboxKindLabel[kind]}
        <span className="tabular-nums">{items.length}</span>
      </h2>
      <ul>
        {items.map((item) => {
          const isSelected = inbox.selected?.id === item.id;
          return (
            <li className="border-divider border-t" key={item.id}>
              <InboxRow
                item={item}
                onSelect={inbox.select}
                resolution={inbox.resolutions[item.id]}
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
    </section>
  );
};

export const InboxView = () => {
  const inbox = useInbox();
  const [tab, setTab] = useState<Tab>("all");

  const tabs: FilterTabOption<Tab>[] = TABS.map((value) => ({
    value,
    label: tabLabel[value],
    count: inbox.items.filter(
      (item) => item.unread && (value === "all" || item.kind === value)
    ).length,
  }));
  const kinds = tab === "all" ? INBOX_KINDS : [tab];
  const groups = kinds
    .map((kind) => ({
      kind,
      items: inbox.items.filter((item) => item.kind === kind),
    }))
    .filter((group) => group.items.length > 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <FilterTabs
            label="Inbox filter"
            onChange={setTab}
            options={tabs}
            value={tab}
          />
        </div>
        <Button
          className="mb-1 shrink-0"
          disabled={inbox.unreadCount === 0}
          onClick={inbox.markAllRead}
          size="sm"
          variant="ghost"
        >
          <CheckCheckIcon />
          <span className="max-sm:sr-only">Mark all read</span>
        </Button>
      </div>
      {groups.length === 0 ? (
        <EmptyState
          description="Approvals, mentions, reviews and failed runs will show up here."
          icon={InboxIcon}
          title="You're all caught up"
        />
      ) : (
        <div className="nav:grid nav:grid-cols-[minmax(0,380px)_minmax(0,1fr)] overflow-hidden rounded-xl border">
          <div className="nav:max-h-[calc(100dvh-220px)] nav:overflow-y-auto nav:border-r bg-background scrollbar-none">
            {groups.map((group) => (
              <InboxGroup
                inbox={inbox}
                items={group.items}
                key={group.kind}
                kind={group.kind}
              />
            ))}
          </div>
          <div className="max-nav:hidden nav:max-h-[calc(100dvh-220px)] overflow-y-auto px-6 py-5">
            {inbox.selected ? (
              <InboxPreview inbox={inbox} item={inbox.selected} />
            ) : (
              <EmptyState
                description="Pick an item to see the details and act on it."
                icon={InboxIcon}
                title="Nothing selected"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
};
