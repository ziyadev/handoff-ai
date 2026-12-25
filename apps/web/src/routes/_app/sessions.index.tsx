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
import { useCallback, useMemo, useState } from "react";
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
import { searchParams, textParam } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";
import type { SessionState, SessionSummary } from "#/lib/sessions.ts";
import {
  isAwaitingPerson,
  isEnded,
  isIdle,
  useSessionActions,
  useSessionAuthors,
  useWorkspaceSessions,
} from "#/lib/sessions.ts";
import { participantIdMapper, workspaceSessionsQuery } from "#/lib/threads.ts";
import { membersQuery } from "#/lib/workspace.ts";

export const Route = createFileRoute("/_app/sessions/")({
  // `?session=<id>` opens the transcript sheet, so it deep-links and Back closes it.
  validateSearch: searchParams({ session: textParam }),
  loader: ({ context }) =>
    prefetchOnClient(context.queryClient, workspaceSessionsQuery, membersQuery),
  head: () => ({ meta: seo({ title: "Sessions" }) }),
  component: SessionsPage,
});

type Tab = "live" | "waiting" | "idle" | "paused" | "finished";

// Tabs follow the displayed state. "Live" is every session whose worker is
// still up (so Idle is a subset of it, like Waiting and Paused); Idle gets its
// own tab rather than joining Finished because an idle session isn't over: it
// can still take a follow-up.
const TABS: {
  label: string;
  matches: (session: SessionSummary) => boolean;
  value: Tab;
}[] = [
  { value: "live", label: "Live", matches: (session) => isLive(session.state) },
  { value: "waiting", label: "Waiting", matches: isAwaitingPerson },
  { value: "idle", label: "Idle", matches: isIdle },
  {
    value: "paused",
    label: "Paused",
    matches: (session) => session.state === "paused",
  },
  {
    value: "finished",
    label: "Finished",
    matches: (session) => isEnded(session.state),
  },
];

const emptyCopy: Record<Tab, string> = {
  live: "No worker is running right now. Sessions start when the orchestrator delegates work in a task.",
  waiting:
    "No session is waiting on a person. A session waits here while a person drives it between turns.",
  idle: "No session is idle. A worker goes idle after it finishes a turn, and can take a follow-up.",
  paused: "No session is paused. A session pauses while a person drives it.",
  finished: "Finished, stopped and failed sessions show up here.",
};

const isTab = (value: string): value is Tab =>
  TABS.some((tab) => tab.value === value);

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
      hint: "Take over from any session",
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
  const { session: selectedId } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { sessions, isPending, isError } = useWorkspaceSessions();
  const nameOf = useCallback(
    (id: string) => sessions.find((session) => session.id === id)?.agent,
    [sessions]
  );
  const actions = useSessionActions(nameOf);
  const [tab, setTab] = useState<Tab>("live");

  const onTab = useCallback((value: string) => {
    if (isTab(value)) {
      setTab(value);
    }
  }, []);
  const openSession = useCallback(
    (id: string) => navigate({ search: { session: id }, resetScroll: false }),
    [navigate]
  );
  const closeSheet = useCallback(
    () => navigate({ search: {}, resetScroll: false }),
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
        title="Couldn't load sessions"
        tone="error"
      />
    );
  } else if (visible.length === 0) {
    list = (
      <EmptyState
        description={emptyCopy[tab]}
        icon={ComputerTerminal01Icon}
        title={`No ${active.label.toLowerCase()} sessions`}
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
          <span>Agent · branch</span>
          <span className="text-right">Cost</span>
        </div>
        <ul aria-label={`${active.label} sessions`}>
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

  return (
    <AppPage
      subtitle={
        IS_DESKTOP
          ? "Every coding agent run on this computer, across tasks."
          : "Every worker agent session across tasks, each in its own sandbox."
      }
      title="Sessions"
    >
      {/* The desktop app's tabs carry the counts; no summary cards. */}
      {IS_DESKTOP ? null : <StatStrip label="Sessions summary" stats={stats} />}

      <ToggleGroup
        aria-label="Session state"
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
      </ToggleGroup>

      {list}

      <SessionSheet
        onClose={closeSheet}
        onHandBack={actions.handBack}
        onResume={actions.resume}
        onSend={actions.send}
        onStop={actions.stop}
        onSuspend={actions.suspend}
        onTakeOver={actions.takeOver}
        session={sheetData}
      />
    </AppPage>
  );
}
