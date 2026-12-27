import {
  Activity01Icon,
  ArrowRight01Icon,
  BookOpen01Icon,
  Bug01Icon,
  CheckmarkCircle02Icon,
  Coffee02Icon,
  FolderAddIcon,
  GitCompareIcon,
  Idea01Icon,
  InboxIcon,
  SparklesIcon,
  TestTube01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useMemo } from "react";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import { ParticipantAvatar } from "#/components/thread/thread-parts.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { ChatSuggestion, SuggestionKind } from "#/lib/chat-home.ts";
import { homeSuggestions } from "#/lib/chat-home.ts";
import type { NeedsYouItem, NeedsYouKind } from "#/lib/home-cards.ts";
import { useLiveSessions, useNeedsYou } from "#/lib/home-cards.ts";
import { folderTail } from "#/lib/repo-label.ts";
import type { Repository } from "#/lib/repositories.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";
import type { AgentParticipant } from "#/lib/thread-types.ts";
import type { ThreadListItem } from "#/lib/threads.ts";
import { threadListQuery, toListItem } from "#/lib/threads.ts";

const MAX_SUGGESTIONS = 3;
const MAX_WORKING = 3;
const MAX_DONE = 4;
const NO_FOLDERS: readonly Repository[] = [];
const NO_ITEMS: readonly ThreadListItem[] = [];

const folderName = (folder: Repository): string =>
  folder.localPath ? folderTail(folder.localPath) : folder.name;

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** The start of today, local time (what "Done today" counts from). */
const startOfToday = (): number => {
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  return day.getTime();
};

/** Tasks, from the same list the Tasks page reads. */
const useTaskBuckets = () => {
  const { data, isError } = useQuery(threadListQuery);
  return useMemo(() => {
    const items = data ? data.map(toListItem) : NO_ITEMS;
    const since = startOfToday();
    const recent = [...items].sort((a, b) => b.updatedAt - a.updatedAt);
    return {
      isPending: data === undefined && !isError,
      working: recent.filter(
        (item) => item.status === "running" || item.status === "queued"
      ),
      done: recent.filter(
        (item) => item.status === "done" && item.updatedAt >= since
      ),
    };
  }, [data, isError]);
};

// ---- A bento card ----------------------------------------------------------------

type Tint = "brand" | "progress" | "done";

const TINT: Record<Tint, { chip: string; glow: string }> = {
  brand: {
    chip: "bg-brand-soft text-brand",
    glow: "bg-brand",
  },
  progress: {
    chip: "bg-[color-mix(in_oklch,var(--st-progress)_14%,transparent)] text-st-progress",
    glow: "bg-st-progress",
  },
  done: {
    chip: "bg-[color-mix(in_oklch,var(--green)_14%,transparent)] text-green",
    glow: "bg-green",
  },
};

interface BentoCardProps {
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  icon: AppIcon;
  /** One friendly line under the title. */
  lead: ReactNode;
  tint: Tint;
  title: string;
}

/** A big, soft card: a friendly icon, a title, one line, one action. */
const BentoCard = ({
  action,
  children,
  className,
  icon,
  lead,
  tint,
  title,
}: BentoCardProps) => (
  <section
    aria-label={title}
    className={cn(
      "bg-card relative flex min-w-0 flex-col overflow-hidden rounded-2xl border p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)]",
      className
    )}
  >
    <span
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute -top-16 -right-16 size-40 rounded-full opacity-[0.07] blur-3xl",
        TINT[tint].glow
      )}
    />
    <header className="flex items-center gap-3">
      <span
        className={cn(
          "grid size-10 shrink-0 place-items-center rounded-xl",
          TINT[tint].chip
        )}
      >
        <Icon className="size-5" icon={icon} />
      </span>
      <span className="flex min-w-0 flex-col">
        <h2 className="text-md font-semibold tracking-[-0.01em]">{title}</h2>
        <p className="text-fg-3 truncate text-sm">{lead}</p>
      </span>
    </header>
    <div className="mt-4 flex min-h-0 flex-1 flex-col">{children}</div>
    {action ? <div className="mt-4 flex">{action}</div> : null}
  </section>
);

