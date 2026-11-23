import {
  AlertCircleIcon,
  Clock02Icon,
  ComputerTerminal01Icon,
  GitPullRequestIcon,
  Pulse01Icon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useState } from "react";
import { ThreadKey } from "#/components/home/card-parts.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import type {
  NowItem,
  Outcome,
  RecentItem,
} from "#/components/teammates/teammate-data.ts";
import {
  formatDuration,
  WEEK_MS,
} from "#/components/teammates/teammate-data.ts";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import { formatUsd, PipDot } from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Card, CardHeader, CardTitle } from "#/components/ui/card.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { ThreadStatus } from "#/lib/thread-types.ts";
import { formatAgoAt, threadParam } from "#/lib/threads.ts";

// Now and Recent work panels of a teammate page (DESIGN.md 5.6 panels with
// 5.8 mini rows). Each row is one stretched thread link; the PR and session
// links sit above it so they stay separately clickable.

const SKELETON_KEYS = ["a", "b", "c"] as const;
/** Recent rows shown before "Show N more". */
const RECENT_VISIBLE = 10;

/** A row's thread title is a stretched link: the whole row opens the thread. */
const STRETCHED =
  "min-w-0 flex-1 outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:rounded-md focus-visible:after:shadow-[inset_0_0_0_2px_var(--ring)]";

const ROW =
  "border-divider hover:bg-surface-2 relative flex items-center gap-2.5 border-t px-3.5 py-2 transition-colors first:border-t-0";

/** Small icon link that sits above a row's stretched link. */
const RowIconLink = ({
  children,
  label,
  ...link
}: {
  children: ReactNode;
  href?: string;
  label: string;
  sessionId?: string;
}) => {
  const className =
    "text-fg-3 hover:text-foreground hover:bg-surface-3 relative z-[1] grid size-6.5 shrink-0 place-items-center rounded-md transition-colors [&_svg]:size-3.5";
  if (link.sessionId) {
    return (
      <Link
        aria-label={label}
        className={className}
        params={{ sessionId: link.sessionId }}
        title={label}
        to="/sessions/$sessionId"
      >
        {children}
      </Link>
    );
  }
  return (
    <a
      aria-label={label}
      className={className}
      href={link.href}
      rel="noopener noreferrer"
      target="_blank"
      title={label}
    >
      {children}
    </a>
  );
};

const RowLinks = ({
  prUrl,
  prNumber,
  sessionId,
}: {
  prNumber?: number;
  prUrl?: string;
  sessionId?: string;
}) => (
  <>
    {prUrl ? (
      <RowIconLink
        href={prUrl}
        label={
          prNumber === undefined
            ? "Open pull request on GitHub"
            : `Open pull request #${prNumber} on GitHub`
        }
      >
        <Icon aria-hidden="true" icon={GitPullRequestIcon} />
      </RowIconLink>
    ) : null}
    {sessionId ? (
      <RowIconLink label="Open session" sessionId={sessionId}>
        <Icon aria-hidden="true" icon={ComputerTerminal01Icon} />
      </RowIconLink>
    ) : null}
  </>
);

const PanelMessage = ({
  icon,
  title,
  description,
  tone = "default",
}: {
  description: string;
  icon: AppIcon;
  title: string;
  tone?: "default" | "error";
}) => (
  <div className="border-divider flex flex-col items-center gap-1.5 border-t px-4 py-7 text-center">
    <Icon
      aria-hidden="true"
      className={cn("size-[22px]", tone === "error" ? "text-red" : "text-fg-4")}
      icon={icon}
    />
    <p className="text-md font-semibold tracking-[-0.01em]">{title}</p>
    <p className="text-fg-2 max-w-[340px] text-sm">{description}</p>
  </div>
);

