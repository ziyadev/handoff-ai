import { cn } from "cn";
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  InfoIcon,
  SearchIcon,
} from "lucide-react";
import type { ChangeEvent, ReactNode } from "react";
import { useCallback, useDeferredValue, useId, useMemo, useState } from "react";
import { AccessTag } from "#/components/integrations/integration-ui.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import type {
  IntegrationTool,
  IntegrationToolList,
  IntegrationWithConnection,
} from "#/lib/integration-types.ts";
import { useIntegrationTools } from "#/lib/integrations.ts";

// Tools browser for an integration's published MCP tools: search, a
// read/write filter, collapsible groups and an optional per-tool switch (the
// connected panel). The list itself loads lazily via useIntegrationTools.

const COLLAPSED_LIMIT = 12;
/** Search and filters only earn their space on servers with this many tools. */
const TOOLBAR_MIN_TOOLS = 8;
const SKELETON_ROWS = ["a", "b", "c"];
const UNGROUPED = "Other";

type AccessFilter = "all" | "read" | "write";

const isAccessFilter = (value: string): value is AccessFilter =>
  value === "all" || value === "read" || value === "write";

const GROUP_SEPARATORS = /[_-]+/gu;
const CAMEL_CASE = /(?<lower>[a-z0-9])(?<upper>[A-Z])/gu;

