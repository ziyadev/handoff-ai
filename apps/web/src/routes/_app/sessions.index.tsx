import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  CircleDollarSignIcon,
  HourglassIcon,
  MonitorPlayIcon,
  MoonIcon,
  SquareTerminalIcon,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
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
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import type { MockSession, SessionState } from "#/lib/mock-sessions.ts";
import { sessionById } from "#/lib/mock-sessions.ts";
import { seo } from "#/lib/seo.ts";
import {
  handBack,
  sendToSession,
  stopSession,
  takeOver,
  useLiveSessions,
} from "#/lib/session-store.ts";
import { useViewer } from "#/lib/viewer.ts";

export const Route = createFileRoute("/_app/sessions/")({
  // `?session=<id>` opens the transcript sheet, so it deep-links and Back closes it.
  validateSearch: z.object({ session: z.string().optional() }),
  head: () => ({ meta: seo({ title: "Sessions" }) }),
  component: SessionsPage,
});

type Tab = "live" | "waiting" | "sleeping" | "finished";

const TABS: {
  label: string;
  matches: (state: SessionState) => boolean;
  value: Tab;
}[] = [
  { value: "live", label: "Live", matches: isLive },
  {
    value: "waiting",
    label: "Waiting",
    matches: (state) => state === "waiting",
  },
  {
    value: "sleeping",
    label: "Sleeping",
    matches: (state) => state === "sleeping",
  },
  {
    value: "finished",
    label: "Finished",
    matches: (state) => state === "finished" || state === "failed",
  },
];

const emptyCopy: Record<Tab, string> = {
  live: "No worker is running right now. Sessions start when the orchestrator delegates work in a thread.",
  waiting:
    "No session is waiting on a human. Questions show up here and in your inbox.",
  sleeping:
    "No session is parked. Sleeping sessions wake on a webhook or a schedule.",
  finished: "Finished and failed sessions from the last 7 days show up here.",
};

const isTab = (value: string): value is Tab =>
  TABS.some((tab) => tab.value === value);

const buildStats = (sessions: MockSession[]): Stat[] => {
  const inState = (state: SessionState) =>
    sessions.filter((session) => session.state === state).length;
  const live = sessions.filter((session) => isLive(session.state)).length;
  const spend = sessions.reduce((sum, session) => sum + session.cost, 0);
  const waiting = inState("waiting");
  return [
    {
      icon: MonitorPlayIcon,
      label: "Live sessions",
      value: live,
      hint: `${inState("running")} running · ${inState("paused")} paused`,
    },
    {
      icon: HourglassIcon,
      label: "Waiting on a human",
      value: waiting,
      hint: waiting > 0 ? "Reply to unblock" : "Nobody is blocked",
      hintTone: waiting > 0 ? "amber" : "green",
    },
    {
      icon: MoonIcon,
      label: "Sleeping",
      value: inState("sleeping"),
      hint: "Wake on event",
    },
    {
      icon: CircleDollarSignIcon,
      label: "Spend today",
      value: formatUsd(spend),
      hint: `across ${sessions.length} sessions`,
    },
  ];
};

const nameOf = (id: string) => sessionById(id)?.agent ?? "The agent";

/** Store actions with this page's toasts. */
const useSessionActions = () => {
  const viewer = useViewer();
  return useMemo(
    () => ({
      takeOver: (id: string) => {
        takeOver(id, viewer);
        toast(
          `${viewer.firstName} is driving. ${nameOf(id)} is paused until you hand back.`
        );
      },
      handBack: (id: string) => {
        handBack(id, viewer);
        toast.success(
          `Handed back. ${nameOf(id)} picks up from your last message.`
        );
      },
      stop: (id: string) => {
        stopSession(id, viewer);
        toast(`Stopped ${nameOf(id)}'s session. Its sandbox is shutting down.`);
      },
      send: (id: string, text: string) => sendToSession(id, text, viewer),
    }),
    [viewer]
  );
};

function SessionsPage() {
  const { session: selectedId } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const sessions = useLiveSessions();
  const actions = useSessionActions();
  const viewer = useViewer();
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
  const visible = sessions.filter((session) => active.matches(session.state));
  const stats = useMemo(() => buildStats(sessions), [sessions]);
  const selected = sessions.find((session) => session.id === selectedId);
  const sheetData = useMemo(
    () => (selected ? toSessionSheetData(selected, viewer) : undefined),
    [selected, viewer]
  );

  return (
    <AppPage
      subtitle="Every worker agent session across threads, each in its own sandbox VM."
      title="Sessions"
    >
      <StatStrip label="Sessions summary" stats={stats} />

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
              {sessions.filter((session) => item.matches(session.state)).length}
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      {visible.length === 0 ? (
        <EmptyState
          description={emptyCopy[tab]}
          icon={SquareTerminalIcon}
          title={`No ${active.label.toLowerCase()} sessions`}
        />
      ) : (
        <div className="@container overflow-hidden rounded-xl border">
          <div
            aria-hidden="true"
            className={`text-fg-3 grid min-h-8 items-center border-b px-3.5 text-xs font-medium @max-3xl:hidden ${SESSION_COLUMNS}`}
          >
            <span className="col-start-2">Agent · thread</span>
            <span>State</span>
            <span>Sandbox</span>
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
      )}

      <SessionSheet
        onClose={closeSheet}
        onHandBack={actions.handBack}
        onSend={actions.send}
        onStop={actions.stop}
        onTakeOver={actions.takeOver}
        session={sheetData}
      />
    </AppPage>
  );
}
