import { cn } from "cn";
import type { ReactNode } from "react";
import { StatusIcon } from "#/components/status-icon.tsx";
import type {
  NowItem,
  Outcome,
  RecentItem,
} from "#/components/teammates/teammate-data.ts";
import type { ListState } from "#/components/teammates/work-lists.tsx";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import { PipDot } from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { ThreadStatus } from "#/lib/thread-types.ts";
import { formatAgoAt, threadParam } from "#/lib/threads.ts";

// "Now" and "Recent" in the peek: what the agent is doing (task + the live
// line) and its last few finished pieces of work, each one click from its
// task. The full lists, with costs and stats, are on the profile page.

const ROW =
  "hover:bg-surface-2 relative -mx-2 flex min-h-10 items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors";
const STRETCHED =
  "min-w-0 flex-1 outline-none after:absolute after:inset-0 after:rounded-md after:content-[''] focus-visible:after:shadow-[inset_0_0_0_2px_var(--ring)]";

const OUTCOME: Record<Outcome, { glyph: ThreadStatus; label: string }> = {
  done: { glyph: "done", label: "Done" },
  completed: { glyph: "done", label: "Done" },
  failed: { glyph: "failed", label: "Couldn't finish" },
  cancelled: { glyph: "cancelled", label: "Stopped" },
  stopped: { glyph: "cancelled", label: "Stopped" },
};

const Rows = ({ children }: { children: ReactNode }) => (
  <ul className="flex flex-col">{children}</ul>
);

export const NowRows = ({
  idleText,
  items,
  now,
  state,
}: {
  idleText: string;
  items: readonly NowItem[];
  now: number;
  state: ListState;
}) => {
  if (state === "pending") {
    return <Skeleton className="rounded-pill h-4 w-2/3" />;
  }
  if (items.length === 0) {
    return <p className="text-fg-3 text-sm">{idleText}</p>;
  }
  return (
    <Rows>
      {items.map((item) => (
        <li className={ROW} key={item.id}>
          <PipDot tone={item.tone} />
          <ThreadLink
            className={STRETCHED}
            threadId={threadParam(item.threadKey)}
          >
            <span className="block truncate text-base font-[450]">
              {item.title}
            </span>
            <span className="text-fg-2 block truncate text-sm">
              {item.label}
            </span>
          </ThreadLink>
          {item.needsYou ? (
            <Badge className="relative z-[1] shrink-0" variant="amber">
              Needs you
            </Badge>
          ) : null}
          <span className="text-fg-3 shrink-0 text-xs tabular-nums">
            {formatAgoAt(item.since, now)}
          </span>
        </li>
      ))}
    </Rows>
  );
};

export const RecentRows = ({
  items,
  limit,
  now,
  state,
}: {
  items: readonly RecentItem[];
  limit: number;
  now: number;
  state: ListState;
}) => {
  if (state === "pending") {
    return <Skeleton className="rounded-pill h-4 w-1/2" />;
  }
  if (items.length === 0) {
    return <p className="text-fg-3 text-sm">Nothing finished yet.</p>;
  }
  return (
    <Rows>
      {items.slice(0, limit).map((item) => {
        const outcome = OUTCOME[item.outcome];
        return (
          <li className={ROW} key={item.id}>
            <StatusIcon className="shrink-0" status={outcome.glyph} />
            <ThreadLink
              className={STRETCHED}
              threadId={threadParam(item.threadKey)}
            >
              <span className="block truncate text-base font-[450]">
                {item.title}
              </span>
              <span
                className={cn(
                  "block truncate text-sm",
                  item.outcome === "failed" ? "text-red" : "text-fg-3"
                )}
              >
                {outcome.label}
                {item.error ? ` · ${item.error}` : ""}
              </span>
            </ThreadLink>
            <span className="text-fg-3 shrink-0 text-xs tabular-nums">
              {formatAgoAt(item.endedAt, now)}
            </span>
          </li>
        );
      })}
    </Rows>
  );
};
