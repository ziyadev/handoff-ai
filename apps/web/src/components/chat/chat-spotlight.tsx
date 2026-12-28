import {
  Activity01Icon,
  ArrowRight01Icon,
  SparklesIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { RefObject } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { HeroMark, useHomeGreeting } from "#/components/chat/chat-hero.tsx";
import { ActivityBoard } from "#/components/chat/chat-home-board.tsx";
import type { Talkable } from "#/components/chat/composer/talk-to.ts";
import { TalkableAvatar } from "#/components/chat/composer/talk-to-switcher.tsx";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import { ParticipantAvatar } from "#/components/thread/thread-parts.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "#/components/ui/sheet.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type { ChatSuggestion } from "#/lib/chat-home.ts";
import { homeSuggestions } from "#/lib/chat-home.ts";
import type { LiveSession, NeedsYouItem } from "#/lib/home-cards.ts";
import { useLiveSessions, useNeedsYou } from "#/lib/home-cards.ts";
import { prefersReducedMotion } from "#/lib/reduced-motion.ts";
import { folderTail } from "#/lib/repo-label.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";

const IDEA_MS = 4200;
const MAX_TEAM = 7;
const MARK_PX = 52;
/** "HND-3 " before an inbox line: the task key, not for people. */
const TASK_KEY_PREFIX = /^[A-Z]+-\d+\s+/u;
const plainText = (text: string): string => text.replace(TASK_KEY_PREFIX, "");

// ---- Above the composer --------------------------------------------------------

/** One slim line, only while something waits on the person. */
const NeedsYouPill = ({ items }: { items: readonly NeedsYouItem[] }) => {
  const [first] = items;
  if (!first) {
    return null;
  }
  const more = items.length - 1;
  return (
    <div className="animate-rise-in flex max-w-full items-center gap-1.5">
      <ThreadLink
        className="group/pill border-brand/25 bg-brand-soft hover:border-brand/45 focus-visible:ring-ring rounded-pill flex h-8 min-w-0 items-center gap-2 border py-1 pr-2.5 pl-1.5 text-sm transition-colors outline-none focus-visible:ring-2"
        hash={first.link.hash}
        threadId={first.link.threadId}
      >
        <span className="bg-brand relative grid size-2 shrink-0 place-items-center rounded-full">
          <span className="bg-brand absolute inset-0 animate-ping rounded-full opacity-50 motion-reduce:hidden" />
        </span>
        <ParticipantAvatar participant={first.from} size={18} />
        <span className="text-foreground shrink-0 font-medium">
          {first.fromName} needs you
        </span>
        <span className="text-fg-2 max-w-[340px] truncate">
          {plainText(first.text)}
        </span>
        <Icon
          className="text-brand size-3.5 shrink-0 transition-transform group-hover/pill:translate-x-0.5"
          icon={ArrowRight01Icon}
        />
      </ThreadLink>
      {more > 0 ? (
        <Link
          className="text-fg-3 hover:text-foreground focus-visible:ring-ring rounded-pill shrink-0 px-2 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2"
          to="/inbox"
        >
          +{more} more
        </Link>
      ) : null}
    </div>
  );
};

interface SpotlightTopProps {
  className?: string;
  greetingRef: RefObject<HTMLDivElement | null>;
  markRef: RefObject<HTMLSpanElement | null>;
  typing: boolean;
}

/** The mark, a short hello, and (only when needed) what waits on you. */
export const SpotlightTop = ({
  className,
  greetingRef,
  markRef,
  typing,
}: SpotlightTopProps) => {
  const greeting = useHomeGreeting();
  const needsYou = useNeedsYou();
  return (
    <div
      className={cn(
        "animate-rise-in flex flex-col items-center pb-6 text-center",
        className
      )}
    >
      <HeroMark
        className="mb-4"
        markRef={markRef}
        size={MARK_PX}
        typing={typing}
      />
      <div ref={greetingRef}>
        <h1 className="text-fg-2 h-7 text-xl font-medium tracking-[-0.015em]">
          {greeting}
        </h1>
      </div>
      <div className="mt-4 flex min-h-8 justify-center">
        <NeedsYouPill items={needsYou.items} />
      </div>
    </div>
  );
};

// ---- Rotating ideas ------------------------------------------------------------

/** One example at a time, a new one every few seconds; a click fills the box. */
const RotatingIdeas = ({
  onPick,
  paused,
}: {
  onPick: (suggestion: ChatSuggestion) => void;
  paused: boolean;
}) => {
  const sessions = useLiveSessions();
  const needsYou = useNeedsYou();
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  const ideas = useMemo(
    () =>
      homeSuggestions({
        folders: (overview?.repositories ?? []).map((folder) => ({
          _id: folder._id,
          name: folder.localPath ? folderTail(folder.localPath) : folder.name,
        })),
        needsYou: needsYou.items.length,
        running: sessions.running,
      }),
    [overview, needsYou.items.length, sessions.running]
  );
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (paused || prefersReducedMotion()) {
      return;
    }
    const timer = window.setInterval(
      () => setIndex((current) => current + 1),
      IDEA_MS
    );
    return () => window.clearInterval(timer);
  }, [paused]);
  const idea = ideas.length > 0 ? ideas[index % ideas.length] : undefined;
  const pick = useCallback(() => {
    if (idea) {
      onPick(idea);
    }
  }, [idea, onPick]);
  if (!idea) {
    return <div className="h-8" />;
  }
  return (
    <div className="flex h-8 items-center justify-center gap-2 text-sm">
      <span className="text-fg-4 flex shrink-0 items-center gap-1">
        <Icon className="size-3.5" icon={SparklesIcon} />
        Try
      </span>
      <button
        className="text-fg-2 hover:text-foreground hover:bg-surface-2 focus-visible:ring-ring animate-in fade-in-0 slide-in-from-bottom-1 rounded-pill max-w-[520px] truncate px-2.5 py-1 duration-500 outline-none focus-visible:ring-2"
        key={idea.id}
        onClick={pick}
        type="button"
      >
        “{idea.text}”
      </button>
      <span aria-hidden="true" className="flex shrink-0 gap-1">
        {ideas.map((item) => (
          <span
            className={cn(
              "size-1 rounded-full transition-colors duration-300",
              item.id === idea.id ? "bg-fg-3" : "bg-border-strong"
            )}
            key={item.id}
          />
        ))}
      </span>
    </div>
  );
};

