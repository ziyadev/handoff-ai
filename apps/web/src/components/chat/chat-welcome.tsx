import {
  Activity01Icon,
  ArrowRight01Icon,
  BookOpen01Icon,
  Bug01Icon,
  FolderAddIcon,
  GitCompareIcon,
  Idea01Icon,
  InboxIcon,
  SparklesIcon,
  TestTube01Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode, RefObject } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { LeadAvatar } from "#/components/orchestrator/lead-mark.tsx";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import { ParticipantAvatar } from "#/components/thread/thread-parts.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { useCurrentUser } from "#/lib/auth-user.ts";
import type { ChatSuggestion, SuggestionKind } from "#/lib/chat-home.ts";
import { homeSuggestions } from "#/lib/chat-home.ts";
import { greetingFor } from "#/lib/chats.ts";
import type { NeedsYouItem, NeedsYouKind } from "#/lib/home-cards.ts";
import type { Recap, RecapDone } from "#/lib/home-recap.ts";
import { recapSentences, useRecap } from "#/lib/home-recap.ts";
import { folderTail } from "#/lib/repo-label.ts";
import type { Repository } from "#/lib/repositories.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";

const AVATAR_PX = 30;
const MAX_ASKS = 3;
const NO_FOLDERS: readonly Repository[] = [];

const BUBBLE =
  "bg-background shadow-card w-fit max-w-[560px] rounded-2xl rounded-tl-md border px-4 py-3 text-base leading-[1.55]";
const QUICK_REPLY =
  "border-brand-line text-brand hover:bg-brand-soft focus-visible:ring-ring rounded-pill inline-flex h-7.5 items-center gap-1.5 border px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-2";

/** "Good evening, Sam", read once on the client (no hydration mismatch). */
const useGreeting = (name: string) => {
  const [greeting, setGreeting] = useState("");
  useEffect(() => {
    setGreeting(greetingFor(new Date().getHours(), name));
  }, [name]);
  return greeting;
};

/** How a quick reply to each kind of ask reads. */
const replyLabel: Record<NeedsYouKind, string> = {
  approval: "Take a look",
  request: "Answer",
  mention: "Reply",
  pr: "Review the changes",
  failure: "See what happened",
  assignment: "Open it",
  connection: "Reconnect",
};

const askVerb: Record<NeedsYouKind, string> = {
  approval: "would like your okay",
  request: "has a question",
  mention: "mentioned you",
  pr: "has changes ready for you",
  failure: "ran into a problem",
  assignment: "handed you something",
  connection: "lost a connection",
};

/** One thing waiting on the person, as a message with a quick reply. */
const AskBubble = ({ item }: { item: NeedsYouItem }) => (
  <li className={cn(BUBBLE, "flex flex-col gap-2.5")}>
    <span className="flex items-center gap-2 text-sm">
      <ParticipantAvatar participant={item.from} size={20} />
      <span className="text-fg-2">
        <span className="text-foreground font-medium">{item.fromName}</span>{" "}
        {askVerb[item.kind]}
      </span>
    </span>
    <span className="line-clamp-2">{item.text}</span>
    <span>
      <ThreadLink
        className={QUICK_REPLY}
        hash={item.link.hash}
        threadId={item.link.threadId}
      >
        {replyLabel[item.kind]}
        <Icon className="size-3.5" icon={ArrowRight01Icon} />
      </ThreadLink>
    </span>
  </li>
);

/** A task that waits on the person, as a message with a quick reply. */
const WaitingBubble = ({ item }: { item: RecapDone }) => (
  <li className={cn(BUBBLE, "flex flex-col gap-2.5")}>
    <span className="text-fg-2 text-sm">
      <span className="text-foreground font-medium">{item.agent}</span> is
      waiting for you
    </span>
    <span className="line-clamp-2">{item.title}</span>
    <span>
      <ThreadLink className={QUICK_REPLY} threadId={item.id}>
        Answer
        <Icon className="size-3.5" icon={ArrowRight01Icon} />
      </ThreadLink>
    </span>
  </li>
);

/** Handoff's line under its greeting: the recap, or a calm word. */
const RecapText = ({ folders, recap }: { folders: number; recap: Recap }) => {
  if (!recap.loaded) {
    return (
      <span aria-busy="true" className="mt-1 flex flex-col gap-1.5">
        <span className="sr-only">Catching up</span>
        <Skeleton className="h-4 w-72" />
        <Skeleton className="h-4 w-48" />
      </span>
    );
  }
  const lines = recapSentences(recap);
  if (lines.length > 0) {
    return (
      <span className="flex flex-col gap-1">
        {lines.map((line) => (
          <span key={line}>{line}</span>
        ))}
      </span>
    );
  }
  if (recap.totalTasks === 0 && folders === 0) {
    return (
      <span>
        I'm Handoff. Tell me what you need in plain words: a bug to fix, a
        question about a project, an idea to try. I'll plan it and hand it to
        one of your agents.
      </span>
    );
  }
  return (
    <span>
      All quiet. Your agents are ready whenever you are. What should we work on?
    </span>
  );
};

