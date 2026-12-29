import {
  AlertCircleIcon,
  ComputerTerminal01Icon,
  ComputerVideoIcon,
  DollarCircleIcon,
  HandIcon,
  HourglassIcon,
} from "@hugeicons/core-free-icons";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useCallback, useMemo } from "react";
import { ActivityTimeline } from "#/components/activity/activity-timeline.tsx";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import {
  isLive,
  toSessionSheetData,
} from "#/components/sessions/session-parts.tsx";
import {
  SESSION_COLUMNS,
  SessionRow,
} from "#/components/sessions/session-row.tsx";
import { SessionSheet } from "#/components/sessions/session-sheet.tsx";
import type { Stat } from "#/components/signals/stat-strip.tsx";
import { StatStrip } from "#/components/signals/stat-strip.tsx";
import { formatUsd } from "#/components/thread/thread-parts.tsx";
import { useSessionTranscript } from "#/components/thread/use-thread-state.ts";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import { CHECK_CONNECTION_AND_RELOAD, IS_DESKTOP } from "#/lib/desktop.ts";
import { prefetchOnClient } from "#/lib/route-data.ts";
import { choiceParam, searchParams, textParam } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";
import type { SessionState, SessionSummary } from "#/lib/sessions.ts";
import {
  isAwaitingPerson,
  isIdle,
  useSessionActions,
  useSessionAuthors,
  useWorkspaceSessions,
} from "#/lib/sessions.ts";
import { useNow } from "#/lib/signals.ts";
import { participantIdMapper, workspaceSessionsQuery } from "#/lib/threads.ts";
import { membersQuery } from "#/lib/workspace.ts";

export const Route = createFileRoute("/_app/sessions/")({
  // `?session=<id>` opens the transcript sheet, so it deep-links and Back closes it.
  // `?tab=changes` opens what agents changed (the timeline, with Undo).
  validateSearch: searchParams({
    session: textParam,
    tab: choiceParam(["working", "history", "changes"] as const),
  }),
  loader: ({ context }) =>
    prefetchOnClient(context.queryClient, workspaceSessionsQuery, membersQuery),
  head: () => ({ meta: seo({ title: "Activity" }) }),
  component: SessionsPage,
});

type SessionTab = "working" | "history";
type Tab = SessionTab | "changes";

/**
 * Working now: a turn is running or starting, or a person is driving it.
 * Everything else (idle between turns, paused, finished) is history: an
 * idle agent still takes a follow-up from its task.
 */
const isWorkingNow = (session: SessionSummary) =>
  session.state === "running" ||
  session.state === "starting" ||
  isAwaitingPerson(session);

const TABS: {
  label: string;
  matches: (session: SessionSummary) => boolean;
  value: SessionTab;
}[] = [
  { value: "working", label: "Working now", matches: isWorkingNow },
  {
    value: "history",
    label: "History",
    matches: (session) => !isWorkingNow(session),
  },
];

const emptyCopy: Record<SessionTab, { description: string; title: string }> = {
  working: {
    title: "No agent is working right now",
    description:
      "When an agent picks up work in a task, it shows here with what it's doing.",
  },
  history: {
    title: "Nothing here yet",
    description: "Work agents finished, paused or stopped shows up here.",
  },
};

const CHANGES_TAB = "changes";

const isTab = (value: string): value is Tab =>
  value === CHANGES_TAB || TABS.some((tab) => tab.value === value);

const buildStats = (sessions: SessionSummary[]): Stat[] => {
  const inState = (state: SessionState) =>
    sessions.filter((session) => session.state === state).length;
  const idle = sessions.filter(isIdle).length;
  const waiting = sessions.filter(isAwaitingPerson).length;
  const live = sessions.filter((session) => isLive(session.state)).length;
  const spend = sessions.reduce((sum, session) => sum + session.cost, 0);
  return [
    {
      icon: ComputerVideoIcon,
      label: "Live sessions",
      value: live,
      hint: `${inState("running")} running · ${inState("paused")} paused`,
    },
    {
      icon: HourglassIcon,
      label: "Idle or waiting",
      value: idle + waiting,
      hint: `${idle} idle · ${waiting} waiting on a person`,
    },
    {
      icon: HandIcon,
      label: "Driven by a person",
      value: sessions.filter((session) => session.driver.kind === "human")
        .length,
      hint: "Continued in Claude Code",
    },
    {
      icon: DollarCircleIcon,
      label: "Spend",
      value: formatUsd(spend),
      hint: `across ${sessions.length} sessions`,
    },
  ];
};

const ROW_SKELETONS = ["a", "b", "c", "d"] as const;