const CardSkeleton = () => (
  <div aria-busy="true" className="flex flex-col gap-2">
    <span className="sr-only">Loading</span>
    <Skeleton className="h-4 w-4/5" />
    <Skeleton className="h-4 w-3/5" />
  </div>
);

/** A calm "nothing here" line with a small icon. */
const Quiet = ({ children, icon }: { children: ReactNode; icon: AppIcon }) => (
  <p className="text-fg-3 flex flex-1 items-center gap-2 text-sm">
    <Icon className="text-fg-4 size-4 shrink-0" icon={icon} />
    {children}
  </p>
);

// ---- Needs you ---------------------------------------------------------------------

/** What the one button says for the top item. */
const needsAction: Record<NeedsYouKind, string> = {
  approval: "Take a look",
  request: "Answer",
  mention: "Reply",
  pr: "Review the changes",
  failure: "See what happened",
  assignment: "Open it",
  connection: "Reconnect",
};

/** The top item, said plainly: who asks, and what. */
const needsLine: Record<NeedsYouKind, string> = {
  approval: "wants your OK",
  request: "has a question",
  mention: "mentioned you",
  pr: "has changes for you to review",
  failure: "got stuck",
  assignment: "passed you something",
  connection: "lost its connection",
};

const TopNeed = ({ item }: { item: NeedsYouItem }) => (
  <div className="bg-surface-2/60 flex min-w-0 items-start gap-3 rounded-xl p-3">
    <ParticipantAvatar participant={item.from} size={28} />
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="text-sm">
        <span className="font-medium">{item.fromName}</span>{" "}
        <span className="text-fg-2">{needsLine[item.kind]}</span>
      </span>
      <span className="text-fg-3 line-clamp-2 text-sm">{item.text}</span>
    </span>
  </div>
);

const NeedsYouCard = () => {
  const needsYou = useNeedsYou();
  const [top] = needsYou.items;
  const count = needsYou.items.length;
  let body: ReactNode = <CardSkeleton />;
  let lead = "Checking…";
  let action: ReactNode;
  if (!needsYou.isPending) {
    if (top) {
      lead = "Waiting for your answer";
      body = <TopNeed item={top} />;
      action = (
        <div className="flex w-full items-center gap-3">
          <Button asChild size="lg">
            <ThreadLink hash={top.link.hash} threadId={top.link.threadId}>
              {needsAction[top.kind]}
              <Icon icon={ArrowRight01Icon} />
            </ThreadLink>
          </Button>
          {count > 1 ? (
            <Link
              className="text-fg-3 hover:text-foreground text-sm transition-colors"
              to="/inbox"
            >
              See all {count}
            </Link>
          ) : null}
        </div>
      );
    } else {
      lead = "All clear";
      body = <Quiet icon={Coffee02Icon}>You're all caught up. Enjoy.</Quiet>;
    }
  }
  return (
    <BentoCard
      action={action}
      icon={InboxIcon}
      lead={lead}
      tint="brand"
      title="Needs you"
    >
      <div className="flex items-baseline gap-2">
        <span
          className={cn(
            "text-[40px] leading-none font-semibold tracking-[-0.03em] tabular-nums",
            count > 0 ? "text-brand" : "text-fg-4"
          )}
        >
          {needsYou.isPending ? "–" : String(count)}
        </span>
      </div>
      <div className="mt-3">{body}</div>
    </BentoCard>
  );
};

// ---- In progress -----------------------------------------------------------------

/** A gentle, endless bar: work is moving, no fake percentage. */
const GentleProgress = () => (
  <span
    aria-hidden="true"
    className="bg-surface-3 block h-1.5 overflow-hidden rounded-full"
  >
    <span className="block h-full w-full [animation:live-sweep_2.6s_ease-in-out_infinite] bg-[length:45%_100%] bg-[linear-gradient(90deg,transparent,var(--st-progress),transparent)] bg-no-repeat" />
  </span>
);

