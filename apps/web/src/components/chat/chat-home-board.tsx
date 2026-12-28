import type { TeamTemplateId } from "@handoff/backend/convex/teamTemplateModel";
import {
  Activity01Icon,
  ArrowRight01Icon,
  BookOpen01Icon,
  CheckmarkCircle02Icon,
  Folder01Icon,
  FolderAddIcon,
  GitCompareIcon,
  Idea01Icon,
  InboxIcon,
  MessageMultiple01Icon,
  PencilEdit02Icon,
  Search01Icon,
  SparklesIcon,
  TestTube01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AskFormDialogButton } from "#/components/ask/ask-form-dock.tsx";
import { LiveBar } from "#/components/chat/chat-tasks.tsx";
import { ApprovalAnswer, AskAnswer } from "#/components/inbox/answer-ask.tsx";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import {
  ParticipantAvatar,
  PipDot,
} from "#/components/thread/thread-parts.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { ChatSuggestion, SuggestionKind } from "#/lib/chat-home.ts";
import {
  homeSuggestions,
  recentPreview,
  shortDuration,
} from "#/lib/chat-home.ts";
import { chatLabel } from "#/lib/chats.ts";
import type { ChatSummary } from "#/lib/chats-api.ts";
import { chatListQuery } from "#/lib/chats-api.ts";
import type { LiveSession } from "#/lib/home-cards.ts";
import { useLiveSessions, useNeedsYou } from "#/lib/home-cards.ts";
import type { NeedsYouItem } from "#/lib/needs-you.ts";
import { onboardingSavedQuery } from "#/lib/onboarding.ts";
import { folderTail } from "#/lib/repo-label.ts";
import type { Repository } from "#/lib/repositories.ts";
import { formatAgo, repositoriesOverviewQuery } from "#/lib/repositories.ts";
import { openNewTeam } from "#/lib/team-create.ts";
import { TEMPLATE_ICONS } from "#/lib/team-templates.ts";

const MAX_ROWS = 4;
const SECOND_MS = 1000;
const NO_CHATS: readonly ChatSummary[] = [];
const NO_FOLDERS: readonly Repository[] = [];

const ROW =
  "hover:bg-surface-2 focus-visible:bg-surface-2 flex min-h-10 min-w-0 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left outline-none transition-colors";

/** `Date.now()` once a second, for the running clocks. */
const useSecondTick = (): number => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), SECOND_MS);
    return () => window.clearInterval(timer);
  }, []);
  return now;
};

// ---- Panel ---------------------------------------------------------------------

interface PanelProps {
  action?: ReactNode;
  children: ReactNode;
  count?: number;
  icon: AppIcon;
  /** Tints the count (something waits on the person). */
  loud?: boolean;
  title: string;
}

/** One compact card of the Home board: an eyebrow, a count, a few rows. */
const Panel = ({
  action,
  children,
  count,
  icon,
  loud = false,
  title,
}: PanelProps) => (
  <section
    aria-label={title}
    className="bg-background/70 flex min-w-0 flex-col rounded-xl border p-1.5 backdrop-blur-sm"
  >
    <header className="flex h-8 items-center gap-1.5 px-2.5">
      <Icon className="text-fg-4 size-3.5" icon={icon} />
      <h2 className="text-fg-3 text-2xs font-semibold tracking-[0.06em] uppercase">
        {title}
      </h2>
      {count === undefined || count === 0 ? null : (
        <span
          className={cn(
            "rounded-pill px-1.5 text-[11px] leading-[18px] font-semibold tabular-nums",
            loud
              ? "bg-brand-strong text-brand-foreground"
              : "bg-surface-3 text-fg-2"
          )}
        >
          {count}
        </span>
      )}
      <span className="flex-1" />
      {action}
    </header>
    <div className="flex flex-col">{children}</div>
  </section>
);

