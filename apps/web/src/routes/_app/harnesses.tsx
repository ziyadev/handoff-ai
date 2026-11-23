import { Search01Icon, SearchRemoveIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import type { ChangeEvent } from "react";
import { useCallback, useMemo, useState } from "react";
import { z } from "zod";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { HarnessCard } from "#/components/harnesses/harness-card.tsx";
import { HarnessSheet } from "#/components/harnesses/harness-sheet.tsx";
import { WorkspaceKeyCard } from "#/components/harnesses/workspace-key-card.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import type {
  HarnessRuntime,
  HarnessWithConnection,
} from "#/lib/harness-types.ts";
import { runtimeLabel } from "#/lib/harness-types.ts";
import {
  harnessConnectionsQuery,
  useHarnesses,
  useReconcileConnections,
} from "#/lib/harnesses.ts";
import {
  formatUsd,
  mySpendQuery,
  sessionsText,
  USAGE_LABEL,
  useCurrentMonth,
} from "#/lib/member-spend.ts";
import { seo } from "#/lib/seo.ts";
import { activeWorkspaceQuery, useCan } from "#/lib/workspace.ts";

export const Route = createFileRoute("/_app/harnesses")({
  // `?harness=<id>` opens the detail sheet, so it deep-links and Back closes it.
  validateSearch: z.object({ harness: z.string().optional() }),
  head: () => ({ meta: seo({ title: "Harnesses" }) }),
  // Preload the role and the connections so the page paints without a flash
  // of "Available" before the live query arrives.
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(activeWorkspaceQuery),
      context.queryClient.ensureQueryData(harnessConnectionsQuery),
    ]),
  component: HarnessesPage,
});

type StatusFilter = "all" | "connected" | "available";
const RUNTIMES: readonly HarnessRuntime[] = ["local", "cloud"];