/** `read_jira` → "Read jira", `aiGateway` → "Ai gateway"; titles stay as is. */
const groupLabel = (group: string) => {
  if (
    group.includes(" ") ||
    group.charAt(0) === group.charAt(0).toUpperCase()
  ) {
    return group;
  }
  const words = group
    .replace(CAMEL_CASE, "$<lower> $<upper>")
    .replace(GROUP_SEPARATORS, " ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const matchesTool = (
  tool: IntegrationTool,
  filter: AccessFilter,
  q: string
) => {
  if (filter === "read" && !tool.readOnly) {
    return false;
  }
  if (filter === "write" && tool.readOnly) {
    return false;
  }
  return (
    !q ||
    tool.name.toLowerCase().includes(q) ||
    tool.description.toLowerCase().includes(q)
  );
};

interface ToolGroup {
  name: string;
  tools: IntegrationTool[];
}

const groupTools = (tools: readonly IntegrationTool[]): ToolGroup[] => {
  const groups = new Map<string, IntegrationTool[]>();
  for (const tool of tools) {
    const key = tool.group ?? UNGROUPED;
    const list = groups.get(key);
    if (list) {
      list.push(tool);
    } else {
      groups.set(key, [tool]);
    }
  }
  return [...groups].map(([name, list]) => ({ name, tools: list }));
};

export interface ToolToggles {
  disabledTools: readonly string[];
  editable: boolean;
  onToggle: (tools: readonly string[], enabled: boolean) => void;
}

// ---- Rows ----------------------------------------------------------------------

const ToolRow = ({
  tool,
  toggles,
}: {
  tool: IntegrationTool;
  toggles?: ToolToggles;
}) => {
  const id = useId();
  const descriptionId = useId();
  const enabled = toggles ? !toggles.disabledTools.includes(tool.name) : true;
  const onToggle = toggles?.onToggle;
  const toggle = useCallback(
    (next: boolean) => onToggle?.([tool.name], next),
    [onToggle, tool.name]
  );
  const name = (
    <span
      className={cn(
        "min-w-0 truncate font-mono text-[12px] tracking-[-0.01em]",
        enabled ? "text-foreground" : "text-fg-3"
      )}
    >
      {tool.name}
    </span>
  );
  return (
    <li className="border-divider hover:bg-surface-2 flex min-h-10 items-center gap-3 border-t px-3.5 py-2 transition-colors first:border-t-0">
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          {toggles ? (
            <label className="flex min-w-0" htmlFor={id}>
              {name}
            </label>
          ) : (
            name
          )}
          <AccessTag
            inferred={tool.readOnlySource === "inferred"}
            readOnly={tool.readOnly}
          />
        </div>
        {tool.description ? (
          <p
            className="text-fg-2 mt-0.5 line-clamp-2 text-xs leading-[1.45]"
            id={descriptionId}
          >
            {tool.description}
          </p>
        ) : null}
      </div>
      {toggles ? (
        <Switch
          aria-describedby={tool.description ? descriptionId : undefined}
          checked={enabled}
          disabled={!toggles.editable}
          id={id}
          onCheckedChange={toggle}
        />
      ) : null}
    </li>
  );
};

const GroupHeader = ({
  group,
  count,
  open,
  onToggle,
}: {
  count: number;
  group: string;
  onToggle: (group: string) => void;
  open: boolean;
}) => {
  const toggle = useCallback(() => onToggle(group), [group, onToggle]);
  return (
    <li className="border-divider border-t first:border-t-0">
      <button
        aria-expanded={open}
        className="bg-sunken text-fg-2 hover:text-foreground flex h-8 w-full items-center gap-1.5 px-3.5 text-left text-xs font-semibold outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
        onClick={toggle}
        type="button"
      >
        <ChevronRightIcon
          aria-hidden="true"
          className={cn(
            "text-fg-3 size-3.5 transition-transform",
            open && "rotate-90"
          )}
        />
        <span className="truncate">{groupLabel(group)}</span>
        <span className="text-fg-3 font-medium tabular-nums">{count}</span>
      </button>
    </li>
  );
};

// ---- List ----------------------------------------------------------------------

interface VisibleRows {
  hidden: number;
  items: ReactNode[];
}

/** Walks the groups in order, stopping once `limit` tool rows are out. */
const buildRows = ({
  groups,
  grouped,
  closed,
  limit,
  onToggleGroup,
  toggles,
}: {
  closed: ReadonlySet<string>;
  grouped: boolean;
  groups: ToolGroup[];
  limit: number;
  onToggleGroup: (group: string) => void;
  toggles?: ToolToggles;
}): VisibleRows => {
  const items: ReactNode[] = [];
  let shown = 0;
  let hidden = 0;
  for (const group of groups) {
    const open = !(grouped && closed.has(group.name));
    const budget = Math.max(0, limit - shown);
    if (grouped && (budget > 0 || !open)) {
      items.push(
        <GroupHeader
          count={group.tools.length}
          group={group.name}
          key={`group:${group.name}`}
          onToggle={onToggleGroup}
          open={open}
        />
      );
    }
    if (!open) {
      continue;
    }
    for (const tool of group.tools.slice(0, budget)) {
      items.push(<ToolRow key={tool.name} toggles={toggles} tool={tool} />);
    }
    shown += Math.min(budget, group.tools.length);
    hidden += Math.max(0, group.tools.length - budget);
  }
  return { items, hidden };
};

const ShowAllButton = ({
  expanded,
  total,
  onClick,
}: {
  expanded: boolean;
  onClick: () => void;
  total: number;
}) => (
  <button
    aria-expanded={expanded}
    className="text-fg-2 hover:text-foreground hover:bg-surface-2 border-divider flex h-8 w-full items-center gap-1.5 border-t px-3.5 text-left text-xs font-medium transition-colors outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
    onClick={onClick}
    type="button"
  >
    <ChevronDownIcon
      aria-hidden="true"
      className={cn("size-3.5 transition-transform", expanded && "rotate-180")}
    />
    {expanded ? "Show fewer" : `Show all ${total}`}
  </button>
);

const ToolsExplorer = ({
  list,
  toggles,
  framed,
}: {
  /** Bordered panel (detail sheet) vs. flush inside the connected panel. */
  framed: boolean;
  list: IntegrationToolList;
  toggles?: ToolToggles;
}) => {
  const searchId = useId();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<AccessFilter>("all");
  const [expanded, setExpanded] = useState(false);
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const deferredQuery = useDeferredValue(query);
  const q = deferredQuery.trim().toLowerCase();

  const readCount = list.tools.filter((tool) => tool.readOnly).length;
  const writeCount = list.tools.length - readCount;
  const showToolbar = list.tools.length >= TOOLBAR_MIN_TOOLS;

  const matches = useMemo(
    () => list.tools.filter((tool) => matchesTool(tool, filter, q)),
    [list.tools, filter, q]
  );
  const groups = useMemo(() => groupTools(matches), [matches]);
  const grouped = useMemo(
    () => new Set(list.tools.map((tool) => tool.group)).size > 1,
    [list.tools]
  );

  const onToggleGroup = useCallback((group: string) => {
    setClosed((current) => {
      const next = new Set(current);
      if (next.has(group)) {
        next.delete(group);
      } else {
        next.add(group);
      }
      return next;
    });
  }, []);
  const onFilter = useCallback((value: string) => {
    if (isAccessFilter(value)) {
      setFilter(value);
    }
  }, []);
  const toggleExpanded = useCallback(() => setExpanded((value) => !value), []);
  const onQuery = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
    []
  );

  const { items, hidden } = buildRows({
    groups,
    grouped,
    closed,
    limit: expanded ? Number.POSITIVE_INFINITY : COLLAPSED_LIMIT,
    onToggleGroup,
    toggles,
  });

  return (
    <div className="flex flex-col">
      {showToolbar ? (
        <div
          className={cn(
            "flex flex-wrap items-center gap-2",
            framed ? "mb-2" : "border-divider border-t px-3.5 py-2"
          )}
        >
          <div className="relative min-w-[160px] flex-1">
            <label className="sr-only" htmlFor={searchId}>
              Search tools
            </label>
            <SearchIcon
              aria-hidden="true"
              className="text-fg-4 pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2"
            />
            <input
              className="border-input bg-sunken placeholder:text-fg-3 focus-visible:border-ring h-6.5 w-full rounded-md border pr-2 pl-[26px] text-sm outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
              id={searchId}
              onChange={onQuery}
              placeholder={`Search ${list.tools.length} tools`}
              type="search"
              value={query}
            />
          </div>
          <ToggleGroup
            aria-label="Filter tools by access"
            onValueChange={onFilter}
            type="single"
            value={filter}
          >
            <ToggleGroupItem value="all">
              All{" "}
              <span className="text-fg-3 tabular-nums">
                {list.tools.length}
              </span>
            </ToggleGroupItem>
            <ToggleGroupItem value="read">
              Read-only{" "}
              <span className="text-fg-3 tabular-nums">{readCount}</span>
            </ToggleGroupItem>
            <ToggleGroupItem value="write">
              Write <span className="text-fg-3 tabular-nums">{writeCount}</span>
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      ) : null}
      <div
        className={cn(
          framed ? "bg-card overflow-hidden rounded-xl border" : "border-t"
        )}
      >
        {matches.length === 0 ? (
          <p className="text-fg-3 px-3.5 py-6 text-center text-sm">
            {q ? `No tools match “${deferredQuery.trim()}”.` : "No tools here."}
          </p>
        ) : (
          <ul aria-label="Tools">{items}</ul>
        )}
        {hidden > 0 || expanded ? (
          <ShowAllButton
            expanded={expanded}
            onClick={toggleExpanded}
            total={matches.length}
          />
        ) : null}
      </div>
    </div>
  );
};