interface MessageProps {
  children: ReactNode;
  markRef?: RefObject<HTMLSpanElement | null>;
}

/** A Handoff message: the mark, its name, and the bubbles beside it. */
const HandoffMessage = ({ children, markRef }: MessageProps) => (
  <div className="flex items-start gap-3">
    <span className="mt-6 shrink-0" ref={markRef}>
      <LeadAvatar size={AVATAR_PX} />
    </span>
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <p className="text-fg-3 flex h-5 items-center gap-1.5 text-xs">
        <span className="text-fg-2 font-medium">Handoff</span>
        <span>now</span>
      </p>
      {children}
    </div>
  </div>
);

interface ChatWelcomeProps {
  className?: string;
  greetingRef: RefObject<HTMLDivElement | null>;
  /** The mark's slot (the first reply's mark takes over from it). */
  markRef: RefObject<HTMLSpanElement | null>;
}

/**
 * Home, before you write: Handoff greets you like a friend who kept an eye
 * on things, in one message that sums up what happened while you were away,
 * with a quick reply for each thing that waits on you.
 */
export const ChatWelcome = ({
  className,
  greetingRef,
  markRef,
}: ChatWelcomeProps) => {
  const { name } = useCurrentUser();
  const greeting = useGreeting(name);
  const recap = useRecap();
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  const folders = overview?.repositories.length ?? 0;
  const asks = recap.needsYou.slice(0, MAX_ASKS);
  const waits = recap.waiting.slice(0, Math.max(0, MAX_ASKS - asks.length));
  const more =
    recap.needsYou.length + recap.waiting.length - asks.length - waits.length;
  const brandNew = recap.loaded && recap.totalTasks === 0 && folders === 0;
  const hasWork = recap.running.length > 0 || recap.done.length > 0;
  return (
    <div
      className={cn("animate-rise-in flex flex-col pt-10 pb-4", className)}
      ref={greetingRef}
    >
      <p className="text-fg-4 mb-5 text-center text-xs font-medium">Today</p>
      <HandoffMessage markRef={markRef}>
        <div className={BUBBLE}>
          <p className="font-medium">{greeting ? `${greeting} 👋` : "Hi 👋"}</p>
          <p className="text-fg-2">
            <RecapText folders={folders} recap={recap} />
          </p>
        </div>
        {asks.length + waits.length > 0 ? (
          <ul aria-label="Waiting on you" className="flex flex-col gap-1.5">
            {asks.map((item) => (
              <AskBubble item={item} key={item.id} />
            ))}
            {waits.map((item) => (
              <WaitingBubble item={item} key={item.id} />
            ))}
          </ul>
        ) : null}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {brandNew ? (
            <Link className={QUICK_REPLY} to="/repositories">
              <Icon className="size-3.5" icon={FolderAddIcon} />
              Add a folder
            </Link>
          ) : null}
          {more > 0 ? (
            <Link className={QUICK_REPLY} to="/inbox">
              {`See ${more} more waiting`}
            </Link>
          ) : null}
          {hasWork ? (
            <Link className={QUICK_REPLY} to="/threads">
              See all tasks
            </Link>
          ) : null}
        </div>
      </HandoffMessage>
    </div>
  );
};

// ---- Suggestion chips (above the composer) ---------------------------------------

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

const folderName = (folder: Repository): string =>
  folder.localPath ? folderTail(folder.localPath) : folder.name;

const Chip = ({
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
        className="bg-background text-fg-2 hover:border-border-strong hover:text-foreground focus-visible:ring-ring rounded-pill group/chip inline-flex h-8 max-w-full items-center gap-1.5 border px-3 text-sm transition-colors outline-none focus-visible:ring-2"
        onClick={pick}
        type="button"
      >
        <Icon
          className="text-fg-3 group-hover/chip:text-brand size-3.5 shrink-0 transition-colors"
          icon={icon}
        />
        <span className="truncate">{suggestion.title}</span>
      </button>
    </li>
  );
};

/** A few friendly starters, sitting just above the composer. */
export const SuggestionChips = ({
  className,
  onPick,
}: {
  className?: string;
  onPick: (suggestion: ChatSuggestion) => void;
}) => {
  const recap = useRecap();
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  const suggestions = useMemo(() => {
    const folders = [...(overview?.repositories ?? NO_FOLDERS)].sort(
      (a, b) => (b.pushedAt ?? b.addedAt) - (a.pushedAt ?? a.addedAt)
    );
    return homeSuggestions({
      folders: folders.map((folder) => ({
        _id: folder._id,
        name: folderName(folder),
      })),
      needsYou: recap.needsYou.length,
      running: recap.running.filter((session) => session.tone === "working")
        .length,
    });
  }, [overview, recap.needsYou.length, recap.running]);
  return (
    <ul
      aria-label="Ideas to start with"
      className={cn(
        "animate-rise-in flex flex-wrap justify-center gap-1.5 [animation-delay:80ms]",
        className
      )}
    >
      {suggestions.map((suggestion) => (
        <Chip key={suggestion.id} onPick={onPick} suggestion={suggestion} />
      ))}
    </ul>
  );
};