const PanelLink = ({
  children,
  to,
}: {
  children: ReactNode;
  to: "/inbox" | "/sessions" | "/repositories";
}) => (
  <Link
    className="text-fg-3 hover:text-foreground focus-visible:ring-ring rounded-sm text-xs font-medium transition-colors outline-none focus-visible:ring-2"
    to={to}
  >
    {children}
  </Link>
);

const PanelRowsSkeleton = () => (
  <div aria-busy="true" className="flex flex-col gap-1 px-2.5 py-1.5">
    <span className="sr-only">Loading</span>
    <Skeleton className="h-4 w-3/4" />
    <Skeleton className="h-4 w-1/2" />
  </div>
);

const PanelQuiet = ({ children }: { children: ReactNode }) => (
  <p className="text-fg-3 px-2.5 pt-0.5 pb-2 text-sm">{children}</p>
);

// ---- Working now ---------------------------------------------------------------

const WorkingRow = ({
  now,
  session,
}: {
  now: number;
  session: LiveSession;
}) => (
  <li>
    <Link
      className={cn(ROW, "group/row relative overflow-hidden")}
      params={{ sessionId: session.id }}
      to="/sessions/$sessionId"
    >
      <ParticipantAvatar
        participant={session.participant}
        showState
        size={20}
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-1.5 text-sm">
          <span className="truncate font-medium">{session.agent}</span>
        </span>
        <span className="text-fg-3 flex min-w-0 items-center gap-1.5 text-xs">
          <PipDot tone={session.tone} />
          <span className="truncate">{session.note ?? session.label}</span>
        </span>
      </span>
      <span className="text-fg-3 shrink-0 text-xs tabular-nums">
        {shortDuration(now - session.startedAt)}
      </span>
      <LiveBar className="absolute inset-x-2.5 bottom-0 opacity-60" />
    </Link>
  </li>
);

/**
 * Agents with a turn running right now: idle ones (done with their turn)
 * leave the list, and the header counts exactly the rows.
 */
const WorkingNow = ({
  isPending,
  sessions,
}: {
  isPending: boolean;
  sessions: readonly LiveSession[];
}) => {
  const now = useSecondTick();
  let body: ReactNode = <PanelRowsSkeleton />;
  if (!isPending) {
    body =
      sessions.length === 0 ? (
        <PanelQuiet>
          No agent is working. Ask, and Handoff starts one.
        </PanelQuiet>
      ) : (
        <ul className="flex flex-col">
          {sessions.slice(0, MAX_ROWS).map((session) => (
            <WorkingRow key={session.id} now={now} session={session} />
          ))}
        </ul>
      );
  }
  return (
    <Panel
      action={<PanelLink to="/sessions">All</PanelLink>}
      count={sessions.length}
      icon={Activity01Icon}
      title="Working now"
    >
      {body}
    </Panel>
  );
};

// ---- Needs you -----------------------------------------------------------------

/** Approve / Deny, a form's dialog, or quick replies and a reply box. */
const NeedsAnswer = ({ item }: { item: NeedsYouItem }) => {
  if (item.approvalId) {
    return (
      <ApprovalAnswer
        approvalId={item.approvalId}
        approveLabel={item.approveLabel}
        capability={item.capability}
      />
    );
  }
  if (item.questions) {
    return (
      <AskFormDialogButton
        activityId={item.activityId}
        authorName={item.fromName}
        intro={item.intro ?? item.text}
        questions={item.questions}
        threadId={item.threadDocId}
      />
    );
  }
  return (
    <AskAnswer
      choices={item.choices}
      placeholder={`Answer ${item.fromName}…`}
      threadId={item.threadDocId}
    />
  );
};

