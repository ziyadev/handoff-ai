import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { ActivityRow } from "@handoff/backend/convex/activity";
import {
  CheckmarkCircle02Icon,
  Database01Icon,
  Delete02Icon,
  FileAddIcon,
  FileEditIcon,
  FolderTransferIcon,
  Globe02Icon,
  Mail01Icon,
  Plug01Icon,
  Undo02Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useAction, usePaginatedQuery } from "convex/react";
import type { ReactNode } from "react";
import { useCallback, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "#/components/empty-state.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#/components/ui/alert-dialog.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { formatDateValue, formatTimeValue } from "#/lib/format-date.ts";
import { threadErrorMessage, threadParam } from "#/lib/threads.ts";

// The Activity page's Changes tab: everything agents changed for the
// person (files, app records, messages, answers to approvals), newest
// first, by agent and day, with Undo where there's a way back
// (packages/backend/convex/activity.ts). A change that can't be undone
// says so in plain words. DESIGN.md 5.17 (feed, day headers).

const PAGE_SIZE = 30;
const ALL = "all";
/** Days offered in the day filter (today and the six before). */
const DAYS_SHOWN = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

const startOfDay = (at: number): number => {
  const date = new Date(at);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

const nextDay = (start: number): number => {
  const date = new Date(start);
  date.setDate(date.getDate() + 1);
  return date.getTime();
};

const dayLabel = (start: number, today: number): string => {
  if (start === today) {
    return "Today";
  }
  if (start === startOfDay(today - DAY_MS / 2)) {
    return "Yesterday";
  }
  return formatDateValue(start);
};

const fileIcon = (summary: string): AppIcon => {
  if (summary.startsWith("Moved") || summary.startsWith("Renamed")) {
    return FolderTransferIcon;
  }
  if (summary.startsWith("Deleted")) {
    return Delete02Icon;
  }
  if (summary.startsWith("Created")) {
    return FileAddIcon;
  }
  return FileEditIcon;
};

const KIND_ICONS: Record<Exclude<ActivityRow["kind"], "file">, AppIcon> = {
  app_records: Database01Icon,
  message: Mail01Icon,
  service: Plug01Icon,
  browser: Globe02Icon,
  approval: CheckmarkCircle02Icon,
};

const iconFor = (row: ActivityRow): AppIcon =>
  row.kind === "file" ? fileIcon(row.summary) : KIND_ICONS[row.kind];

interface Conflict {
  id: Id<"agentActions">;
  message: string;
  summary: string;
}

/** Runs Undo; a conflict the person can override comes back for the dialog. */
const useUndo = (onConflict: (conflict: Conflict) => void) => {
  const run = useAction(api.activity.undo);
  const [pending, setPending] = useState<Id<"agentActions"> | null>(null);
  const undo = useCallback(
    async (row: Pick<ActivityRow, "_id" | "summary">, force = false) => {
      setPending(row._id);
      try {
        const result = await run({ actionId: row._id, force });
        if (result.ok) {
          toast.success("Undone", { description: row.summary });
          return;
        }
        if (result.conflict && result.forceable) {
          onConflict({
            id: row._id,
            message: result.message,
            summary: row.summary,
          });
          return;
        }
        toast.error(result.message);
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't undo it. Try again."));
      } finally {
        setPending(null);
      }
    },
    [onConflict, run]
  );
  return { pending, undo };
};

const RowEnd = ({
  row,
  pending,
  onUndo,
}: {
  onUndo: (row: ActivityRow) => void;
  pending: boolean;
  row: ActivityRow;
}) => {
  const click = useCallback(() => onUndo(row), [onUndo, row]);
  if (row.undoneAt !== null) {
    return <span className="text-fg-3 shrink-0 pt-1 text-xs">Undone</span>;
  }
  if (!row.canUndo) {
    return null;
  }
  return (
    <Button
      aria-label={`Undo: ${row.summary}`}
      disabled={pending}
      onClick={click}
      size="sm"
      variant="secondary"
    >
      <Icon icon={Undo02Icon} />
      Undo
    </Button>
  );
};

const ActivityItem = ({
  row,
  pending,
  onUndo,
}: {
  onUndo: (row: ActivityRow) => void;
  pending: boolean;
  row: ActivityRow;
}) => {
  const undone = row.undoneAt !== null;
  return (
    <li
      className="border-divider flex items-start gap-3 border-t px-3.5 py-2.5 first:border-t-0"
      data-testid="activity-item"
    >
      <span className="bg-surface-2 text-fg-2 mt-px grid size-7 shrink-0 place-items-center rounded-md">
        <Icon className="size-3.5" icon={iconFor(row)} />
      </span>
      <div className="min-w-0 flex-1 text-sm leading-[1.45]">
        <p className={cn("break-words", undone && "text-fg-3 line-through")}>
          {row.summary}
        </p>
        {row.detail ? (
          <p className="text-fg-3 mt-0.5 truncate text-xs" title={row.detail}>
            {row.detail}
          </p>
        ) : null}
        <p className="text-fg-3 mt-0.5 text-xs tabular-nums">
          <span className="text-fg-2 font-medium">{row.agentName}</span>
          {" · "}
          {formatTimeValue(row.at)}
          {row.thread && row.thread.kind !== "chat" ? (
            <>
              {" · "}
              <Link
                className="decoration-border-strong underline-offset-3 hover:underline"
                params={{ threadId: threadParam(row.thread.key) }}
                to="/threads/$threadId"
              >
                {row.thread.title}
              </Link>
            </>
          ) : null}
        </p>
        {row.noUndoReason ? (
          <p className="text-fg-3 mt-1 text-xs">
            Can't be undone. {row.noUndoReason}
          </p>
        ) : null}
      </div>
      <RowEnd onUndo={onUndo} pending={pending} row={row} />
    </li>
  );
};

const LIST_SKELETONS = ["a", "b", "c", "d"] as const;

const TimelineSkeleton = () => (
  <div aria-busy="true" className="overflow-hidden rounded-xl border">
    <span className="sr-only">Loading activity</span>
    {LIST_SKELETONS.map((item) => (
      <div
        className="border-divider flex items-center gap-3 border-b px-3.5 py-3 last:border-b-0"
        key={item}
      >
        <Skeleton className="size-7 rounded-md" />
        <div className="flex flex-1 flex-col gap-1.5">
          <Skeleton className="rounded-pill h-3.5 w-56" />
          <Skeleton className="rounded-pill h-3 w-40 max-w-full" />
        </div>
      </div>
    ))}
  </div>
);

/** Rows grouped under their local day, newest day first. */
const byDay = (rows: ActivityRow[]): [number, ActivityRow[]][] => {
  const groups = new Map<number, ActivityRow[]>();
  for (const row of rows) {
    const day = startOfDay(row.at);
    const list = groups.get(day) ?? [];
    list.push(row);
    groups.set(day, list);
  }
  return [...groups.entries()];
};

const Filters = ({
  agent,
  agents,
  day,
  days,
  onAgent,
  onDay,
}: {
  agent: string;
  agents: string[];
  day: string;
  days: { label: string; value: string }[];
  onAgent: (value: string) => void;
  onDay: (value: string) => void;
}) => {
  const id = useId();
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={`${id}-agent`}>
        Agent
      </label>
      <Select onValueChange={onAgent} value={agent}>
        <SelectTrigger className="w-[200px]" id={`${id}-agent`}>
          <SelectValue placeholder="All agents" />
        </SelectTrigger>
        <SelectContent position="popper">
          <SelectItem value={ALL}>All agents</SelectItem>
          {agents.map((name) => (
            <SelectItem key={name} value={name}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <label className="sr-only" htmlFor={`${id}-day`}>
        Day
      </label>
      <Select onValueChange={onDay} value={day}>
        <SelectTrigger className="w-[160px]" id={`${id}-day`}>
          <SelectValue placeholder="Any day" />
        </SelectTrigger>
        <SelectContent position="popper">
          <SelectItem value={ALL}>Any day</SelectItem>
          {days.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
};

const ConflictDialog = ({
  conflict,
  onClose,
  onForce,
}: {
  conflict: Conflict | null;
  onClose: () => void;
  onForce: (conflict: Conflict) => void;
}) => {
  const openChange = useCallback(
    (open: boolean) => {
      if (!open) {
        onClose();
      }
    },
    [onClose]
  );
  const force = useCallback(() => {
    if (conflict) {
      onForce(conflict);
    }
  }, [conflict, onForce]);
  return (
    <AlertDialog onOpenChange={openChange} open={conflict !== null}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            This changed after the agent did it
          </AlertDialogTitle>
          <AlertDialogDescription>{conflict?.message}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Leave it as it is</AlertDialogCancel>
          <AlertDialogAction onClick={force}>Undo anyway</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

/** The Changes tab: the timeline with its filters, Undo and conflicts. */
export const ActivityTimeline = ({ now }: { now: number }) => {
  const [agent, setAgent] = useState(ALL);
  const [day, setDay] = useState(ALL);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const today = startOfDay(now);
  const days = useMemo(() => {
    const options: { label: string; value: string }[] = [];
    let start = today;
    for (let index = 0; index < DAYS_SHOWN; index += 1) {
      options.push({ label: dayLabel(start, today), value: String(start) });
      start = startOfDay(start - DAY_MS / 2);
    }
    return options;
  }, [today]);
  const dayStart = day === ALL ? null : Number(day);
  const { data: agents } = useQuery(convexQuery(api.activity.agents, {}));
  const feed = usePaginatedQuery(
    api.activity.timeline,
    {
      ...(agent === ALL ? {} : { agent }),
      ...(dayStart === null
        ? {}
        : { day: { start: dayStart, end: nextDay(dayStart) } }),
    },
    { initialNumItems: PAGE_SIZE }
  );
  const { pending, undo } = useUndo(setConflict);
  const onUndo = useCallback((row: ActivityRow) => undo(row), [undo]);
  const closeConflict = useCallback(() => setConflict(null), []);
  const force = useCallback(
    (open: Conflict) => {
      setConflict(null);
      undo({ _id: open.id, summary: open.summary }, true);
    },
    [undo]
  );
  const loadMore = useCallback(() => feed.loadMore(PAGE_SIZE), [feed]);

  let body: ReactNode;
  if (feed.status === "LoadingFirstPage") {
    body = <TimelineSkeleton />;
  } else if (feed.results.length === 0) {
    const filtered = agent !== ALL || day !== ALL;
    body = (
      <EmptyState
        description={
          filtered
            ? "Nothing matches these filters. Try another agent or day."
            : "When an agent creates, moves, edits or deletes a file, writes to an app or sends something for you, it shows up here, with Undo when it can be put back."
        }
        icon={FileEditIcon}
        title={filtered ? "Nothing here" : "No changes yet"}
      />
    );
  } else {
    body = (
      <div className="flex flex-col">
        {byDay(feed.results).map(([start, rows]) => (
          <section aria-label={dayLabel(start, today)} key={start}>
            <h3 className="text-fg-3 pt-3.5 pb-1 text-xs font-semibold tracking-[0.06em] uppercase first:pt-0">
              {dayLabel(start, today)}
            </h3>
            <ul className="bg-card overflow-hidden rounded-xl border">
              {rows.map((row) => (
                <ActivityItem
                  key={row._id}
                  onUndo={onUndo}
                  pending={pending === row._id}
                  row={row}
                />
              ))}
            </ul>
          </section>
        ))}
        {feed.status === "CanLoadMore" ? (
          <Button
            className="mt-3 self-center"
            onClick={loadMore}
            size="sm"
            variant="ghost"
          >
            Show more
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <>
      <Filters
        agent={agent}
        agents={agents ?? []}
        day={day}
        days={days}
        onAgent={setAgent}
        onDay={setDay}
      />
      {body}
      <ConflictDialog
        conflict={conflict}
        onClose={closeConflict}
        onForce={force}
      />
    </>
  );
};