// ---- Your team -----------------------------------------------------------------

type TeamState = "working" | "needs" | "idle";

interface TeamMember {
  item: Talkable;
  line: string;
  state: TeamState;
}

const nameMatches = (agent: string, name: string): boolean =>
  agent === name || agent.startsWith(`${name} `);

const memberOf = (
  item: Talkable,
  sessions: readonly LiveSession[],
  needs: readonly NeedsYouItem[]
): TeamMember => {
  const waiting = needs.find((need) => nameMatches(need.fromName, item.name));
  if (waiting) {
    return {
      item,
      state: "needs",
      line: `${item.name} needs you: ${plainText(waiting.text)}`,
    };
  }
  const session = sessions.find(
    (entry) => entry.roleId === item.id || nameMatches(entry.agent, item.name)
  );
  if (session?.tone === "working") {
    return {
      item,
      state: "working",
      line: `${item.name} is working on “${session.threadTitle}”`,
    };
  }
  return {
    item,
    state: "idle",
    line: `${item.name} is free. Click to ask them something.`,
  };
};

const ringClass: Record<TeamState, string> = {
  working: "ring-st-progress/70",
  needs: "ring-brand",
  idle: "ring-border",
};

const dotClass: Record<TeamState, string> = {
  working: "bg-st-progress motion-safe:animate-pulse",
  needs: "bg-brand",
  idle: "bg-fg-4/60",
};

const TeamAvatar = ({
  member,
  onTalkTo,
}: {
  member: TeamMember;
  onTalkTo: (item: Talkable) => void;
}) => {
  const talk = useCallback(
    () => onTalkTo(member.item),
    [member.item, onTalkTo]
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={member.line}
          className="focus-visible:ring-ring group/member relative grid place-items-center rounded-full outline-none focus-visible:ring-2"
          onClick={talk}
          type="button"
        >
          <span
            className={cn(
              "bg-surface-2 grid size-11 place-items-center rounded-full ring-2 transition-transform duration-200 group-hover/member:-translate-y-0.5",
              ringClass[member.state]
            )}
          >
            <TalkableAvatar item={member.item} size={26} />
          </span>
          <span
            aria-hidden="true"
            className={cn(
              "absolute right-0 bottom-0 size-2.5 rounded-full shadow-[0_0_0_2px_var(--background)]",
              dotClass[member.state]
            )}
          />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[280px] px-2.5 py-1.5 leading-snug">
        {member.line}
      </TooltipContent>
    </Tooltip>
  );
};

