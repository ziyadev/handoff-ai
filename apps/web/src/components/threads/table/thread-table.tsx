import { Add01Icon, ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { useCallback, useId, useMemo, useState } from "react";
import { StatusIcon } from "#/components/status-icon.tsx";
import type { ThreadTableGroup } from "#/components/threads/table/thread-groups.ts";
import {
  ADDABLE_GROUPS,
  GROUP_HEADER_CLASS,
  TABLE_COLUMNS_CLASS,
  TABLE_WRAPPER_CLASS,
} from "#/components/threads/table/thread-groups.ts";
import type {
  TableMember,
  TableMembers,
} from "#/components/threads/table/thread-table-row.tsx";
import {
  ThreadTableHeader,
  ThreadTableRow,
} from "#/components/threads/table/thread-table-row.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { useNow } from "#/lib/signals.ts";
import type { ThreadStatus } from "#/lib/thread-types.ts";
import { membersQuery } from "#/lib/workspace.ts";

interface ThreadTableProps {
  /** The open (peeked) thread's route param; that row gets the selected fill. */
  activeId?: string;
  groups: ThreadTableGroup[];
  /** Shows a "+" on the Todo and Backlog bands; gets the band's glyph status. */
  onAdd?: (status: ThreadStatus) => void;
  /** Keep empty bands with a "Nothing here right now." row (My threads). */
  showEmptyGroups?: boolean;
}

interface GroupSectionProps {
  activeId: string | undefined;
  collapsed: boolean;
  group: ThreadTableGroup;
  members: TableMembers;
  now: number;
  onAdd: ((status: ThreadStatus) => void) | undefined;
  onToggle: (id: string) => void;
}

/** One status band: a collapsible heading over its rows. */
const GroupSection = ({
  activeId,
  collapsed,
  group,
  members,
  now,
  onAdd,
  onToggle,
}: GroupSectionProps) => {
  const nameId = useId();
  const listId = useId();
  const toggle = useCallback(() => onToggle(group.id), [group.id, onToggle]);
  const add = useCallback(() => onAdd?.(group.glyph), [group.glyph, onAdd]);
  const canAdd = onAdd !== undefined && ADDABLE_GROUPS.has(group.id);
  return (
    <section aria-labelledby={nameId}>
      <div className="group/grp relative">
        <h2 className="m-0">
          <button
            aria-controls={listId}
            aria-expanded={!collapsed}
            className={GROUP_HEADER_CLASS}
            onClick={toggle}
            type="button"
          >
            <Icon
              className={cn(
                "text-fg-4 size-3 shrink-0 transition-transform",
                collapsed && "-rotate-90"
              )}
              icon={ArrowDown01Icon}
            />
            <StatusIcon status={group.glyph} />
            <span id={nameId}>{group.title}</span>
            <span className="text-fg-3 font-medium tabular-nums">
              <span className="sr-only">, </span>
              {group.threads.length}
              <span className="sr-only"> threads</span>
            </span>
          </button>
        </h2>
        {canAdd ? (
          <Button
            aria-label={`New thread in ${group.title}`}
            className="max-nav:right-2 absolute top-1/2 right-4 -translate-y-1/2 opacity-60 group-hover/grp:opacity-100 focus-visible:opacity-100"
            onClick={add}
            size="icon-xs"
            variant="ghost"
          >
            <Icon icon={Add01Icon} />
          </Button>
        ) : null}
      </div>
      <ul hidden={collapsed} id={listId}>
        {group.threads.length === 0 ? (
          <li className="text-fg-3 border-divider max-nav:pl-4 flex h-(--row-h) items-center border-b pl-6 text-sm">
            Nothing here right now.
          </li>
        ) : (
          group.threads.map((thread) => (
            <ThreadTableRow
              active={thread.id === activeId}
              key={thread.id}
              members={members}
              now={now}
              thread={thread}
            />
          ))
        )}
      </ul>
    </section>
  );
};

/**
 * The threads table (DESIGN.md 5.8): a sticky header over collapsible status
 * bands of single-link rows, flush to the page edges.
 */
export const ThreadTable = ({
  activeId,
  groups,
  onAdd,
  showEmptyGroups = false,
}: ThreadTableProps) => {
  const now = useNow();
  const { data } = useQuery(membersQuery);
  const members = useMemo(() => {
    const map = new Map<string, TableMember>();
    for (const member of data?.members ?? []) {
      map.set(member.userId, { image: member.image, name: member.name });
    }
    return map;
  }, [data]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const toggle = useCallback((id: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);
  const shown = showEmptyGroups
    ? groups
    : groups.filter((group) => group.threads.length > 0);
  return (
    <div className={TABLE_WRAPPER_CLASS}>
      <div className={TABLE_COLUMNS_CLASS}>
        <ThreadTableHeader />
        {shown.map((group) => (
          <GroupSection
            activeId={activeId}
            collapsed={collapsed.has(group.id)}
            group={group}
            key={group.id}
            members={members}
            now={now}
            onAdd={onAdd}
            onToggle={toggle}
          />
        ))}
      </div>
    </div>
  );
};
