import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { AppPage } from "#/components/app-page.tsx";
import { GettingStartedCard } from "#/components/home/getting-started-card.tsx";
import type { ComposerHandle } from "#/components/home/handoff-composer.tsx";
import { HandoffComposer } from "#/components/home/handoff-composer.tsx";
import {
  brokenHarnesses,
  HarnessAlert,
} from "#/components/home/harness-alert.tsx";
import { HomeSummary } from "#/components/home/home-summary.tsx";
import { LiveSessionsCard } from "#/components/home/live-sessions-card.tsx";
import { LiveThreadsCard } from "#/components/home/live-threads-card.tsx";
import { NeedsYouCard } from "#/components/home/needs-you-card.tsx";
import { PulseCard } from "#/components/home/pulse-card.tsx";
import { SignalsCard } from "#/components/home/signals-card.tsx";
import { useCurrentUser } from "#/lib/auth-user.ts";
import { useHomePreferences } from "#/lib/home-preferences.ts";
import { harnessStatus } from "#/lib/mock-data.ts";
import {
  liveSessions,
  liveThreads,
  needsYou,
  setupSteps,
  signalsToday,
  weekPulse,
} from "#/lib/mock-home.ts";
// MOCK: dev-only console.assert checks that the mocks agree with each other.
import "#/lib/mock-consistency.ts";
import { seo } from "#/lib/seo.ts";
import { activeWorkspaceQuery, membersQuery } from "#/lib/workspace.ts";

interface HomeSearch {
  /** Set by "New thread" (`C`, + New, sidebar, palette) to focus the composer. */
  compose?: 1;
}

export const Route = createFileRoute("/_app/dashboard")({
  validateSearch: (search: Record<string, unknown>): HomeSearch =>
    search.compose === 1 || search.compose === "1" ? { compose: 1 } : {},
  head: () => ({ meta: seo({ title: "Home" }) }),
  // The composer's role gate and the setup steps read these; preload them so
  // Home paints without a permission flash.
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(activeWorkspaceQuery),
      context.queryClient.ensureQueryData(membersQuery),
    ]),
  component: HomePage,
});

const MORNING_END = 12;
const AFTERNOON_END = 18;

const subscribeNoop = () => () => undefined;
const greetingNow = () => {
  const hour = new Date().getHours();
  if (hour < MORNING_END) {
    return "Good morning";
  }
  if (hour < AFTERNOON_END) {
    return "Good afternoon";
  }
  return "Good evening";
};
const greetingServer = () => "Welcome back";

// MOCK: rows come from lib/mock-home.ts until threads, sessions and signals
// have a backend; each card takes its rows as props so the swap stays here.
const summaryCounts = {
  approvals: needsYou.filter((item) => item.kind === "approval").length,
  liveThreads: liveThreads.length,
  liveSessions: liveSessions.filter((session) => session.state === "running")
    .length,
  brokenHarnesses: brokenHarnesses(harnessStatus).length,
};

// Two columns from 1100px (DESIGN.md 4.2); one column below, ordered by
// urgency: Needs you, Live threads, Live sessions, Signals, This week.
const HomeGrid = ({ onCompose }: { onCompose: () => void }) => (
  <div className="wide:grid wide:grid-cols-[1.55fr_1fr] wide:items-start flex min-w-0 flex-col gap-4">
    <div className="max-wide:contents animate-rise-in flex min-w-0 flex-col gap-4 [animation-delay:70ms]">
      <div className="max-wide:order-1 min-w-0">
        <NeedsYouCard items={needsYou} />
      </div>
      <div className="max-wide:order-2 min-w-0">
        <LiveThreadsCard onCompose={onCompose} threads={liveThreads} />
      </div>
      <div className="max-wide:order-4 min-w-0">
        <SignalsCard signals={signalsToday} />
      </div>
    </div>
    <div className="max-wide:contents animate-rise-in flex min-w-0 flex-col gap-4 [animation-delay:100ms]">
      <div className="max-wide:order-3 min-w-0">
        <LiveSessionsCard sessions={liveSessions} />
      </div>
      <div className="max-wide:order-5 min-w-0">
        <PulseCard pulse={weekPulse} />
      </div>
    </div>
  </div>
);

function HomePage() {
  const greeting = useSyncExternalStore(
    subscribeNoop,
    greetingNow,
    greetingServer
  );
  const user = useCurrentUser();
  const [firstName] = user.name.split(" ");
  const { compose } = Route.useSearch();
  const navigate = Route.useNavigate();
  const composerRef = useRef<ComposerHandle | null>(null);
  const [prefs, patchPrefs] = useHomePreferences();

  const focusComposer = useCallback(() => composerRef.current?.focus(), []);
  const dismissSetup = useCallback(
    () => patchPrefs({ gettingStartedDismissed: true }),
    [patchPrefs]
  );

  // "New thread" lands here with ?compose=1: focus, then drop the param so a
  // second `C` (or a reload) behaves the same.
  useEffect(() => {
    if (compose) {
      composerRef.current?.focus();
      navigate({ search: {}, replace: true });
    }
  }, [compose, navigate]);

  const firstRun = liveThreads.length === 0 && needsYou.length === 0;
  const showSetup = !prefs.gettingStartedDismissed;

  return (
    <AppPage
      subtitle={
        firstRun ? (
          "Connect a harness and a signal source, then hand off your first problem."
        ) : (
          <HomeSummary counts={summaryCounts} />
        )
      }
      title={`${firstRun ? "Welcome" : greeting}, ${firstName}`}
    >
      <div className="animate-rise-in relative z-10 [animation-delay:35ms]">
        <HarnessAlert harnesses={harnessStatus} />
        <HandoffComposer handle={composerRef} />
      </div>
      <div className="mt-4 flex flex-col gap-4">
        {showSetup ? (
          <GettingStartedCard onDismiss={dismissSetup} steps={setupSteps} />
        ) : null}
        {firstRun && showSetup ? null : <HomeGrid onCompose={focusComposer} />}
      </div>
    </AppPage>
  );
}