/** An ask or an approval, answered right here (components/inbox/answer-ask). */
const NeedsRow = ({ item }: { item: NeedsYouItem }) => (
  <li className="flex min-w-0 gap-2.5 rounded-lg px-2.5 py-2">
    <ParticipantAvatar participant={item.from} size={20} />
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <ThreadLink
        className="hover:text-foreground focus-visible:ring-ring flex min-w-0 flex-col rounded-sm outline-none focus-visible:ring-2"
        hash={item.link.hash}
        threadId={item.link.threadId}
      >
        <span className="line-clamp-2 text-sm leading-snug font-medium">
          {item.text}
        </span>
        <span className="text-fg-3 flex min-w-0 items-center gap-1.5 text-xs">
          <span className="text-fg-2 shrink-0">{item.fromName}</span>
          <span className="truncate">
            · {item.threadTitle} · {item.time}
          </span>
        </span>
      </ThreadLink>
      <NeedsAnswer item={item} />
    </div>
  </li>
);

const NeedsYou = ({
  isPending,
  items,
}: {
  isPending: boolean;
  items: readonly NeedsYouItem[];
}) => {
  let body: ReactNode = <PanelRowsSkeleton />;
  if (!isPending) {
    body =
      items.length === 0 ? (
        <p className="text-fg-3 flex items-center gap-1.5 px-2.5 pt-0.5 pb-2 text-sm">
          <Icon className="text-green size-4" icon={CheckmarkCircle02Icon} />
          Nothing waits on you.
        </p>
      ) : (
        <ul className="divide-divider flex flex-col divide-y">
          {items.slice(0, MAX_ROWS).map((item) => (
            <NeedsRow item={item} key={item.id} />
          ))}
        </ul>
      );
  }
  const more = items.length - MAX_ROWS;
  return (
    <Panel
      action={
        <PanelLink to="/inbox">
          {more > 0 ? `${more} more in Inbox` : "Inbox"}
        </PanelLink>
      }
      count={items.length}
      icon={InboxIcon}
      loud
      title="Needs you"
    >
      {body}
    </Panel>
  );
};

// ---- Recent chats ----------------------------------------------------------------

const RecentChats = ({
  chats,
  now,
}: {
  chats: readonly ChatSummary[];
  now: number;
}) => (
  <Panel icon={MessageMultiple01Icon} title="Pick up where you left off">
    <ul className="flex flex-col">
      {chats.slice(0, MAX_ROWS).map((chat) => (
        <li key={chat._id}>
          <Link
            className={cn(ROW, "group/row")}
            params={{ chatId: chat._id }}
            to="/chat/$chatId"
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium">
                {chatLabel(chat.title)}
              </span>
              <span className="text-fg-3 truncate text-xs">
                {recentPreview(chat.preview) || "No reply yet"}
              </span>
            </span>
            <span className="text-fg-4 shrink-0 text-xs tabular-nums group-hover/row:hidden">
              {formatAgo(chat.updatedAt, now)}
            </span>
            <Icon
              className="text-fg-3 hidden size-4 shrink-0 group-hover/row:block"
              icon={ArrowRight01Icon}
            />
          </Link>
        </li>
      ))}
    </ul>
  </Panel>
);

// ---- Folders ---------------------------------------------------------------------

const folderName = (folder: Repository): string =>
  folder.localPath ? folderTail(folder.localPath) : folder.name;

const FolderRow = ({
  folder,
  onAsk,
}: {
  folder: Repository;
  onAsk: (id: string) => void;
}) => {
  const ask = useCallback(() => onAsk(folder._id), [folder._id, onAsk]);
  const name = folderName(folder);
  return (
    <li>
      <button
        aria-label={`Ask about ${name}`}
        className={cn(ROW, "group/row w-full")}
        onClick={ask}
        type="button"
      >
        <span className="bg-surface-2 text-fg-2 grid size-6 shrink-0 place-items-center rounded-md">
          <Icon className="size-3.5" icon={Folder01Icon} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">{name}</span>
          <span className="text-fg-3 truncate text-xs">
            {folder.localPath ?? folder.fullName}
          </span>
        </span>
        <span className="text-fg-3 group-hover/row:text-foreground shrink-0 text-xs font-medium opacity-0 transition-opacity duration-140 group-hover/row:opacity-100 group-focus-visible/row:opacity-100">
          Ask about it
        </span>
      </button>
    </li>
  );
};

