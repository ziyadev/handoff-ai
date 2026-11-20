import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { CircleCheckIcon, RotateCcwIcon } from "lucide-react";
import {
  CardCount,
  CompactEmpty,
  MoreRow,
} from "#/components/home/card-parts.tsx";
import { notBuiltYet } from "#/components/nav-items.ts";
import { StatusIcon } from "#/components/status-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Card,
  CardAction,
  CardHeader,
  CardTitle,
} from "#/components/ui/card.tsx";
import type { ReviewItem } from "#/lib/mock-data.ts";

const MAX_ROWS = 5;
const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 1440;

const formatWaiting = (minutes: number) => {
  if (minutes < MINUTES_PER_HOUR) {
    return `${minutes}m`;
  }
  if (minutes < MINUTES_PER_DAY) {
    return `${Math.round(minutes / MINUTES_PER_HOUR)}h`;
  }
  return `${Math.round(minutes / MINUTES_PER_DAY)}d`;
};

const waitingTone = (minutes: number) => {
  if (minutes >= MINUTES_PER_DAY) {
    return "text-red";
  }
  if (minutes >= MINUTES_PER_HOUR) {
    return "text-amber";
  }
};

/** Failed first, then reviews, oldest first. */
export const sortReviewQueue = (items: ReviewItem[]) =>
  [...items].sort((a, b) => {
    if (a.status !== b.status) {
      return a.status === "failed" ? -1 : 1;
    }
    return b.waitingMinutes - a.waitingMinutes;
  });

const retryRun = () => notBuiltYet("Retry run");

const RowMeta = ({ item }: { item: ReviewItem }) => (
  <span className="text-fg-3 flex min-w-0 items-center gap-2 text-xs">
    {item.pr ? (
      <span className="shrink-0 tabular-nums">
        PR #{item.pr.number} ·{" "}
        <span className="text-green">+{item.pr.additions}</span>{" "}
        <span className="text-red">−{item.pr.deletions}</span>
      </span>
    ) : (
      <span className="truncate">Failed · {item.reason}</span>
    )}
    <span className="shrink-0">{item.harness}</span>
    <span className={cn("shrink-0", waitingTone(item.waitingMinutes))}>
      {formatWaiting(item.waitingMinutes)}
    </span>
  </span>
);

// DESIGN.md 12: reviews and failed runs, the things that need a human.
export const NeedsYouCard = ({ items }: { items: ReviewItem[] }) => {
  const sorted = sortReviewQueue(items);
  const visible = sorted.slice(0, MAX_ROWS);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Needs you <CardCount value={items.length} />
        </CardTitle>
        <CardAction>
          <Button asChild size="sm" variant="ghost">
            <Link to="/review">Open queue</Link>
          </Button>
        </CardAction>
      </CardHeader>
      {visible.length === 0 ? (
        <CompactEmpty
          description="Reviews and failed runs land here."
          icon={CircleCheckIcon}
          iconClassName="text-green"
          title="You're all caught up"
        />
      ) : (
        <ul className="flex flex-col">
          {visible.map((item) => (
            <li
              className="group border-divider hover:bg-surface-2 flex min-h-[52px] items-center gap-2.5 border-t px-3.5 py-2 transition-colors"
              key={item.key}
            >
              <Link
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-sm outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
                to="/review"
              >
                <StatusIcon status={item.status} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="text-fg-3 shrink-0 font-mono text-[11px]">
                      {item.key}
                    </span>
                    <span className="truncate text-base font-[450]">
                      {item.title}
                    </span>
                  </span>
                  <RowMeta item={item} />
                </span>
              </Link>
              <span className="flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 max-sm:hidden">
                {item.status === "failed" ? (
                  <Button onClick={retryRun} size="sm" variant="secondary">
                    <RotateCcwIcon />
                    Retry
                  </Button>
                ) : (
                  <Button asChild size="sm" variant="secondary">
                    <Link to="/review">Review</Link>
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <MoreRow count={sorted.length - visible.length} to="/review" />
    </Card>
  );
};
