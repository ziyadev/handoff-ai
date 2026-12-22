import {
  Cancel01Icon,
  Plug01Icon,
  Search01Icon,
  SearchRemoveIcon,
} from "@hugeicons/core-free-icons";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import type { ChangeEvent } from "react";
import { useCallback, useMemo, useRef, useState } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
import type { IntegrationFilters } from "#/components/integrations/integration-filters.tsx";
import {
  activeFilterCount,
  CategoryChips,
  IntegrationFilterButton,
  NO_FILTERS,
} from "#/components/integrations/integration-filters.tsx";
import {
  CardGrid,
  CategoryGrid,
  ConnectedTable,
  categoryBlurb,
  Shelf,
  ShowAllButton,
} from "#/components/integrations/integration-sections.tsx";
import { IntegrationSheet } from "#/components/integrations/integration-sheet.tsx";
import { PageData } from "#/components/page-data.tsx";
import { SettingsPage } from "#/components/settings/settings-page.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import { integrationCollections } from "#/lib/integration-catalog.ts";
import type {
  IntegrationCategory,
  IntegrationWithConnection,
} from "#/lib/integration-types.ts";
import {
  categoryLabel,
  INTEGRATION_CATEGORIES,
} from "#/lib/integration-types.ts";
import {
  integrationConnectionsQuery,
  useIntegrations,
  useToolSearchIndex,
} from "#/lib/integrations.ts";
import { prefetch } from "#/lib/route-data.ts";
import { flagParam, searchParams, textParam } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";
import { activeWorkspaceQuery } from "#/lib/workspace.ts";

const PAGE_QUERIES = [activeWorkspaceQuery, integrationConnectionsQuery];

export const Route = createFileRoute("/_app/settings/mcps")({
  // `?mcp=<id>` opens the detail sheet (`&connect=true` jumps to the
  // connect flow), so both deep-link and Back closes them.
  validateSearch: searchParams({
    mcp: textParam,
    connect: flagParam,
  }),
  head: () => ({ meta: seo({ title: "MCPs" }) }),
  // Preload the role and connections so permission-gated controls and
  // connected states paint without a flash.
  loader: ({ context }) => prefetch(context.queryClient, ...PAGE_QUERIES),
  component: IntegrationsPageRoute,
});

type Tab = "discover" | "connected";

/** Curated shelves that "Show all" expands into the results view. */
type ShelfId = "popular" | "recommended" | "new" | "all";

const shelfCopy: Record<ShelfId, { description: string; title: string }> = {
  popular: {
    title: "Popular with engineering teams",
    description: "The servers most teams connect first.",
  },
  recommended: {
    title: "Recommended for your stack",
    description: "Picked from what this workspace already uses.",
  },
  new: {
    title: "Recently added",
    description: "The newest servers in the catalog.",
  },
  all: {
    title: "All MCP servers",
    description: "Every MCP server in the catalog.",
  },
};

const POPULAR_PREVIEW = 6;
const SHELF_PREVIEW = 3;
const NAMES_IN_REASON = 3;