const Folders = ({
  folders,
  onAsk,
}: {
  folders: readonly Repository[];
  onAsk: (id: string) => void;
}) => (
  <Panel
    action={<PanelLink to="/repositories">Manage</PanelLink>}
    icon={Folder01Icon}
    title="Your folders"
  >
    <ul className="flex flex-col">
      {folders.slice(0, MAX_ROWS).map((folder) => (
        <FolderRow folder={folder} key={folder._id} onAsk={onAsk} />
      ))}
    </ul>
  </Panel>
);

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
  "Research a topic": Search01Icon,
  "Draft something": PencilEdit02Icon,
  "Plan a project": SparklesIcon,
  "What's running?": Activity01Icon,
};

/** The kinds of work onboarding saved, first pick first. */
const savedWorks = (
  saved:
    | { moreWork?: TeamTemplateId[]; work?: TeamTemplateId }
    | null
    | undefined
): TeamTemplateId[] =>
  saved?.work ? [saved.work, ...(saved.moreWork ?? [])] : [];

const suggestionIconOf = (suggestion: ChatSuggestion): AppIcon => {
  if (suggestion.action === "new-team") {
    return UserGroupIcon;
  }
  if (suggestion.template) {
    return TEMPLATE_ICONS[suggestion.template];
  }
  if (suggestion.kind === "idea") {
    return ideaIcon[suggestion.title] ?? Idea01Icon;
  }
  return suggestionIcon[suggestion.kind];
};

const SuggestionCard = ({
  onPick,
  suggestion,
}: {
  onPick: (suggestion: ChatSuggestion) => void;
  suggestion: ChatSuggestion;
}) => {
  const pick = useCallback(() => {
    if (suggestion.action === "new-team") {
      openNewTeam(
        suggestion.text ? { description: suggestion.text } : { tab: "gallery" }
      );
      return;
    }
    onPick(suggestion);
  }, [onPick, suggestion]);
  const icon = suggestionIconOf(suggestion);
  return (
    <li className="min-w-0">
      <button
        className="bg-background/70 hover:border-border-strong hover:bg-surface-2 focus-visible:ring-ring group/idea flex h-full w-full min-w-0 flex-col gap-2 rounded-xl border p-3 text-left backdrop-blur-sm transition-[background-color,border-color,transform] duration-140 outline-none hover:-translate-y-px focus-visible:ring-2"
        onClick={pick}
        type="button"
      >
        <Icon
          className="text-fg-3 group-hover/idea:text-brand size-4 transition-colors"
          icon={icon}
        />
        <span className="line-clamp-2 text-sm leading-snug font-medium">
          {suggestion.title}
        </span>
        <span className="text-fg-3 mt-auto truncate text-xs">
          {suggestion.detail}
        </span>
      </button>
    </li>
  );
};

// ---- How it works (a new workspace) ----------------------------------------------

const STEPS = [
  {
    title: "Ask in plain words",
    text: "A question, a report, a fix. No setup, no forms.",
  },
  {
    title: "Handoff plans it",
    text: "It finds the folder and starts tasks for your agents.",
  },
  {
    title: "Agents do the work",
    text: "They run on your computer. You review what they made.",
  },
] as const;

