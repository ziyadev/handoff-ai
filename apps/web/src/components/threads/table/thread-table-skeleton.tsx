import { cn } from "cn";
import {
  CELL_CLASS,
  COLUMN_HIDE,
  FIRST_CELL_CLASS,
  LAST_CELL_CLASS,
  SKELETON_ROW_CLASS,
  TABLE_COLUMNS_CLASS,
  TABLE_WRAPPER_CLASS,
} from "#/components/threads/table/thread-groups.ts";
import { ThreadTableHeader } from "#/components/threads/table/thread-table-row.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";

const SKELETON_ROWS = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;

/** The table's shape while threads load (DESIGN.md 5.18). */
export const ThreadTableSkeleton = () => (
  <div aria-busy="true" className={TABLE_WRAPPER_CLASS}>
    <span className="sr-only">Loading threads</span>
    <div aria-hidden="true" className={TABLE_COLUMNS_CLASS}>
      <ThreadTableHeader />
      <div className="bg-sunken border-divider max-nav:pl-4 flex h-9 items-center border-b pl-6">
        <Skeleton className="h-3 w-24" />
      </div>
      {SKELETON_ROWS.map((item) => (
        <div className={SKELETON_ROW_CLASS} key={item}>
          <span className={FIRST_CELL_CLASS}>
            <Skeleton className="h-3 w-[min(340px,60%)]" />
          </span>
          <span className={cn(CELL_CLASS, COLUMN_HIDE.status)}>
            <Skeleton className="h-3 w-16" />
          </span>
          <span className={cn(CELL_CLASS, COLUMN_HIDE.priority)}>
            <Skeleton className="h-3 w-12" />
          </span>
          <span className={cn(CELL_CLASS, COLUMN_HIDE.agents)}>
            <Skeleton className="h-5 w-10" />
          </span>
          <span className={cn(CELL_CLASS, COLUMN_HIDE.assignee)}>
            <Skeleton className="h-3 w-20" />
          </span>
          <span className={cn(CELL_CLASS, COLUMN_HIDE.repo)}>
            <Skeleton className="h-3 w-24" />
          </span>
          <span className={cn(CELL_CLASS, COLUMN_HIDE.cost, "justify-end")}>
            <Skeleton className="h-3 w-8" />
          </span>
          <span className={LAST_CELL_CLASS}>
            <Skeleton className="h-3 w-10" />
          </span>
        </div>
      ))}
    </div>
  </div>
);