const RowsSkeleton = ({ rows }: { rows: number }) => (
  <div aria-busy="true" className="border-divider border-t">
    <span className="sr-only">Loading</span>
    {SKELETON_KEYS.slice(0, rows).map((key) => (
      <div
        className="border-divider flex min-h-[52px] items-center gap-2.5 border-t px-3.5 py-2 first:border-t-0"
        key={key}
      >
        <Skeleton className="rounded-pill size-1.5 shrink-0" />
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <Skeleton className="rounded-pill h-3.5 w-3/5" />
          <Skeleton className="rounded-pill h-3 w-2/5" />
        </span>
        <Skeleton className="rounded-pill h-3 w-12 shrink-0" />
      </div>
    ))}
  </div>
);

/** Whether a list query is loading, failed, or ready. */
export type ListState = "pending" | "error" | "ready";

export const listState = (isPending: boolean, isError: boolean): ListState => {
  if (isError) {
    return "error";
  }
  return isPending ? "pending" : "ready";
};

const Panel = ({
  id,
  title,
  meta,
  children,
}: {
  children: ReactNode;
  id: string;
  meta?: ReactNode;
  title: string;
}) => (
  <section aria-labelledby={id}>
    <Card className="overflow-hidden">
      <CardHeader>
        <CardTitle className="flex items-baseline gap-2">
          <h2 className="text-base font-semibold" id={id}>
            {title}
          </h2>
          {meta}
        </CardTitle>
      </CardHeader>
      {children}
    </Card>
  </section>
);

// ---- Now ------------------------------------------------------------------------------

const NowRow = ({ item, now }: { item: NowItem; now: number }) => (
  <li className={ROW}>
    <PipDot tone={item.tone} />
    <ThreadLink className={STRETCHED} threadId={threadParam(item.threadKey)}>
      <span className="flex min-w-0 items-center gap-2">
        <ThreadKey value={item.threadKey} />
        <span className="min-w-0 truncate text-base font-[450]">
          {item.title}
        </span>
      </span>
      <span className="text-fg-2 mt-0.5 block truncate text-sm">
        {item.label}
      </span>
    </ThreadLink>
    {item.needsYou ? (
      <Badge className="relative z-[1]" variant="amber">
        Needs you
      </Badge>
    ) : null}
    <span className="text-fg-3 flex shrink-0 flex-col items-end gap-0.5 text-xs tabular-nums">
      <span title="Started">{formatAgoAt(item.since, now)}</span>
      <span title="Cost so far">{formatUsd(item.costUsd)}</span>
    </span>
    <RowLinks prUrl={item.prUrl} sessionId={item.sessionId} />
  </li>
);

const NowBody = ({
  items,
  now,
  state,
  idleText,
}: {
  idleText: string;
  items: readonly NowItem[];
  now: number;
  state: ListState;
}) => {
  if (state === "pending") {
    return <RowsSkeleton rows={2} />;
  }
  if (state === "error") {
    return (
      <PanelMessage
        description="Check your connection; it retries on its own."
        icon={AlertCircleIcon}
        title="Couldn't load current work"
        tone="error"
      />
    );
  }
  if (items.length === 0) {
    return (
      <PanelMessage description={idleText} icon={Pulse01Icon} title="Idle" />
    );
  }
  return (
    <ul className="border-divider flex flex-col border-t">
      {items.map((item) => (
        <NowRow item={item} key={item.id} now={now} />
      ))}
    </ul>
  );
};

/** Threads (or sessions) the teammate is working on right now. */
export const NowPanel = ({
  idleText,
  items,
  now,
  state,
}: {
  idleText: string;
  items: readonly NowItem[];
  now: number;
  state: ListState;
}) => (
  <Panel
    id="teammate-now"
    meta={
      state === "ready" ? (
        <span className="text-fg-3 text-base font-normal tabular-nums">
          {items.length}
        </span>
      ) : null
    }
    title="Now"
  >
    <NowBody idleText={idleText} items={items} now={now} state={state} />
  </Panel>
);

// ---- Recent work ----------------------------------------------------------------------

const outcomeInfo: Record<
  Outcome,
  { glyph: ThreadStatus; label: string; tone: string }
> = {
  done: { glyph: "done", label: "Done", tone: "text-fg-2" },
  completed: { glyph: "done", label: "Completed", tone: "text-fg-2" },
  failed: { glyph: "failed", label: "Failed", tone: "text-red" },
  cancelled: { glyph: "cancelled", label: "Cancelled", tone: "text-fg-3" },
  stopped: { glyph: "cancelled", label: "Stopped", tone: "text-fg-3" },
};

