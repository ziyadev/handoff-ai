import {
  SEVERITIES,
  SIGNAL_SOURCE_KINDS,
} from "@handoff/backend/convex/signalModel";
import {
  CellularNetworkIcon,
  CircleDotIcon,
  ConnectIcon,
  DashedLineCircleIcon,
  HourglassIcon,
  SearchRemoveIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { SignalFilters } from "#/components/signals/signal-filters.tsx";
import {
  SIGNAL_GRID,
  SignalRow,
  SignalRowsSkeleton,
} from "#/components/signals/signal-row.tsx";
import { SignalSheet } from "#/components/signals/signal-sheet.tsx";
import { SignalSources } from "#/components/signals/signal-sources.tsx";
import type { Stat } from "#/components/signals/stat-strip.tsx";
import { StatStrip } from "#/components/signals/stat-strip.tsx";
import { FilterTabs } from "#/components/threads/filter-tabs.tsx";
import { Button } from "#/components/ui/button.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { prefetchOnClient } from "#/lib/route-data.ts";
import { choiceParam, searchParams, textParam } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";
import type {
  SignalFilters as Filters,
  SignalId,
  SignalStats,
} from "#/lib/signals.ts";
import {
  signalSourcesQuery,
  signalStatsQuery,
  signalStatuses,
  sourceKinds,
  useNow,
  useSignalFeed,
  useSignalSources,
} from "#/lib/signals.ts";
import { orchestratorsQuery } from "#/lib/team.ts";

type SignalsTab = "feed" | "sources";

/** What an empty feed says before any source is connected. */
const NO_SOURCES_COPY = IS_DESKTOP
  ? "Connect PostHog or Sentry, or send events from scripts on this computer, and alerts show up here."
  : "Connect a webhook or a vendor like PostHog or Sentry, and alerts show up here as they arrive.";

export const Route = createFileRoute("/_app/signals")({
  // `?signal=<id>` opens the detail sheet, so it deep-links and Back closes it.
  // `?tab=sources` shows the sources; filters live in the URL too.
  validateSearch: searchParams({
    tab: choiceParam(["feed", "sources"]),
    signal: textParam,
    status: choiceParam(signalStatuses),
    source: choiceParam(SIGNAL_SOURCE_KINDS),
    severity: choiceParam(SEVERITIES),
  }),
  loader: ({ context }) =>
    prefetchOnClient(
      context.queryClient,
      signalStatsQuery,
      signalSourcesQuery,
      orchestratorsQuery
    ),
  head: () => ({ meta: seo({ title: "Signals" }) }),
  component: SignalsPage,
});

const LOAD_MORE = 50;

/** "1,000+" when the backend stopped counting. */
const countText = (value: number, capped: boolean) =>
  capped && value >= 1000 ? `${value}+` : value;

const buildStats = (stats: SignalStats | undefined): Stat[] => {
  if (!stats) {
    return [
      { icon: CircleDotIcon, label: "Open", value: "–", hint: " " },
      {
        icon: DashedLineCircleIcon,
        label: "No rule matched",
        value: "–",
        hint: " ",
      },
      {
        icon: HourglassIcon,
        label: "Waiting to dispatch",
        value: "–",
        hint: " ",
      },
      { icon: ConnectIcon, label: "Sources", value: "–", hint: " " },
    ];
  }
  const urgent = stats.openBySeverity.critical + stats.openBySeverity.high;
  const { sources } = stats;
  return [
    {
      icon: CircleDotIcon,
      label: "Open",
      value: countText(stats.open, stats.capped),
      hint: urgent > 0 ? `${urgent} critical or high` : "Nothing urgent",
      hintTone: urgent > 0 ? "red" : "green",
    },
    {
      icon: DashedLineCircleIcon,
      label: "No rule matched",
      value: countText(stats.unmatchedOpen, stats.capped),
      hint: "Open and left for you",
    },
    {
      icon: HourglassIcon,
      label: "Waiting to dispatch",
      value: countText(stats.pendingDispatch, stats.capped),
      hint: "Handoff picks these up next",
    },
    {
      icon: ConnectIcon,
      label: "Sources",
      value: sources.active,
      hint:
        sources.failing > 0
          ? `${sources.failing} need attention`
          : `${sources.total} connected`,
      hintTone: sources.failing > 0 ? "amber" : "default",
    },
  ];
};

const hasFilters = (filters: Filters) =>
  Boolean(filters.status ?? filters.source ?? filters.severity);

interface FeedProps {
  filters: Filters;
  onAddSource: () => void;
  onFilters: (next: Filters) => void;
  onOpen: (id: SignalId) => void;
  selectedId: string | undefined;
}

const SignalFeed = ({
  filters,
  onFilters,
  onOpen,
  onAddSource,
  selectedId,
}: FeedProps) => {
  const { results, status, loadMore } = useSignalFeed(filters);
  const { sources } = useSignalSources();
  const { data: orchestrators } = useQuery(orchestratorsQuery);
  const now = useNow();
  const kinds = useMemo(
    () =>
      sourceKinds.filter(
        (kind) =>
          kind === filters.source ||
          sources.some((source) => source.kind === kind)
      ),
    [filters.source, sources]
  );
  const nameOf = useCallback(
    (id: string | undefined) =>
      id ? orchestrators?.find((item) => item._id === id)?.name : undefined,
    [orchestrators]
  );
  const clearFilters = useCallback(() => onFilters({}), [onFilters]);
  const more = useCallback(() => loadMore(LOAD_MORE), [loadMore]);

  const filtered = hasFilters(filters);
  const body = () => {
    if (status === "LoadingFirstPage") {
      return <SignalRowsSkeleton />;
    }
    if (results.length === 0 && filtered) {
      return (
        <EmptyState
          description="No signals match these filters."
          icon={SearchRemoveIcon}
          title="Nothing here"
        >
          <Button onClick={clearFilters} size="sm" variant="secondary">
            Clear filters
          </Button>
        </EmptyState>
      );
    }
    if (results.length === 0) {
      return (
        <EmptyState
          description={
            sources.length === 0
              ? NO_SOURCES_COPY
              : "Your sources are connected. Signals show up here the moment an event arrives."
          }
          icon={CellularNetworkIcon}
          title="No signals yet"
        >
          <Button onClick={onAddSource} size="sm" variant="secondary">
            {sources.length === 0 ? "Add a source" : "View sources"}
          </Button>
        </EmptyState>
      );
    }
    return (
      <>
        <div className="@container overflow-hidden rounded-xl border">
          <div
            aria-hidden="true"
            className={`text-fg-3 flex min-h-8 items-center border-b px-3.5 text-xs font-medium @max-3xl:hidden ${SIGNAL_GRID}`}
          >
            <span className="pl-[38px]">Signal</span>
            <span>Events</span>
            <span>Last seen</span>
            <span>Routing</span>
            <span>Status</span>
          </div>
          <ul aria-label="Signals">
            {results.map((signal) => (
              <SignalRow
                key={signal._id}
                now={now}
                onOpen={onOpen}
                routeTo={nameOf(signal.decision.routeToOrchestratorId)}
                selected={signal._id === selectedId}
                signal={signal}
              />
            ))}
          </ul>
        </div>
        {status === "CanLoadMore" || status === "LoadingMore" ? (
          <div className="mt-3 flex justify-center">
            <Button
              disabled={status === "LoadingMore"}
              onClick={more}
              size="sm"
              variant="secondary"
            >
              {status === "LoadingMore" ? "Loading…" : "Load more"}
            </Button>
          </div>
        ) : null}
      </>
    );
  };

  return (
    <>
      <SignalFilters filters={filters} kinds={kinds} onChange={onFilters} />
      {body()}
    </>
  );
};

function SignalsPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { data: stats } = useQuery(signalStatsQuery);
  const { sources } = useSignalSources();
  const tab: SignalsTab = search.tab ?? "feed";
  const filters: Filters = useMemo(
    () => ({
      status: search.status,
      source: search.source,
      severity: search.severity,
    }),
    [search.status, search.source, search.severity]
  );

  const setTab = useCallback(
    (next: SignalsTab) =>
      navigate({
        search: (prev) => ({
          ...prev,
          tab: next === "feed" ? undefined : next,
          signal: undefined,
        }),
        resetScroll: false,
      }),
    [navigate]
  );
  const showSources = useCallback(() => setTab("sources"), [setTab]);
  const setFilters = useCallback(
    (next: Filters) =>
      navigate({
        search: (prev) => ({ ...prev, ...next }),
        resetScroll: false,
        replace: true,
      }),
    [navigate]
  );
  const openSignal = useCallback(
    (id: SignalId) =>
      navigate({
        search: (prev) => ({ ...prev, signal: id }),
        resetScroll: false,
      }),
    [navigate]
  );
  const closeSheet = useCallback(
    () =>
      navigate({
        search: (prev) => ({ ...prev, signal: undefined }),
        resetScroll: false,
      }),
    [navigate]
  );
  const statCells = useMemo(() => buildStats(stats), [stats]);
  const tabs = useMemo(
    () => [
      { value: "feed" as const, label: "Feed" },
      { value: "sources" as const, label: "Sources", count: sources.length },
    ],
    [sources.length]
  );

  return (
    <AppPage
      subtitle={
        IS_DESKTOP
          ? "Alerts from your tools, and the tasks Handoff opened for them."
          : "Alerts and events from your tools, and how Handoff routed each one."
      }
      title="Signals"
    >
      {/* The desktop app's tabs and filters carry the counts. */}
      {IS_DESKTOP ? null : <StatStrip label="Signals" stats={statCells} />}

      <div className="mb-4">
        <FilterTabs
          label="Signals view"
          onChange={setTab}
          options={tabs}
          value={tab}
        />
      </div>

      {tab === "feed" ? (
        <SignalFeed
          filters={filters}
          onAddSource={showSources}
          onFilters={setFilters}
          onOpen={openSignal}
          selectedId={search.signal}
        />
      ) : (
        <SignalSources />
      )}

      <SignalSheet
        onClose={closeSheet}
        signalId={search.signal as SignalId | undefined}
      />
    </AppPage>
  );
}
