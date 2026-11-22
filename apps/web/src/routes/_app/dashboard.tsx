import { createFileRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { AppPage } from "#/components/app-page.tsx";
import { GettingStartedCard } from "#/components/home/getting-started-card.tsx";
import type {
  ComposerHandle,
  ComposerPreset,
} from "#/components/home/handoff-composer.tsx";
import { HandoffComposer } from "#/components/home/handoff-composer.tsx";
import { HarnessAlert } from "#/components/home/harness-alert.tsx";
import { HomeSummary } from "#/components/home/home-summary.tsx";
import { LiveSessionsCard } from "#/components/home/live-sessions-card.tsx";
import { LiveThreadsCard } from "#/components/home/live-threads-card.tsx";
import { NeedsYouCard } from "#/components/home/needs-you-card.tsx";
import { PulseCard } from "#/components/home/pulse-card.tsx";
import { SignalsCard } from "#/components/home/signals-card.tsx";
import { useCurrentUser } from "#/lib/auth-user.ts";
import {
  prefetchHome,
  useHarnessHealth,
  useLiveSessions,
  useLiveThreads,
  useNeedsYou,
  useSetupSteps,
  useSignalsToday,
} from "#/lib/home-cards.ts";
import { useHomePreferences } from "#/lib/home-preferences.ts";
import { seo } from "#/lib/seo.ts";
import { activeWorkspaceQuery, membersQuery } from "#/lib/workspace.ts";

interface HomeSearch {
  /** Set by "New thread" (`C`, + New, sidebar, palette) to focus the composer. */
  compose?: 1;
  /** With `compose`: preselect this orchestrator (slug), e.g. "Hand off work". */
  orchestrator?: string;
  /** With `compose`: preselect the orchestrator that owns this role (slug). */
  role?: string;
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/u;

const slugParam = (value: unknown): string | undefined =>
  typeof value === "string" && SLUG.test(value) ? value : undefined;

export const Route = createFileRoute("/_app/dashboard")({
  validateSearch: (search: Record<string, unknown>): HomeSearch => {
    if (!(search.compose === 1 || search.compose === "1")) {
      return {};
    }
    const orchestrator = slugParam(search.orchestrator);
    const role = slugParam(search.role);
    return {
      compose: 1,
      ...(orchestrator ? { orchestrator } : {}),
      ...(role ? { role } : {}),
    };
  },
  head: () => ({ meta: seo({ title: "Home" }) }),
  // The composer's role gate and the setup steps read these; preload them so
  // Home paints without a permission flash.
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(activeWorkspaceQuery),
      context.queryClient.ensureQueryData(membersQuery),
      // The cards' data: prefetch never throws, each card shows its own error.
      prefetchHome(context.queryClient),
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
const isClientNow = (): boolean => true;
const isClientServer = (): boolean => false;

// Two columns from 1100px (DESIGN.md 4.2); one column below, ordered by
// urgency: Needs you, Live threads, Live sessions, Signals, This week.
interface HomeGridProps {
  needsYou: ReturnType<typeof useNeedsYou>;
  onCompose: () => void;
  sessions: ReturnType<typeof useLiveSessions>;
  signals: ReturnType<typeof useSignalsToday>;
  threads: ReturnType<typeof useLiveThreads>;
}

const HomeGrid = ({
  needsYou,
  threads,
  sessions,
  signals,
  onCompose,
}: HomeGridProps) => (
  <div className="wide:grid wide:grid-cols-[1.55fr_1fr] wide:items-start flex min-w-0 flex-col gap-4">
    <div className="max-wide:contents animate-rise-in flex min-w-0 flex-col gap-4 [animation-delay:70ms]">
      <div className="max-wide:order-1 min-w-0">
        <NeedsYouCard
          isError={needsYou.isError}
          isPending={needsYou.isPending}
          items={needsYou.items}
        />
      </div>
      <div className="max-wide:order-2 min-w-0">
        <LiveThreadsCard
          isError={threads.isError}
          isPending={threads.isPending}
          onCompose={onCompose}
          threads={threads.items}
        />
      </div>
      <div className="max-wide:order-4 min-w-0">
        <SignalsCard
          isError={signals.isError}
          isPending={signals.isPending}
          signals={signals.items}
        />
      </div>
    </div>
    <div className="max-wide:contents animate-rise-in flex min-w-0 flex-col gap-4 [animation-delay:100ms]">
      <div className="max-wide:order-3 min-w-0">
        <LiveSessionsCard
          isError={sessions.isError}
          isPending={sessions.isPending}
          running={sessions.running}
          sessions={sessions.items}
          spend={sessions.spend}
        />
      </div>
      <div className="max-wide:order-5 min-w-0">
        <PulseCard />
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
  const { compose, orchestrator, role } = Route.useSearch();
  const [preset, setPreset] = useState<ComposerPreset>();
  const navigate = Route.useNavigate();
  const composerRef = useRef<ComposerHandle | null>(null);
  const [prefs, patchPrefs] = useHomePreferences();

  const focusComposer = useCallback(() => composerRef.current?.focus(), []);
  const dismissSetup = useCallback(
    () => patchPrefs({ gettingStartedDismissed: true }),
    [patchPrefs]
  );

  // "New thread" lands here with ?compose=1: focus, then drop the params so a
  // second `C` (or a reload) behaves the same. A teammate's "Hand off work"
  // adds `orchestrator` / `role`, which the composer preselects.
  useEffect(() => {
    if (compose) {
      if (orchestrator || role) {
        setPreset({ orchestrator, role });
      }
      composerRef.current?.focus();
      navigate({ search: {}, replace: true });
    }
  }, [compose, navigate, orchestrator, role]);

  const needsYou = useNeedsYou();
  const threads = useLiveThreads();
  const sessions = useLiveSessions();
  const signals = useSignalsToday();
  const harness = useHarnessHealth();
  const setup = useSetupSteps();

  // Never "first run" while the data that proves otherwise is loading.
  const loaded = !(needsYou.isPending || threads.isPending);
  const firstRun =
    loaded && threads.items.length === 0 && needsYou.items.length === 0;
  const summaryCounts = {
    approvals: needsYou.approvalsPending,
    liveThreads: threads.items.length,
    liveSessions: sessions.running,
    brokenHarnesses: harness.items.length,
  };
  let subtitle: ReactNode = null;
  if (firstRun) {
    subtitle =
      "Connect a harness and a signal source, then hand off your first problem.";
  } else if (loaded && !harness.isPending) {
    subtitle = <HomeSummary counts={summaryCounts} />;
  }
  // The dismissal lives in localStorage: keep the card out of the server
  // render so a dismissed card doesn't flash before hydration.
  const isClient = useSyncExternalStore(
    subscribeNoop,
    isClientNow,
    isClientServer
  );
  const showSetup = isClient && !prefs.gettingStartedDismissed;

  return (
    <AppPage
      subtitle={subtitle}
      title={`${firstRun ? "Welcome" : greeting}, ${firstName}`}
    >
      <div className="animate-rise-in relative z-10 [animation-delay:35ms]">
        <HarnessAlert broken={harness.items} />
        <HandoffComposer handle={composerRef} preset={preset} />
      </div>
      <div className="mt-4 flex flex-col gap-4">
        {showSetup ? (
          <GettingStartedCard
            isPending={setup.isPending}
            onDismiss={dismissSetup}
            steps={setup.steps}
          />
        ) : null}
        {firstRun && showSetup ? null : (
          <HomeGrid
            needsYou={needsYou}
            onCompose={focusComposer}
            sessions={sessions}
            signals={signals}
            threads={threads}
          />
        )}
      </div>
    </AppPage>
  );
}