const matchesQuery = (harness: HarnessWithConnection, query: string) => {
  if (!query) {
    return true;
  }
  const haystack = [
    harness.name,
    harness.vendor,
    harness.description,
    ...harness.models.map((model) => model.name),
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
};

const availabilityRank = (harness: HarnessWithConnection) =>
  harness.status === "coming-soon" ? 1 : 0;

const HarnessGrid = ({
  harnesses,
  offset = 0,
}: {
  harnesses: HarnessWithConnection[];
  offset?: number;
}) => (
  <div className="grid grid-cols-[repeat(auto-fill,minmax(min(272px,100%),1fr))] gap-3">
    {harnesses.map((harness, index) => (
      <HarnessCard harness={harness} index={index + offset} key={harness.id} />
    ))}
  </div>
);

const GroupHeading = ({ title, count }: { count: number; title: string }) => (
  <h2 className="text-fg-3 text-2xs mb-2.5 flex items-center gap-2 font-semibold tracking-[0.06em] uppercase">
    {title}
    <span className="tabular-nums">{count}</span>
  </h2>
);

/** The viewer's own usage this month (docs/plans/team-launch.md 1.6). */
const MyUsageLine = () => {
  const month = useCurrentMonth();
  const { data: rows } = useQuery(mySpendQuery(month));
  if (!rows) {
    return null;
  }
  const costUsd = rows.reduce((sum, row) => sum + row.costUsd, 0);
  const sessions = rows.reduce((sum, row) => sum + row.sessions, 0);
  return (
    <p className="text-fg-2 mb-4 text-sm">
      <span className="font-medium">This month</span>{" "}
      <span className="tabular-nums">{formatUsd(costUsd)}</span> across{" "}
      {sessionsText(sessions)} on your connection.{" "}
      <span className="text-fg-3">{USAGE_LABEL}</span>
    </p>
  );
};

function HarnessesPage() {
  const canManageHarnesses = useCan("harness:manage");
  const { harness: selectedId } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const harnesses = useHarnesses();
  useReconcileConnections();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [runtimes, setRuntimes] = useState<HarnessRuntime[]>([]);

  const onQuery = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
    []
  );
  const onStatus = useCallback((value: string) => {
    if (value === "all" || value === "connected" || value === "available") {
      setStatus(value);
    }
  }, []);
  const toggleRuntime = (runtime: HarnessRuntime) => () =>
    setRuntimes((current) =>
      current.includes(runtime)
        ? current.filter((item) => item !== runtime)
        : [...current, runtime]
    );
  const clearFilters = useCallback(() => {
    setQuery("");
    setStatus("all");
    setRuntimes([]);
  }, []);
  const closeSheet = useCallback(
    () => navigate({ search: {}, resetScroll: false }),
    [navigate]
  );

  // Search + category narrow the list; the status filter picks the groups.
  const narrowed = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return harnesses.filter(
      (harness) =>
        matchesQuery(harness, needle) &&
        (runtimes.length === 0 ||
          harness.runtimes.some((runtime) => runtimes.includes(runtime)))
    );
  }, [harnesses, query, runtimes]);
  const connected = narrowed.filter((harness) => harness.connection);
  const available = narrowed
    .filter((harness) => !harness.connection)
    .sort((a, b) => availabilityRank(a) - availabilityRank(b));
  const showConnected = status !== "available" && connected.length > 0;
  const showAvailable = status !== "connected" && available.length > 0;
  const nothing = !(showConnected || showAvailable);
  const connectedTotal = harnesses.filter(
    (harness) => harness.connection
  ).length;

  return (
    <AppPage
      subtitle="Coding agents Handoff can hand threads to. Connect one to start running work."
      title="Harnesses"
    >
      <MyUsageLine />
      {canManageHarnesses ? <WorkspaceKeyCard /> : null}
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-[260px]">
          <Icon
            aria-hidden="true"
            className="text-fg-4 absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
            icon={Search01Icon}
          />
          <Input
            aria-label="Search harnesses"
            className="h-6.5 pl-[30px] text-sm"
            onChange={onQuery}
            placeholder="Search harnesses or models"
            type="search"
            value={query}
          />
        </div>
        <ToggleGroup
          aria-label="Connection status"
          onValueChange={onStatus}
          type="single"
          value={status}
        >
          <ToggleGroupItem value="all">
            All <span className="text-fg-3">{harnesses.length}</span>
          </ToggleGroupItem>
          <ToggleGroupItem value="connected">
            Connected <span className="text-fg-3">{connectedTotal}</span>
          </ToggleGroupItem>
          <ToggleGroupItem value="available">
            Available{" "}
            <span className="text-fg-3">
              {harnesses.length - connectedTotal}
            </span>
          </ToggleGroupItem>
        </ToggleGroup>
        <fieldset className="flex items-center gap-1 border-0 p-0">
          <legend className="sr-only">Runs on</legend>
          {RUNTIMES.map((runtime) => {
            const pressed = runtimes.includes(runtime);
            return (
              <button
                aria-pressed={pressed}
                className={cn(
                  "h-6.5 rounded-full border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]",
                  pressed
                    ? "bg-foreground text-fg-inv border-transparent"
                    : "text-fg-2 hover:bg-surface-2 hover:text-foreground"
                )}
                key={runtime}
                onClick={toggleRuntime(runtime)}
                type="button"
              >
                {runtimeLabel[runtime]}
              </button>
            );
          })}
        </fieldset>
      </div>

      {nothing ? (
        <EmptyState
          description="Try another name, model or category."
          icon={SearchRemoveIcon}
          title="No harnesses match"
        >
          <Button onClick={clearFilters} size="sm" variant="secondary">
            Clear filters
          </Button>
        </EmptyState>
      ) : null}

      {showConnected ? (
        <section aria-label="Connected harnesses" className="mb-7">
          <GroupHeading count={connected.length} title="Connected" />
          <HarnessGrid harnesses={connected} />
        </section>
      ) : null}

      {showAvailable ? (
        <section aria-label="Available harnesses">
          <GroupHeading count={available.length} title="Available" />
          <HarnessGrid
            harnesses={available}
            offset={showConnected ? connected.length : 0}
          />
        </section>
      ) : null}

      <HarnessSheet harnessId={selectedId} onClose={closeSheet} />
    </AppPage>
  );
}
