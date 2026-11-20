import { useQuery } from "@tanstack/react-query";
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
import { LiveRunsCard } from "#/components/home/live-runs-card.tsx";
import { NeedsYouCard } from "#/components/home/needs-you-card.tsx";
import { PulseCard } from "#/components/home/pulse-card.tsx";
import { RecentThreadsCard } from "#/components/home/recent-threads-card.tsx";
import { useCurrentUser } from "#/lib/auth-user.ts";
import { useHomePreferences } from "#/lib/home-preferences.ts";
import {
  harnessStatus,
  homePulse,
  liveRuns,
  recentThreads,
  reviewQueue,
} from "#/lib/mock-data.ts";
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
const MIN_TEAM = 2;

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

// Rows come from lib/mock-data.ts (sample data) until the threads backend
// exists; each card takes its rows as props so the swap is local to here.
const summaryCounts = {
  needsReview: reviewQueue.filter((item) => item.status === "review").length,
  failed: reviewQueue.filter((item) => item.status === "failed").length,
  running: liveRuns.filter((run) => run.state === "running").length,
  brokenHarnesses: brokenHarnesses(harnessStatus).length,
};

const HomeGrid = ({ onCompose }: { onCompose: () => void }) => (
  <div className="wide:grid wide:grid-cols-[1.55fr_1fr] wide:items-start flex flex-col gap-4">
    <div className="max-wide:contents animate-rise-in flex flex-col gap-4 [animation-delay:70ms]">
      <div className="max-wide:order-1">
        <NeedsYouCard items={reviewQueue} />
      </div>
      <div className="max-wide:order-3">
        <RecentThreadsCard onCompose={onCompose} threads={recentThreads} />
      </div>
    </div>
    <div className="max-wide:contents animate-rise-in flex flex-col gap-4 [animation-delay:100ms]">
      <div className="max-wide:order-2">
        <LiveRunsCard runs={liveRuns} />
      </div>
      {homePulse.threadsTotal > 0 ? (
        <div className="max-wide:order-4">
          <PulseCard pulse={homePulse} />
        </div>
      ) : null}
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
  const { data: members } = useQuery(membersQuery);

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

  const firstRun = recentThreads.length === 0;
  const steps = {
    harnessConnected: harnessStatus.some(
      (harness) => harness.state === "connected"
    ),
    hasThread: recentThreads.length > 0,
    hasTeammate: (members?.members.length ?? 0) >= MIN_TEAM,
  };
  const showSetup = !prefs.gettingStartedDismissed;

  return (
    <AppPage
      subtitle={
        firstRun ? (
          "Connect a harness to hand off your first thread."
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
          <GettingStartedCard
            onCompose={focusComposer}
            onDismiss={dismissSetup}
            steps={steps}
          />
        ) : null}
        {firstRun && showSetup ? null : <HomeGrid onCompose={focusComposer} />}
      </div>
    </AppPage>
  );
}