const firstWorker = (item: ThreadListItem): AgentParticipant | undefined =>
  item.agents.find((agent) => agent.kind !== "orchestrator") ?? item.agents[0];

const lowerFirst = (text: string) =>
  text.length > 0 ? `${text[0]?.toLowerCase()}${text.slice(1)}` : text;

const WorkingRow = ({ item }: { item: ThreadListItem }) => {
  const agent = firstWorker(item);
  const who = agent?.name ?? "Handoff";
  const queued = item.status === "queued";
  return (
    <li>
      <ThreadLink
        className="hover:bg-surface-2 focus-visible:bg-surface-2 -mx-2 flex min-w-0 flex-col gap-2 rounded-xl px-2 py-2 transition-colors outline-none"
        threadId={item.id}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          {agent ? (
            <ParticipantAvatar participant={agent} showState size={26} />
          ) : null}
          <span className="line-clamp-2 min-w-0 text-sm leading-snug">
            <span className="font-medium">{who}</span>{" "}
            <span className="text-fg-2">
              {queued ? "will start on" : "is working on"}{" "}
              {lowerFirst(item.title)}
            </span>
          </span>
        </span>
        <GentleProgress />
      </ThreadLink>
    </li>
  );
};

const InProgressCard = ({
  isPending,
  items,
  noFolders,
}: {
  isPending: boolean;
  items: readonly ThreadListItem[];
  noFolders: boolean;
}) => {
  let body: ReactNode = <CardSkeleton />;
  let lead = "Checking…";
  let action: ReactNode;
  if (!isPending) {
    if (items.length > 0) {
      lead = `${plural(items.length, "task", "tasks")} moving along`;
      body = (
        <ul className="flex flex-col gap-1">
          {items.slice(0, MAX_WORKING).map((item) => (
            <WorkingRow item={item} key={item.id} />
          ))}
        </ul>
      );
      action = (
        <Button asChild variant="secondary">
          <Link to="/threads">
            See all work
            <Icon icon={ArrowRight01Icon} />
          </Link>
        </Button>
      );
    } else if (noFolders) {
      lead = "Your agents are ready";
      body = (
        <Quiet icon={SparklesIcon}>
          Add a folder so they know where your work lives.
        </Quiet>
      );
      action = (
        <Button asChild variant="secondary">
          <Link to="/repositories">
            <Icon icon={FolderAddIcon} />
            Add a folder
          </Link>
        </Button>
      );
    } else {
      lead = "Your agents are ready";
      body = (
        <Quiet icon={SparklesIcon}>
          No one is busy. Ask above and they'll get going.
        </Quiet>
      );
    }
  }
  return (
    <BentoCard
      action={action}
      icon={Activity01Icon}
      lead={lead}
      tint="progress"
      title="In progress"
    >
      {body}
    </BentoCard>
  );
};

// ---- Done today --------------------------------------------------------------------

const DoneTodayCard = ({
  isPending,
  items,
}: {
  isPending: boolean;
  items: readonly ThreadListItem[];
}) => {
  let body: ReactNode = <CardSkeleton />;
  let lead = "Checking…";
  let action: ReactNode;
  if (!isPending) {
    if (items.length > 0) {
      lead = `${plural(items.length, "thing", "things")} finished`;
      body = (
        <ul className="flex flex-col gap-0.5">
          {items.slice(0, MAX_DONE).map((item) => (
            <li key={item.id}>
              <ThreadLink
                className="hover:bg-surface-2 focus-visible:bg-surface-2 -mx-2 flex min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors outline-none"
                threadId={item.id}
              >
                <span className="bg-green text-background grid size-4.5 shrink-0 place-items-center rounded-full">
                  <Icon className="size-3" icon={Tick02Icon} />
                </span>
                <span className="text-fg-2 line-clamp-2 text-sm leading-snug">
                  {item.title}
                </span>
              </ThreadLink>
            </li>
          ))}
        </ul>
      );
      action = (
        <Button asChild variant="ghost">
          <Link to="/threads">
            Look back
            <Icon icon={ArrowRight01Icon} />
          </Link>
        </Button>
      );
    } else {
      lead = "Nothing finished yet";
      body = (
        <Quiet icon={CheckmarkCircle02Icon}>Finished work shows up here.</Quiet>
      );
    }
  }
  return (
    <BentoCard
      action={action}
      icon={CheckmarkCircle02Icon}
      lead={lead}
      tint="done"
      title="Done today"
    >
      {body}
    </BentoCard>
  );
};