const RecentRow = ({ item, now }: { item: RecentItem; now: number }) => {
  const info = outcomeInfo[item.outcome];
  return (
    <li className={ROW}>
      <StatusIcon className="shrink-0" status={info.glyph} />
      <ThreadLink className={STRETCHED} threadId={threadParam(item.threadKey)}>
        <span className="flex min-w-0 items-center gap-2">
          <ThreadKey value={item.threadKey} />
          <span className="min-w-0 truncate text-base font-[450]">
            {item.title}
          </span>
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-sm">
          <span className={cn("shrink-0", info.tone)}>{info.label}</span>
          {item.error ? (
            <>
              <span aria-hidden="true" className="text-fg-4">
                ·
              </span>
              <span className="text-fg-2 min-w-0 truncate" title={item.error}>
                {item.error}
              </span>
            </>
          ) : null}
        </span>
      </ThreadLink>
      <span className="text-fg-3 flex shrink-0 flex-col items-end gap-0.5 text-xs tabular-nums">
        <span title="Finished">{formatAgoAt(item.endedAt, now)}</span>
        <span>
          <span title="Duration">{formatDuration(item.durationMs)}</span>
          <span aria-hidden="true"> · </span>
          <span title="Cost">{formatUsd(item.costUsd)}</span>
        </span>
      </span>
      <RowLinks
        prNumber={item.prNumber}
        prUrl={item.prUrl}
        sessionId={item.sessionId}
      />
    </li>
  );
};

const RecentBody = ({
  items,
  now,
  state,
}: {
  items: readonly RecentItem[];
  now: number;
  state: ListState;
}) => {
  if (state === "pending") {
    return <RowsSkeleton rows={3} />;
  }
  if (state === "error") {
    return (
      <PanelMessage
        description="Check your connection; it retries on its own."
        icon={AlertCircleIcon}
        title="Couldn't load recent work"
        tone="error"
      />
    );
  }
  if (items.length === 0) {
    return (
      <PanelMessage
        description="Finished runs show up here with their outcome, duration and cost."
        icon={Clock02Icon}
        title="Nothing finished yet"
      />
    );
  }
  return (
    <ul className="border-divider flex flex-col border-t">
      {items.map((item) => (
        <RecentRow item={item} key={item.id} now={now} />
      ))}
    </ul>
  );
};

/** "12 this week", "50+ this week" when every fetched run is this week. */
const thisWeekText = (
  items: readonly RecentItem[],
  now: number,
  limit: number
) => {
  const count = items.filter((item) => item.endedAt >= now - WEEK_MS).length;
  return `${count}${count >= limit ? "+" : ""} this week`;
};

/** Finished runs, newest first, with outcome, duration and cost. */
export const RecentPanel = ({
  items,
  limit,
  now,
  state,
}: {
  items: readonly RecentItem[];
  /** Rows fetched; a full page of this week's runs reads "N+". */
  limit: number;
  now: number;
  state: ListState;
}) => {
  const [expanded, setExpanded] = useState(false);
  const showAll = useCallback(() => setExpanded(true), []);
  const visible = expanded ? items : items.slice(0, RECENT_VISIBLE);
  const hidden = items.length - visible.length;
  return (
    <Panel
      id="teammate-recent"
      meta={
        state === "ready" && items.length > 0 ? (
          <span className="text-fg-3 text-sm font-normal tabular-nums">
            {thisWeekText(items, now, limit)}
          </span>
        ) : null
      }
      title="Recent work"
    >
      <RecentBody items={visible} now={now} state={state} />
      {state === "ready" && hidden > 0 ? (
        <button
          className="border-divider text-fg-3 hover:bg-surface-2 hover:text-foreground flex h-7.5 w-full items-center border-t px-3.5 text-sm transition-colors"
          onClick={showAll}
          type="button"
        >
          Show {hidden} more
        </button>
      ) : null}
    </Panel>
  );
};