const teamSummary = (members: readonly TeamMember[]): string => {
  const working = members.filter((member) => member.state === "working");
  const needs = members.filter((member) => member.state === "needs");
  const parts: string[] = [];
  if (working.length > 0) {
    parts.push(`${working.length} working`);
  }
  if (needs.length > 0) {
    parts.push(`${needs.length} waiting on you`);
  }
  return parts.length > 0 ? parts.join(" · ") : "Everyone's free";
};

const Team = ({
  onTalkTo,
  talkables,
}: {
  onTalkTo: (item: Talkable) => void;
  talkables: readonly Talkable[];
}) => {
  const sessions = useLiveSessions();
  const needsYou = useNeedsYou();
  const members = useMemo(
    () =>
      talkables
        .filter((item) => !item.isLead)
        .map((item) => memberOf(item, sessions.items, needsYou.items)),
    [talkables, sessions.items, needsYou.items]
  );
  if (members.length === 0) {
    return null;
  }
  const shown = members.slice(0, MAX_TEAM);
  const more = members.length - shown.length;
  return (
    <section
      aria-label="Your team"
      className="flex flex-col items-center gap-2.5"
    >
      <div className="flex items-center gap-3">
        {shown.map((member) => (
          <TeamAvatar
            key={member.item.id}
            member={member}
            onTalkTo={onTalkTo}
          />
        ))}
        {more > 0 ? (
          <Link
            className="bg-surface-2 text-fg-2 hover:text-foreground focus-visible:ring-ring grid size-9 place-items-center rounded-full text-xs font-medium outline-none focus-visible:ring-2"
            to="/agents"
          >
            +{more}
          </Link>
        ) : null}
      </div>
      <p className="text-fg-3 text-xs">Your team · {teamSummary(members)}</p>
    </section>
  );
};

// ---- Activity --------------------------------------------------------------------

const ActivityButton = ({
  onAskFolder,
}: {
  onAskFolder: (repositoryId: string) => void;
}) => {
  const [open, setOpen] = useState(false);
  const ask = useCallback(
    (id: string) => {
      setOpen(false);
      onAskFolder(id);
    },
    [onAskFolder]
  );
  return (
    <Sheet onOpenChange={setOpen} open={open}>
      <SheetTrigger asChild>
        <button
          className="text-fg-3 hover:text-foreground hover:bg-surface-2 focus-visible:ring-ring rounded-pill flex h-7 items-center gap-1.5 px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-2"
          type="button"
        >
          <Icon className="size-3.5" icon={Activity01Icon} />
          Activity
        </button>
      </SheetTrigger>
      <SheetContent className="w-[440px] overflow-y-auto sm:max-w-[440px]">
        <SheetHeader>
          <SheetTitle>Activity</SheetTitle>
          <SheetDescription>
            What your team is doing, and what's waiting on you.
          </SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6">
          <ActivityBoard onAskFolder={ask} />
        </div>
      </SheetContent>
    </Sheet>
  );
};

// ---- Below the composer ----------------------------------------------------------

interface SpotlightBelowProps {
  className?: string;
  onAskFolder: (repositoryId: string) => void;
  onPick: (suggestion: ChatSuggestion) => void;
  onTalkTo: (item: Talkable) => void;
  talkables: readonly Talkable[];
  typing: boolean;
}

/** Under the launcher: one idea at a time, the team, and Activity. */
export const SpotlightBelow = ({
  className,
  onAskFolder,
  onPick,
  onTalkTo,
  talkables,
  typing,
}: SpotlightBelowProps) => (
  <div className={cn("flex flex-col items-center gap-9 pt-4 pb-8", className)}>
    <div className="animate-rise-in w-full [animation-delay:60ms]">
      <RotatingIdeas onPick={onPick} paused={typing} />
    </div>
    <div className="animate-rise-in flex flex-col items-center gap-5 [animation-delay:120ms]">
      <Team onTalkTo={onTalkTo} talkables={talkables} />
      <ActivityButton onAskFolder={onAskFolder} />
    </div>
  </div>
);
