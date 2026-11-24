import type { ThreadStatus } from "#/lib/thread-types.ts";
import type { ThreadListItem, ThreadListStatus } from "#/lib/threads.ts";
import { listStatusGlyph, listStatusLabel } from "#/lib/threads.ts";

// Threads table (DESIGN.md 5.8, docs: round 2 table spec 1.4 / 1.5): the
// grouping helper and the class recipes shared by the header, the rows and the
// skeleton, so all three always lay out the same grid children.

/** One status band of the table. */
export interface ThreadTableGroup {
  glyph: ThreadStatus;
  id: string;
  threads: ThreadListItem[];
  title: string;
}

/** Band order on /threads; empty bands are dropped. */
const GROUP_ORDER: readonly ThreadListStatus[] = [
  "needs-you",
  "running",
  "review",
  "queued",
  "backlog",
  "failed",
  "done",
  "cancelled",
];

/** Groups already filtered and sorted rows by list status, keeping their order. */
export const groupByStatus = (
  threads: ThreadListItem[]
): ThreadTableGroup[] => {
  const byStatus = new Map<ThreadListStatus, ThreadListItem[]>();
  for (const thread of threads) {
    const rows = byStatus.get(thread.status);
    if (rows) {
      rows.push(thread);
    } else {
      byStatus.set(thread.status, [thread]);
    }
  }
  const groups: ThreadTableGroup[] = [];
  for (const status of GROUP_ORDER) {
    const rows = byStatus.get(status);
    if (rows && rows.length > 0) {
      groups.push({
        glyph: listStatusGlyph[status],
        id: status,
        threads: rows,
        title: listStatusLabel[status],
      });
    }
  }
  return groups;
};

/** Group ids whose header gets a "+" when the table has `onAdd`. */
export const ADDABLE_GROUPS: ReadonlySet<string> = new Set([
  "queued",
  "backlog",
]);

/** Full-bleed wrapper; no overflow so the sticky header keeps sticking. */
export const TABLE_WRAPPER_CLASS =
  "@container -mx-6 border-t border-border max-nav:-mx-4";

/**
 * Column template per container width (a container can't restyle itself).
 * Status and the assignee avatar join at 576, Priority at 672, Cost at 736,
 * assignee names at 896, Agents at 1024, Repo at 1152: the Thread column stays
 * at 300px or more at every tier. The tiers below 896 are all arbitrary
 * (`@min-[Npx]`) because Tailwind emits arbitrary container queries before
 * the named ones, so a named tier there would override the 736px one.
 */
export const TABLE_COLUMNS_CLASS =
  "[--cols:minmax(0,1fr)_auto] @min-[576px]:[--cols:minmax(0,1fr)_124px_40px_90px] @min-[672px]:[--cols:minmax(0,1fr)_124px_96px_40px_90px] @min-[736px]:[--cols:minmax(0,1fr)_124px_96px_40px_64px_90px] @4xl:[--cols:minmax(0,1fr)_124px_96px_136px_64px_90px] @5xl:[--cols:minmax(0,1fr)_124px_96px_88px_136px_64px_90px] @6xl:[--cols:minmax(0,1fr)_124px_96px_88px_136px_152px_64px_90px]";

/** Column visibility, identical on header cells, row cells and skeleton cells. */
export const COLUMN_HIDE = {
  agents: "hidden @5xl:flex",
  assignee: "hidden @xl:flex",
  cost: "hidden @min-[736px]:flex",
  priority: "hidden @2xl:flex",
  repo: "hidden @6xl:flex",
  status: "hidden @xl:flex",
} as const;

export const HEADER_ROW_CLASS =
  "bg-background text-fg-2 sticky top-0 z-10 grid h-[34px] grid-cols-(--cols) border-b text-xs font-medium max-sm:hidden";

export const HEADER_CELL_CLASS =
  "border-divider flex min-w-0 items-center border-r px-2.5 whitespace-nowrap last:border-r-0";

/** Group band: the toggle button inside the `h2`. */
export const GROUP_HEADER_CLASS =
  "bg-sunken border-divider hover:text-foreground flex h-9 w-full items-center gap-2 border-b pr-2 pl-6 text-left text-sm font-semibold outline-none max-nav:pl-4 focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]";

export const ROW_CLASS =
  "group border-divider hover:bg-surface-2 focus-visible:bg-surface-2 data-[active=true]:bg-brand-soft relative grid h-(--row-h) grid-cols-(--cols) border-b text-sm transition-colors outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)] max-sm:h-auto max-sm:min-h-11";

/** Skeleton rows share the grid but have no link states. */
export const SKELETON_ROW_CLASS =
  "border-divider grid h-(--row-h) grid-cols-(--cols) border-b max-sm:h-auto max-sm:min-h-11";

export const CELL_CLASS =
  "border-divider flex min-w-0 items-center gap-1.5 border-r px-2.5 last:border-r-0 max-sm:border-r-0";

/** Thread cell: starts on the 24px gutter. */
export const FIRST_CELL_CLASS =
  "border-divider flex min-w-0 items-center gap-2 border-r pr-2.5 pl-6 max-nav:pl-4 max-sm:border-r-0 max-sm:py-2";

/** Updated cell: the extra right gutter. */
export const LAST_CELL_CLASS =
  "flex min-w-0 items-center justify-end gap-1.5 pr-6 pl-2.5 max-nav:pr-4";

/** Cell text: secondary, one line. */
export const CELL_TEXT_CLASS = "text-fg-2 truncate text-sm";
