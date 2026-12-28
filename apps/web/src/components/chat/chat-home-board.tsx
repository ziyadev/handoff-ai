import {
  Activity01Icon,
  ArrowRight01Icon,
  BookOpen01Icon,
  Bug01Icon,
  GitCompareIcon,
  Idea01Icon,
  InboxIcon,
  SparklesIcon,
  TestTube01Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useMemo } from "react";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import type { PipTone } from "#/components/thread/thread-parts.tsx";
import { ParticipantAvatar } from "#/components/thread/thread-parts.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { ChatSuggestion, SuggestionKind } from "#/lib/chat-home.ts";
import { homeSuggestions } from "#/lib/chat-home.ts";
import { chatListQuery } from "#/lib/chats-api.ts";
import type { LiveSession, NeedsYouItem } from "#/lib/home-cards.ts";
import { useLiveSessions, useNeedsYou } from "#/lib/home-cards.ts";
import { folderTail } from "#/lib/repo-label.ts";
import type { Repository } from "#/lib/repositories.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";
import { useNow } from "#/lib/signals.ts";
import type { Participant } from "#/lib/thread-types.ts";
import type { ThreadListItem } from "#/lib/threads.ts";
import {
  formatAgoAt,
  threadListQuery,
  threadParam,
  toListItem,
} from "#/lib/threads.ts";

/** "Right now" stays a glance: at most this many lines. */
const MAX_LINES = 3;
/** A finished task stays worth a line for a day. */
const DONE_FRESH_MS = 86_400_000;
const NO_FOLDERS: readonly Repository[] = [];
const NO_THREADS: readonly ThreadListItem[] = [];

const folderName = (folder: Repository): string =>
  folder.localPath ? folderTail(folder.localPath) : folder.name;

// ---- Suggestions -----------------------------------------------------------------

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

const SuggestionChip = ({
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
        className="bg-background text-fg-2 hover:border-border-strong hover:text-foreground focus-visible:ring-ring group/chip flex h-9 max-w-[19rem] min-w-0 items-center gap-2 rounded-full border px-3.5 text-sm transition-[color,border-color,transform] duration-140 outline-none hover:-translate-y-px focus-visible:ring-2"
        onClick={pick}
        type="button"
      >
        <Icon
          className="text-fg-4 group-hover/chip:text-brand size-4 shrink-0 transition-colors"
          icon={icon}
        />
        <span className="truncate">{suggestion.title}</span>
      </button>
    </li>
  );
};

// ---- Right now -------------------------------------------------------------------

interface NowLine {
  avatar?: Participant;
  id: string;
  /** The words before the rest, a little stronger ("Fixer", "Waiting for you:"). */
  lead: string;
  rest: string;
  /** Where a click goes: the task, at the right message when there is one. */
  thread: { hash?: string; id: string };
  time?: string;
  tone: PipTone;
}

const dotClass: Record<PipTone, string> = {
  working: "bg-st-progress live-dot",
  attention: "bg-brand",
  done: "bg-green",
  error: "bg-red",
  idle: "bg-fg-4",
};

const quoted = (title: string) => `“${title}”`;

const needsLine = (item: NeedsYouItem): NowLine => ({
  id: `needs-${item.id}`,
  avatar: item.from,
  lead: "Waiting for you:",
  rest: item.text,
  thread: { id: item.link.threadId, hash: item.link.hash },
  time: item.time,
  tone: item.kind === "failure" ? "error" : "attention",
});

const sessionLine = (
  session: LiveSession,
  titles: ReadonlyMap<string, string>
): NowLine => {
  const title = titles.get(session.threadKey);
  const what = title ? quoted(title) : "a task";
  const working = session.tone === "working";
  return {
    id: `session-${session.id}`,
    avatar: session.participant,
    lead: session.agent,
    rest: working ? `is working on ${what}` : `is waiting on ${what}`,
    thread: { id: threadParam(session.threadKey) },
    tone: session.tone,
  };
};

const doneLine = (thread: ThreadListItem, now: number): NowLine => {
  const [agent] = thread.agents;
  return {
    id: `done-${thread.id}`,
    avatar: agent,
    lead: agent?.name ?? "Your agent",
    rest: `finished ${quoted(thread.title)}`,
    thread: { id: thread.id },
    time: formatAgoAt(thread.updatedAt, now),
    tone: "done",
  };
};

/** What needs the person first, then who is working, then what just finished. */
const useNowLines = () => {
  const now = useNow();
  const sessions = useLiveSessions();
  const needsYou = useNeedsYou();
  const { data: threadRows } = useQuery(threadListQuery);
  const threads = useMemo(
    () => (threadRows ? threadRows.map(toListItem) : NO_THREADS),
    [threadRows]
  );
  const lines = useMemo(() => {
    const titles = new Map(threads.map((item) => [item.key, item.title]));
    const done = threads
      .filter(
        (item) => item.status === "done" && now - item.updatedAt < DONE_FRESH_MS
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);
    return [
      ...needsYou.items.map(needsLine),
      ...sessions.items.map((session) => sessionLine(session, titles)),
      ...done.map((item) => doneLine(item, now)),
    ];
  }, [needsYou.items, now, sessions.items, threads]);
  return {
    lines,
    isPending:
      sessions.isPending || needsYou.isPending || threadRows === undefined,
  };
};