const HowItWorks = () => (
  <section
    aria-label="How Handoff works"
    className="bg-background/70 rounded-xl border p-4 backdrop-blur-sm"
  >
    <ol className="grid grid-cols-3 gap-4 max-[720px]:grid-cols-1">
      {STEPS.map((step, index) => (
        <li className="flex min-w-0 gap-2.5" key={step.title}>
          <span className="bg-brand-soft text-brand grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums">
            {index + 1}
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-sm font-medium">{step.title}</span>
            <span className="text-fg-3 text-xs leading-snug">{step.text}</span>
          </span>
        </li>
      ))}
    </ol>
    <div className="border-divider mt-3.5 flex items-center gap-2 border-t pt-3">
      <Icon className="text-fg-3 size-4" icon={FolderAddIcon} />
      <span className="text-fg-2 flex-1 text-sm">
        Add a folder so Handoff knows where your work lives.
      </span>
      <Link
        className="text-brand hover:text-brand-strong focus-visible:ring-ring rounded-sm text-sm font-medium outline-none focus-visible:ring-2"
        to="/repositories"
      >
        Add a folder
      </Link>
    </div>
  </section>
);

// ---- The board ---------------------------------------------------------------------

interface ChatHomeBoardProps {
  className?: string;
  /** Points the new chat at a folder and focuses the composer. */
  onAskFolder: (repositoryId: string) => void;
  /** Fills the composer (and the folder, when the idea is about one). */
  onPick: (suggestion: ChatSuggestion) => void;
}

/**
 * Under the empty composer: ideas tied to the person's folders and work,
 * what runs, what waits on them, recent chats and folders. A new workspace
 * sees three steps instead.
 */
export const ChatHomeBoard = ({
  className,
  onAskFolder,
  onPick,
}: ChatHomeBoardProps) => {
  const sessions = useLiveSessions();
  const needsYou = useNeedsYou();
  const { data: chatsData } = useQuery(chatListQuery);
  const { data: saved } = useQuery(onboardingSavedQuery);
  const { data: overview, isPending: foldersPending } = useQuery(
    repositoriesOverviewQuery
  );
  const [now] = useState(() => Date.now());
  const chats = chatsData ?? NO_CHATS;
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
          code: !folder.plainFolder,
          name: folderName(folder),
        })),
        needsYou: needsYou.items.length,
        running: sessions.running,
        works: savedWorks(saved),
        ...(saved?.otherWork ? { otherWork: saved.otherWork } : {}),
      }),
    [folders, needsYou.items.length, saved, sessions.running]
  );
  const loading =
    chatsData === undefined ||
    foldersPending ||
    sessions.isPending ||
    needsYou.isPending;
  const brandNew =
    !loading &&
    chats.length === 0 &&
    folders.length === 0 &&
    sessions.items.length === 0 &&
    needsYou.items.length === 0;
  const hasWork = sessions.working.length > 0 || needsYou.items.length > 0;
  const panels: ReactNode[] = [];
  if (!(brandNew || loading)) {
    if (hasWork) {
      panels.push(
        <NeedsYou
          isPending={needsYou.isPending}
          items={needsYou.items}
          key="needs"
        />,
        <WorkingNow
          isPending={sessions.isPending}
          key="working"
          sessions={sessions.working}
        />
      );
    }
    if (chats.length > 0) {
      panels.push(<RecentChats chats={chats} key="chats" now={now} />);
    }
    if (folders.length > 0) {
      panels.push(
        <Folders folders={folders} key="folders" onAsk={onAskFolder} />
      );
    }
  }

  return (
    <div className={cn("flex flex-col gap-3 pt-5 pb-8", className)}>
      <ul
        aria-label="Ideas to start with"
        className="animate-rise-in grid grid-cols-4 gap-2 [animation-delay:60ms] max-[860px]:grid-cols-2"
      >
        {suggestions.map((suggestion) => (
          <SuggestionCard
            key={suggestion.id}
            onPick={onPick}
            suggestion={suggestion}
          />
        ))}
      </ul>
      {brandNew ? (
        <div className="animate-rise-in [animation-delay:120ms]">
          <HowItWorks />
        </div>
      ) : null}
      {panels.length > 0 ? (
        <div
          className={cn(
            "animate-rise-in grid gap-3 [animation-delay:120ms]",
            panels.length > 1 && "grid-cols-2 max-[760px]:grid-cols-1"
          )}
        >
          {panels}
        </div>
      ) : null}
    </div>
  );
};