const matchesQuery = (
  integration: IntegrationWithConnection,
  query: string,
  /** Lowercased tool names; arrives lazily once someone starts searching. */
  toolNames: string | undefined
) => {
  if (!query) {
    return true;
  }
  const haystack = [
    integration.name,
    integration.vendor,
    integration.description,
    ...integration.categories.map((category) => categoryLabel[category]),
    toolNames ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
};

const matchesFilters = (
  integration: IntegrationWithConnection,
  filters: IntegrationFilters
) =>
  (filters.auth.length === 0 || filters.auth.includes(integration.auth)) &&
  (!filters.officialOnly || integration.official);

const comingSoonLast = (
  a: IntegrationWithConnection,
  b: IntegrationWithConnection
) => Number(a.status === "coming-soon") - Number(b.status === "coming-soon");

const newestFirst = (
  a: IntegrationWithConnection,
  b: IntegrationWithConnection
) => b.addedAt.localeCompare(a.addedAt);

/**
 * Not-yet-connected servers that share the most categories with what is
 * connected (featured breaks ties). Falls back to featured when nothing is.
 */
const recommendFor = (integrations: readonly IntegrationWithConnection[]) => {
  const connected = integrations.filter((item) => item.connection);
  const used = new Set(connected.flatMap((item) => item.categories));
  const score = (item: IntegrationWithConnection) =>
    item.categories.filter((category) => used.has(category)).length * 2 +
    Number(item.featured === true);
  return integrations
    .filter((item) => item.status === "available")
    .map((item) => ({ item, score: score(item) }))
    .filter(({ score: value }) => value > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => item);
};

const shelfItems = (
  shelf: ShelfId,
  integrations: readonly IntegrationWithConnection[]
): IntegrationWithConnection[] => {
  if (shelf === "popular") {
    return integrations.filter((item) => item.featured);
  }
  if (shelf === "recommended") {
    return recommendFor(integrations);
  }
  if (shelf === "new") {
    return integrations
      .filter((item) => item.status !== "coming-soon")
      .sort(newestFirst);
  }
  return [...integrations].sort(comingSoonLast);
};

const FilterChip = ({
  label,
  value,
  onRemove,
}: {
  label: string;
  onRemove: () => void;
  value: string;
}) => (
  <span className="bg-brand-soft border-brand-line inline-flex h-6.5 items-center gap-1 rounded-md border pr-1 pl-2 text-xs">
    <span className="text-fg-2 font-medium">{label}</span>
    {value}
    <Button
      aria-label={`Remove ${label.toLowerCase()} filter`}
      className="size-[18px]"
      onClick={onRemove}
      size="icon-xs"
      variant="ghost"
    >
      <Icon icon={Cancel01Icon} />
    </Button>
  </span>
);

const DiscoverHome = ({
  integrations,
  onShelf,
  onCategory,
}: {
  integrations: readonly IntegrationWithConnection[];
  onCategory: (category: IntegrationCategory) => void;
  onShelf: (shelf: ShelfId) => void;
}) => {
  const showPopular = useCallback(() => onShelf("popular"), [onShelf]);
  const showRecommended = useCallback(() => onShelf("recommended"), [onShelf]);
  const showNew = useCallback(() => onShelf("new"), [onShelf]);
  const showAll = useCallback(() => onShelf("all"), [onShelf]);
  const popular = shelfItems("popular", integrations);
  const recommended = shelfItems("recommended", integrations);
  const fresh = shelfItems("new", integrations);
  const connectedNames = integrations
    .filter((item) => item.connection)
    .map((item) => item.name);
  const reason =
    connectedNames.length > 0
      ? `Because you use ${new Intl.ListFormat("en", { type: "conjunction" }).format(connectedNames.slice(0, NAMES_IN_REASON))}.`
      : shelfCopy.recommended.description;
  return (
    <>
      <Shelf
        action={<ShowAllButton count={popular.length} onClick={showPopular} />}
        description={shelfCopy.popular.description}
        title={shelfCopy.popular.title}
      >
        <CardGrid integrations={popular.slice(0, POPULAR_PREVIEW)} />
      </Shelf>
      {recommended.length > 0 ? (
        <Shelf
          action={
            <ShowAllButton
              count={recommended.length}
              onClick={showRecommended}
            />
          }
          description={reason}
          title={shelfCopy.recommended.title}
        >
          <CardGrid integrations={recommended.slice(0, SHELF_PREVIEW)} />
        </Shelf>
      ) : null}
      <Shelf
        action={<ShowAllButton onClick={showNew} />}
        description={shelfCopy.new.description}
        title={shelfCopy.new.title}
      >
        <CardGrid integrations={fresh.slice(0, SHELF_PREVIEW)} />
      </Shelf>
      <Shelf
        action={
          <ShowAllButton
            count={integrations.length}
            label="All MCP servers"
            onClick={showAll}
          />
        }
        description="Jump into a category to see every server in it."
        title="Browse by category"
      >
        <CategoryGrid integrations={integrations} onPick={onCategory} />
      </Shelf>
    </>
  );
};

const SUGGESTIONS = ["GitHub", "Postgres", "Slack", "Sentry"] as const;

const SuggestionChip = ({
  label,
  onPick,
}: {
  label: string;
  onPick: (value: string) => void;
}) => {
  const pick = useCallback(() => onPick(label), [onPick, label]);
  return (
    <button
      className="text-fg-2 hover:bg-surface-2 hover:text-foreground h-6.5 rounded-full border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
      onClick={pick}
      type="button"
    >
      {label}
    </button>
  );
};

function IntegrationsPageRoute() {
  return (
    <PageData queries={PAGE_QUERIES}>
      <IntegrationsPage />
    </PageData>
  );
}

function IntegrationsPage() {
  const { mcp: selectedId, connect } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const integrations = useIntegrations();
  const resultsRef = useRef<HTMLDivElement>(null);

  const [tab, setTab] = useState<Tab>("discover");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<IntegrationCategory | null>(null);
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const [shelf, setShelf] = useState<ShelfId | null>(null);
  const [filters, setFilters] = useState<IntegrationFilters>(NO_FILTERS);

  const collection = integrationCollections.find(
    (item) => item.id === collectionId
  );

  const onQuery = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
    []
  );
  const onTab = useCallback((value: string) => {
    if (value === "discover" || value === "connected") {
      setTab(value);
    }
  }, []);
  const clearAll = useCallback(() => {
    setQuery("");
    setCategory(null);
    setCollectionId(null);
    setShelf(null);
    setFilters(NO_FILTERS);
  }, []);
  const clearCollection = useCallback(() => setCollectionId(null), []);
  const clearCategory = useCallback(() => setCategory(null), []);
  const clearShelf = useCallback(() => setShelf(null), []);
  const scrollToResults = useCallback(() => {
    // Wait for the results to render, then bring them into view.
    requestAnimationFrame(() => {
      const reduced = window.matchMedia(
        "(prefers-reduced-motion: reduce)"
      ).matches;
      resultsRef.current?.scrollIntoView({
        behavior: reduced ? "auto" : "smooth",
        block: "start",
      });
    });
  }, []);
  const openShelf = useCallback(
    (next: ShelfId) => {
      setTab("discover");
      setCollectionId(null);
      setCategory(null);
      setShelf(next);
      scrollToResults();
    },
    [scrollToResults]
  );
  const openCategory = useCallback(
    (next: IntegrationCategory) => {
      setTab("discover");
      setCollectionId(null);
      setShelf(null);
      setCategory(next);
      scrollToResults();
    },
    [scrollToResults]
  );
  const goDiscover = useCallback(() => setTab("discover"), []);
  const closeSheet = useCallback(
    () => navigate({ search: {}, resetScroll: false }),
    [navigate]
  );
  const setConnecting = useCallback(
    (next: boolean) =>
      navigate({
        search: (prev) => ({
          mcp: prev.mcp,
          connect: next ? true : undefined,
        }),
        resetScroll: false,
      }),
    [navigate]
  );

  const needle = query.trim().toLowerCase();
  // The full tool lists are a lazy chunk: fetch them on the first search only.
  const toolIndex = useToolSearchIndex(needle.length > 0);
  // Search + filters apply everywhere; the tab picks connected or all.
  const narrowed = useMemo(
    () =>
      integrations.filter(
        (integration) =>
          matchesQuery(integration, needle, toolIndex?.[integration.id]) &&
          matchesFilters(integration, filters)
      ),
    [integrations, needle, filters, toolIndex]
  );
  const categoryCounts = useMemo(() => {
    const counts = Object.fromEntries(
      INTEGRATION_CATEGORIES.map((item) => [item, 0])
    ) as Record<IntegrationCategory, number>;
    for (const integration of narrowed) {
      for (const item of integration.categories) {
        counts[item] += 1;
      }
    }
    return counts;
  }, [narrowed]);

  const connectedAll = integrations.filter((item) => item.connection);
  const inCategory = narrowed.filter(
    (integration) => !category || integration.categories.includes(category)
  );
  const ordered = (): IntegrationWithConnection[] => {
    if (collection) {
      return collection.integrationIds
        .map((id) => inCategory.find((item) => item.id === id))
        .filter((item): item is IntegrationWithConnection => Boolean(item));
    }
    if (shelf) {
      const allowed = new Set(inCategory.map((item) => item.id));
      return shelfItems(shelf, integrations).filter((item) =>
        allowed.has(item.id)
      );
    }
    return [...inCategory].sort(comingSoonLast);
  };
  const results = ordered().filter(
    (item) => tab === "discover" || item.connection
  );

  const browsing =
    Boolean(needle) ||
    category !== null ||
    collection !== undefined ||
    shelf !== null ||
    activeFilterCount(filters) > 0;

  const listMode = browsing || tab === "connected";
  const trimmed = query.trim();

  const resultsHeading = (): { description?: string; title: string } => {
    if (collection) {
      return { title: collection.title, description: collection.subtitle };
    }
    if (shelf) {
      return shelfCopy[shelf];
    }
    if (category) {
      return {
        title: categoryLabel[category],
        description: categoryBlurb[category],
      };
    }
    if (needle) {
      return {
        title: `Results for “${trimmed}”`,
        description: "Matching names, vendors, tools and categories.",
      };
    }
    return { title: "Results" };
  };

  const renderBody = () => {
    if (tab === "connected" && connectedAll.length === 0) {
      return (
        <EmptyState
          description="Connect an MCP server and agents can call its tools from any thread."
          icon={Plug01Icon}
          title="No MCP servers connected yet"
        >
          <Button onClick={goDiscover} size="sm" variant="secondary">
            Browse MCP servers
          </Button>
        </EmptyState>
      );
    }
    if (results.length === 0 && listMode) {
      return (
        <EmptyState
          description={
            needle
              ? `Nothing matches “${trimmed}”. Try a product, a tool name like search_issues, or one of these:`
              : "No MCP servers match these filters."
          }
          icon={SearchRemoveIcon}
          title="No MCP servers match"
        >
          {needle ? (
            <div className="mb-3.5 flex flex-wrap justify-center gap-1.5">
              {SUGGESTIONS.map((label) => (
                <SuggestionChip key={label} label={label} onPick={setQuery} />
              ))}
            </div>
          ) : null}
          <Button onClick={clearAll} size="sm" variant="secondary">
            Clear search and filters
          </Button>
        </EmptyState>
      );
    }
    if (tab === "connected" && !browsing) {
      return (
        <Shelf
          description="Health, accounts and tool access for every server your agents can call."
          title="Connected MCP servers"
        >
          <ConnectedTable integrations={connectedAll} />
        </Shelf>
      );
    }
    if (listMode) {
      const { title, description } = resultsHeading();
      return (
        <Shelf
          action={
            <span className="text-fg-3 text-sm tabular-nums">
              {results.length} {results.length === 1 ? "server" : "servers"}
            </span>
          }
          description={description}
          title={title}
        >
          <CardGrid integrations={results} />
        </Shelf>
      );
    }
    return (
      <DiscoverHome
        integrations={integrations}
        onCategory={openCategory}
        onShelf={openShelf}
      />
    );
  };

  const hasChips =
    collection !== undefined || category !== null || shelf !== null;

  return (
    <SettingsPage
      description={
        <>
          MCP servers your agents can call as tools. Connect once, use them in
          every thread. To use Handoff from your own AI client instead, see{" "}
          <Link
            className="text-primary underline-offset-3 hover:underline"
            to="/settings/mcp-server"
          >
            Connect AI clients
          </Link>
          .
        </>
      }
      title="MCPs"
      wide
    >
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <ToggleGroup
          aria-label="View"
          onValueChange={onTab}
          type="single"
          value={tab}
        >
          <ToggleGroupItem value="discover">Discover</ToggleGroupItem>
          <ToggleGroupItem value="connected">
            Connected{" "}
            <span className="text-fg-3 tabular-nums">
              {connectedAll.length}
            </span>
          </ToggleGroupItem>
        </ToggleGroup>
        <div className="relative min-w-0 flex-1 max-sm:order-last max-sm:basis-full sm:max-w-[320px]">
          <Icon
            aria-hidden="true"
            className="text-fg-4 absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
            icon={Search01Icon}
          />
          <Input
            aria-label="Search MCP servers"
            className="h-6.5 pl-[30px] text-sm"
            onChange={onQuery}
            placeholder="Search by name, tool or category"
            type="search"
            value={query}
          />
        </div>
        <span className="ml-auto max-sm:ml-0">
          <IntegrationFilterButton filters={filters} onChange={setFilters} />
        </span>
      </div>
      {listMode && tab === "discover" ? (
        <div className="mb-5">
          <CategoryChips
            counts={categoryCounts}
            onChange={setCategory}
            value={category}
          />
        </div>
      ) : null}

      <div className="scroll-mt-4" ref={resultsRef}>
        {hasChips ? (
          <div className="mb-4 flex flex-wrap items-center gap-1.5">
            {shelf ? (
              <FilterChip
                label="Showing"
                onRemove={clearShelf}
                value={shelfCopy[shelf].title}
              />
            ) : null}
            {collection ? (
              <FilterChip
                label="Collection"
                onRemove={clearCollection}
                value={collection.title}
              />
            ) : null}
            {category ? (
              <FilterChip
                label="Category"
                onRemove={clearCategory}
                value={categoryLabel[category]}
              />
            ) : null}
            <Button
              className="text-fg-3"
              onClick={clearAll}
              size="sm"
              variant="ghost"
            >
              Back to Discover
            </Button>
          </div>
        ) : null}
        {renderBody()}
      </div>

      <IntegrationSheet
        connecting={connect === true}
        integrationId={selectedId}
        onClose={closeSheet}
        onConnectChange={setConnecting}
      />
    </SettingsPage>
  );
}