const NowRow = ({ line }: { line: NowLine }) => (
  <li>
    <ThreadLink
      className="hover:bg-surface-2 focus-visible:bg-surface-2 group/now -mx-3 flex min-h-12 min-w-0 items-center gap-3 rounded-xl px-3 py-2 transition-colors outline-none"
      hash={line.thread.hash}
      threadId={line.thread.id}
    >
      <span className="relative shrink-0">
        <ParticipantAvatar participant={line.avatar} size={26} />
        <span
          aria-hidden="true"
          className={cn(
            "ring-app-bg absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2",
            dotClass[line.tone]
          )}
        />
      </span>
      <span className="min-w-0 flex-1 truncate text-base">
        <span className="text-foreground font-medium">{line.lead}</span>{" "}
        <span className="text-fg-2">{line.rest}</span>
      </span>
      {line.time ? (
        <span className="text-fg-4 shrink-0 text-sm group-hover/now:hidden">
          {line.time}
        </span>
      ) : null}
      <Icon
        className={cn(
          "text-fg-3 size-4 shrink-0",
          line.time
            ? "hidden group-hover/now:block"
            : "opacity-0 group-hover/now:opacity-100"
        )}
        icon={ArrowRight01Icon}
      />
    </ThreadLink>
  </li>
);

const RightNow = ({ brandNew }: { brandNew: boolean }) => {
  const { lines, isPending } = useNowLines();
  if (isPending) {
    return <div aria-busy="true" className="h-24" />;
  }
  let body: ReactNode = (
    <ul className="flex flex-col">
      {lines.slice(0, MAX_LINES).map((line) => (
        <NowRow key={line.id} line={line} />
      ))}
    </ul>
  );
  if (lines.length === 0) {
    body = brandNew ? (
      <p className="text-fg-3 text-base leading-relaxed">
        Nothing yet. Tell Handoff what you need, or{" "}
        <Link
          className="text-brand hover:text-brand-strong focus-visible:ring-ring rounded-sm font-medium outline-none focus-visible:ring-2"
          to="/repositories"
        >
          add a folder
        </Link>{" "}
        so it knows where your work lives.
      </p>
    ) : (
      <p className="text-fg-3 text-base">
        All quiet. Your agents are ready when you are.
      </p>
    );
  }
  return (
    <section
      aria-labelledby="right-now"
      className="animate-rise-in flex flex-col gap-3 [animation-delay:120ms]"
    >
      <header className="flex items-baseline justify-between">
        <h2 className="text-fg-3 text-sm font-medium" id="right-now">
          Right now
        </h2>
        {lines.length > 0 ? (
          <Link
            className="text-fg-3 hover:text-foreground focus-visible:ring-ring flex items-center gap-1 rounded-sm text-sm transition-colors outline-none focus-visible:ring-2"
            to="/threads"
          >
            See everything
            <Icon className="size-3.5" icon={ArrowRight01Icon} />
          </Link>
        ) : null}
      </header>
      {body}
    </section>
  );
};

// ---- The board ---------------------------------------------------------------------

interface ChatHomeBoardProps {
  className?: string;
  /** Points the new chat at a folder and focuses the composer. */
  onAskFolder: (repositoryId: string) => void;
  /** Fills the composer (and the folder, when the idea is about one). */
  onPick: (suggestion: ChatSuggestion) => void;
}

/**
 * Under the empty composer, kept calm: a few soft ideas to start from, and
 * one short "Right now" list in plain words (what waits on the person, who
 * is working, what just finished). Everything else is one click away.
 */
export const ChatHomeBoard = ({ className, onPick }: ChatHomeBoardProps) => {
  const sessions = useLiveSessions();
  const needsYou = useNeedsYou();
  const { data: chatsData } = useQuery(chatListQuery);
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
      }),
    [folders, needsYou.items.length, sessions.running]
  );
  const brandNew =
    overview !== undefined &&
    folders.length === 0 &&
    (chatsData?.length ?? 0) === 0;

  return (
    <div className={cn("flex flex-col gap-14 pt-5 pb-10", className)}>
      <ul
        aria-label="Ideas to start with"
        className="animate-rise-in flex flex-wrap justify-center gap-2 [animation-delay:60ms]"
      >
        {suggestions.map((suggestion) => (
          <SuggestionChip
            key={suggestion.id}
            onPick={onPick}
            suggestion={suggestion}
          />
        ))}
      </ul>
      <div className="mx-auto w-full max-w-[600px]">
        <RightNow brandNew={brandNew} />
      </div>
    </div>
  );
};
