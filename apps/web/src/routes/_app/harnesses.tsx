import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { InfoIcon, SearchIcon, SearchXIcon } from "lucide-react";
import type { ChangeEvent } from "react";
import { useCallback, useMemo, useState } from "react";
import { z } from "zod";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { HarnessCard } from "#/components/harnesses/harness-card.tsx";
import { HarnessSheet } from "#/components/harnesses/harness-sheet.tsx";
import { HarnessesHero } from "#/components/harnesses/harnesses-hero.tsx";
import { Alert, AlertDescription } from "#/components/ui/alert.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import type {
  HarnessRuntime,
  HarnessWithConnection,
} from "#/lib/harness-types.ts";
import { runtimeLabel } from "#/lib/harness-types.ts";
import { useHarnesses } from "#/lib/harnesses.ts";
import { seo } from "#/lib/seo.ts";
import { activeWorkspaceQuery, useCan } from "#/lib/workspace.ts";

export const Route = createFileRoute("/_app/harnesses")({
  // `?harness=<id>` opens the detail sheet, so it deep-links and Back closes it.
  validateSearch: z.object({ harness: z.string().optional() }),
  head: () => ({ meta: seo({ title: "Harnesses" }) }),
  // Preload the role so the read-only state paints without a flash.
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(activeWorkspaceQuery),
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

function HarnessesPage() {
  const { harness: selectedId } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const harnesses = useHarnesses();
  const canManage = useCan("harness:manage");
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
  const applyHeroFilter = useCallback(
    (filter: { runtimes: HarnessRuntime[]; status: StatusFilter }) => {
      setStatus(filter.status);
      setRuntimes(filter.runtimes);
    },
    []
  );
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
      {canManage ? null : (
        <Alert className="mb-4" variant="info">
          <InfoIcon />
          <AlertDescription className="text-foreground">
            You can browse harnesses. Only members who can manage harnesses can
            connect or change them.
          </AlertDescription>
        </Alert>
      )}

      <HarnessesHero onApplyFilter={applyHeroFilter} />

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-[260px]">
          <SearchIcon
            aria-hidden="true"
            className="text-fg-4 absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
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
          icon={SearchXIcon}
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