// ---- Starters ------------------------------------------------------------------------

const suggestionIcon: Record<SuggestionKind, AppIcon> = {
  changes: GitCompareIcon,
  tests: TestTube01Icon,
  explain: BookOpen01Icon,
  needs: InboxIcon,
  running: Activity01Icon,
  idea: Idea01Icon,
};

const ideaIcon: Record<string, AppIcon> = {
  "Fix a bug": Bug01Icon,
  "Plan a feature": SparklesIcon,
  "Explain a folder": BookOpen01Icon,
  "What's running?": Activity01Icon,
};

const Starter = ({
  onPick,
  suggestion,
}: {
  onPick: (suggestion: ChatSuggestion) => void;
  suggestion: ChatSuggestion;
}) => {
  const pick = useCallback(() => onPick(suggestion), [onPick, suggestion]);
  const icon =
    suggestion.kind === "idea"
      ? (ideaIcon[suggestion.title] ?? Idea01Icon)
      : suggestionIcon[suggestion.kind];
  return (
    <li className="min-w-0">
      <button
        className="bg-card hover:bg-surface-2 hover:border-border-strong focus-visible:ring-ring text-fg-2 hover:text-foreground flex h-8 max-w-[280px] min-w-0 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors outline-none focus-visible:ring-2"
        onClick={pick}
        type="button"
      >
        <Icon className="text-fg-3 size-3.5 shrink-0" icon={icon} />
        <span className="truncate">{suggestion.title}</span>
      </button>
    </li>
  );
};

// ---- The board -----------------------------------------------------------------------

interface ChatHomeBoardProps {
  className?: string;
  /** Points the new chat at a folder and focuses the composer. */
  onAskFolder: (repositoryId: string) => void;
  /** Fills the composer (and the folder, when the idea is about one). */
  onPick: (suggestion: ChatSuggestion) => void;
}

/**
 * Under the composer: a few friendly starters, then three soft cards in
 * plain words: what needs you, what's moving, what got done today. Details
 * are one click away.
 */
export const ChatHomeBoard = ({ className, onPick }: ChatHomeBoardProps) => {
  const sessions = useLiveSessions();
  const needsYou = useNeedsYou();
  const tasks = useTaskBuckets();
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  const folders = useMemo(
    () =>
      [...(overview?.repositories ?? NO_FOLDERS)].sort(
        (a, b) => (b.pushedAt ?? b.addedAt) - (a.pushedAt ?? a.addedAt)
      ),
    [overview]
  );
  const suggestions = useMemo(
    () =>
      homeSuggestions({
        folders: folders.map((folder) => ({
          _id: folder._id,
          name: folderName(folder),
        })),
        needsYou: needsYou.items.length,
        running: sessions.running,
      }).slice(0, MAX_SUGGESTIONS),
    [folders, needsYou.items.length, sessions.running]
  );

  return (
    <div className={cn("flex flex-col gap-6 pt-4 pb-10", className)}>
      <ul
        aria-label="Ideas to start with"
        className="animate-rise-in flex flex-wrap justify-center gap-2 [animation-delay:60ms]"
      >
        {suggestions.map((suggestion) => (
          <Starter
            key={suggestion.id}
            onPick={onPick}
            suggestion={suggestion}
          />
        ))}
      </ul>
      <div className="animate-rise-in -mx-24 grid grid-cols-3 gap-4 [animation-delay:120ms] max-[1180px]:mx-0 max-[900px]:grid-cols-1">
        <NeedsYouCard />
        <InProgressCard
          isPending={tasks.isPending}
          items={tasks.working}
          noFolders={folders.length === 0}
        />
        <DoneTodayCard isPending={tasks.isPending} items={tasks.done} />
      </div>
    </div>
  );
};