// ---- States --------------------------------------------------------------------

const ToolsSkeleton = ({ framed }: { framed: boolean }) => (
  <div
    aria-busy="true"
    aria-label="Loading tools"
    className={cn(framed ? "rounded-xl border" : "border-t")}
    role="status"
  >
    {SKELETON_ROWS.map((row) => (
      <div
        className="border-divider flex min-h-10 flex-col justify-center gap-1.5 border-t px-3.5 py-2 first:border-t-0"
        key={row}
      >
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-2.5 w-64 max-w-full" />
      </div>
    ))}
  </div>
);

const ToolsMessage = ({
  framed,
  children,
}: {
  children: ReactNode;
  framed: boolean;
}) => (
  <p
    className={cn(
      "text-fg-2 px-3.5 py-5 text-center text-sm leading-[1.5]",
      framed ? "bg-sunken rounded-xl border border-dashed" : "border-t"
    )}
  >
    {children}
  </p>
);

const UNPUBLISHED_MESSAGE =
  "This server doesn't publish a fixed tool list — tools are discovered after you connect.";

/** Caveat from the research plus a hint about inferred read/write tags. */
const ToolsCaveat = ({
  list,
  className,
}: {
  className?: string;
  list: IntegrationToolList;
}) => {
  const inferred = list.tools.filter(
    (tool) => tool.readOnlySource === "inferred"
  ).length;
  if (!list.caveat && inferred === 0) {
    return null;
  }
  const inferredNote =
    inferred === list.tools.length
      ? "Read/Write tags are inferred from the docs."
      : "Dotted tags are inferred from the docs.";
  return (
    <p
      className={cn(
        "text-fg-3 flex items-start gap-1.5 text-xs leading-[1.45]",
        className
      )}
    >
      <InfoIcon aria-hidden="true" className="mt-px size-3.5 shrink-0" />
      <span>
        {list.caveat ? `${list.caveat} ` : ""}
        {inferred > 0 ? inferredNote : null}
      </span>
    </p>
  );
};