const SessionListSkeleton = () => (
  <div aria-busy="true" className="overflow-hidden rounded-xl border">
    <span className="sr-only">Loading sessions</span>
    {ROW_SKELETONS.map((item) => (
      <div
        className="border-divider flex items-center gap-3 border-b px-3.5 py-3 last:border-b-0"
        key={item}
      >
        <Skeleton className="size-[28px] rounded-md" />
        <div className="flex flex-1 flex-col gap-1.5">
          <Skeleton className="rounded-pill h-3.5 w-48" />
          <Skeleton className="rounded-pill h-3 w-72 max-w-full" />
        </div>
        <Skeleton className="rounded-pill h-3.5 w-12" />
      </div>
    ))}
  </div>
);

/** The sheet's live transcript for the selected session. */
const useSelectedSheet = (selected: SessionSummary | undefined) => {
  const mapId = useMemo(() => participantIdMapper(undefined), []);
  const { items } = useSessionTranscript(selected?.id, mapId);
  const authors = useSessionAuthors(selected);
  return useMemo(
    () => (selected ? toSessionSheetData(selected, items, authors) : undefined),
    [authors, items, selected]
  );
};

function SessionsPage() {
  const { session: selectedId, tab: tabParam } = Route.useSearch();
  const now = useNow();
  const navigate = useNavigate({ from: Route.fullPath });
  const { sessions, isPending, isError } = useWorkspaceSessions();
  const nameOf = useCallback(
    (id: string) => sessions.find((session) => session.id === id)?.agent,
    [sessions]
  );
  const actions = useSessionActions(nameOf);
  const tab: Tab = tabParam ?? "working";

  const onTab = useCallback(
    (value: string) => {
      if (isTab(value)) {
        navigate({
          search: (prev) => ({ ...prev, tab: value }),
          resetScroll: false,
        });
      }
    },
    [navigate]
  );
  const openSession = useCallback(
    (id: string) =>
      navigate({
        search: (prev) => ({ ...prev, session: id }),
        resetScroll: false,
      }),
    [navigate]
  );
  const closeSheet = useCallback(
    () =>
      navigate({
        search: (prev) => ({ ...prev, session: undefined }),
        resetScroll: false,
      }),
    [navigate]
  );

  const active = TABS.find((item) => item.value === tab) ?? TABS[0];
  const visible = sessions.filter((session) => active.matches(session));
  const stats = useMemo(() => buildStats(sessions), [sessions]);
  const selected = sessions.find((session) => session.id === selectedId);
  const sheetData = useSelectedSheet(selected);

  let list: ReactNode;
  if (isPending) {
    list = <SessionListSkeleton />;
  } else if (isError) {
    list = (
      <EmptyState
        description={CHECK_CONNECTION_AND_RELOAD}
        icon={AlertCircleIcon}
        title="Couldn't load activity"
        tone="error"
      />
    );
  } else if (visible.length === 0) {
    list = (
      <EmptyState
        description={emptyCopy[active.value].description}
        icon={ComputerTerminal01Icon}
        title={emptyCopy[active.value].title}
      />
    );
  } else {
    list = (
      <div className="@container overflow-hidden rounded-xl border">
        <div
          aria-hidden="true"
          className={`text-fg-3 grid min-h-8 items-center border-b px-3.5 text-xs font-medium @max-3xl:hidden ${SESSION_COLUMNS}`}
        >
          <span className="col-start-2">Agent · task</span>
          <span>State</span>
          <span className="text-right">Cost</span>
        </div>
        <ul aria-label={active.label}>
          {visible.map((session) => (
            <SessionRow
              key={session.id}
              onOpen={openSession}
              selected={session.id === selectedId}
              session={session}
            />
          ))}
        </ul>
      </div>
    );
  }

  const content = tab === CHANGES_TAB ? <ActivityTimeline now={now} /> : list;

  return (
    <AppPage
      subtitle="What each agent is doing, what it did, and what it changed for you."
      title="Activity"
    >
      {/* The desktop app's tabs carry the counts; no summary cards. */}
      {IS_DESKTOP ? null : <StatStrip label="Activity summary" stats={stats} />}

      <ToggleGroup
        aria-label="Show"
        className="mb-3"
        onValueChange={onTab}
        type="single"
        value={tab}
      >
        {TABS.map((item) => (
          <ToggleGroupItem key={item.value} value={item.value}>
            {item.label}{" "}
            <span className="text-fg-3 tabular-nums">
              {sessions.filter((session) => item.matches(session)).length}
            </span>
          </ToggleGroupItem>
        ))}
        <ToggleGroupItem value={CHANGES_TAB}>Changes</ToggleGroupItem>
      </ToggleGroup>

      {content}

      <SessionSheet
        onClose={closeSheet}
        onHandBack={actions.handBack}
        onResume={actions.resume}
        onStop={actions.stop}
        onSuspend={actions.suspend}
        session={sheetData}
      />
    </AppPage>
  );
}