/** "Source ↗": where the tool list was read from. */
export const ToolsSourceLink = ({
  integrationId,
  className,
}: {
  className?: string;
  integrationId: string;
}) => {
  const { data: list } = useIntegrationTools(integrationId);
  if (!list?.sourceUrl) {
    return null;
  }
  return (
    <a
      className={cn(
        "text-fg-3 hover:text-foreground inline-flex items-center gap-0.5 text-xs underline-offset-3 hover:underline",
        className
      )}
      href={list.sourceUrl}
      rel="noopener noreferrer"
      target="_blank"
      title={`Tool list checked ${list.lastVerified}`}
    >
      Source
      <ArrowUpRightIcon aria-hidden="true" className="size-3" />
    </a>
  );
};

// ---- Public components -----------------------------------------------------------

/** "Tools 75 · 50 read-only  Source ↗" section for the detail sheet. */
export const IntegrationToolsSection = ({
  integration,
}: {
  integration: IntegrationWithConnection;
}) => {
  const { data: list, status } = useIntegrationTools(integration.id);
  const published = list?.published ?? integration.toolCount !== null;
  const renderBody = () => {
    if (status === "pending") {
      return <ToolsSkeleton framed />;
    }
    if (status === "error") {
      return <ToolsMessage framed>Couldn't load the tool list.</ToolsMessage>;
    }
    if (!list?.published) {
      return <ToolsMessage framed>{UNPUBLISHED_MESSAGE}</ToolsMessage>;
    }
    return (
      <>
        <ToolsCaveat className="mb-2.5" list={list} />
        <ToolsExplorer framed list={list} />
      </>
    );
  };
  return (
    <section className="mt-[26px]">
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="text-base font-semibold">Tools</h3>
        {published && integration.toolCount !== null ? (
          <span className="text-fg-3 text-xs tabular-nums">
            {integration.toolCount} · {integration.readOnlyCount} read-only
          </span>
        ) : null}
        <ToolsSourceLink className="ml-auto" integrationId={integration.id} />
      </div>
      {renderBody()}
    </section>
  );
};

/** The connected panel's per-tool switches, with the same search and groups. */
export const IntegrationToolToggles = ({
  integration,
  toggles,
}: {
  integration: IntegrationWithConnection;
  toggles: ToolToggles;
}) => {
  const { data: list, status } = useIntegrationTools(integration.id);
  if (status === "pending") {
    return <ToolsSkeleton framed={false} />;
  }
  if (status === "error") {
    return (
      <ToolsMessage framed={false}>Couldn't load the tool list.</ToolsMessage>
    );
  }
  if (!list?.published) {
    return <ToolsMessage framed={false}>{UNPUBLISHED_MESSAGE}</ToolsMessage>;
  }
  return (
    <>
      <ToolsCaveat className="px-3.5 pb-2" list={list} />
      <ToolsExplorer framed={false} list={list} toggles={toggles} />
    </>
  );
};

/** Every tool name for "All on / All off" (resolves from the cached list). */
export const useToolNames = (integrationId: string) => {
  const { data } = useIntegrationTools(integrationId);
  return useMemo(() => data?.tools.map((tool) => tool.name) ?? [], [data]);
};
