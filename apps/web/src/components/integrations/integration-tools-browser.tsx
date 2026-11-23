import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  InformationCircleIcon,
  LinkSquare02Icon,
  ReloadIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ChangeEvent, ReactNode } from "react";
import { useCallback, useDeferredValue, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { AccessTag } from "#/components/integrations/integration-ui.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import type {
  IntegrationTool,
  IntegrationToolList,
  IntegrationWithConnection,
} from "#/lib/integration-types.ts";
import { useIntegrationClient, useToolList } from "#/lib/integrations.ts";

// Tools browser for an integration's published MCP tools: search, a
// read/write filter, collapsible groups and an optional per-tool switch (the
// connected panel). Connected integrations show the server's real tools
// (cached in Convex); others the catalog's published list (useToolList).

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
        <Icon
          className={cn(
            "text-fg-3 size-3.5 transition-transform",
            open && "rotate-90"
          )}
          icon={ArrowRight01Icon}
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
    <Icon
      className={cn("size-3.5 transition-transform", expanded && "rotate-180")}
      icon={ArrowDown01Icon}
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
            <Icon
              className="text-fg-4 pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2"
              icon={Search01Icon}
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
      <Icon className="mt-px size-3.5 shrink-0" icon={InformationCircleIcon} />
      <span>
        {list.caveat ? `${list.caveat} ` : ""}
        {inferred > 0 ? inferredNote : null}
      </span>
    </p>
  );
};

/** "Source ↗": where the catalog's tool list was read from (not for live lists). */
export const ToolsSourceLink = ({
  integration,
  className,
}: {
  className?: string;
  integration: IntegrationWithConnection;
}) => {
  const state = useToolList(integration);
  const list = state.status === "ready" ? state.list : null;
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
      <Icon className="size-3" icon={LinkSquare02Icon} />
    </a>
  );
};

/** Connected, but the server's tools haven't been read yet. */
const ToolsDiscovering = ({
  connectionId,
  canRefresh,
  error,
  framed,
  name,
}: {
  canRefresh: boolean;
  connectionId: string;
  /** Why the last discovery failed; shown instead of the spinner. */
  error?: string;
  framed: boolean;
  name: string;
}) => {
  const client = useIntegrationClient();
  const [pending, setPending] = useState(false);
  const checkNow = useCallback(async () => {
    setPending(true);
    try {
      await client.refreshTools(connectionId);
    } catch (caught) {
      toast.error(
        caught instanceof Error ? caught.message : "Couldn't read the tools."
      );
    } finally {
      setPending(false);
    }
  }, [client, connectionId]);
  return (
    <div
      className={cn(
        "text-fg-2 flex flex-col items-center gap-2.5 px-3.5 py-5 text-center text-sm leading-[1.5]",
        framed ? "bg-sunken rounded-xl border border-dashed" : "border-t"
      )}
      role="status"
    >
      {error ? (
        <p className="text-red max-w-[380px]">
          Couldn't read the tools {name} exposes: {error}
        </p>
      ) : (
        <p className="flex items-center gap-2">
          <Spinner className="text-fg-3" />
          Reading the tools {name} exposes…
        </p>
      )}
      {canRefresh ? (
        <Button
          disabled={pending}
          onClick={checkNow}
          size="sm"
          variant="secondary"
        >
          <Icon icon={ReloadIcon} />
          {pending ? "Checking…" : "Check now"}
        </Button>
      ) : null}
    </div>
  );
};

/** Loading, error, discovering and unpublished states around the explorer. */
const ToolListBody = ({
  integration,
  framed,
  toggles,
}: {
  framed: boolean;
  integration: IntegrationWithConnection;
  toggles?: ToolToggles;
}) => {
  const state = useToolList(integration);
  if (state.status === "pending") {
    return <ToolsSkeleton framed={framed} />;
  }
  if (state.status === "error") {
    return (
      <ToolsMessage framed={framed}>Couldn't load the tool list.</ToolsMessage>
    );
  }
  if (state.status === "discovering") {
    return (
      <ToolsDiscovering
        canRefresh={integration.connection?.canEdit ?? false}
        connectionId={state.connectionId}
        error={integration.connection?.toolsError}
        framed={framed}
        name={integration.name}
      />
    );
  }
  const { list } = state;
  if (!list?.published) {
    return <ToolsMessage framed={framed}>{UNPUBLISHED_MESSAGE}</ToolsMessage>;
  }
  if (list.tools.length === 0) {
    return (
      <ToolsMessage framed={framed}>
        {integration.name} doesn't list any tools for this account.
      </ToolsMessage>
    );
  }
  return (
    <>
      <ToolsCaveat className={framed ? "mb-2.5" : "px-3.5 pb-2"} list={list} />
      <ToolsExplorer framed={framed} list={list} toggles={toggles} />
    </>
  );
};

// ---- Public components -----------------------------------------------------------

/** "Tools 75 · 50 read-only  Source ↗" section for the detail sheet. */
export const IntegrationToolsSection = ({
  integration,
}: {
  integration: IntegrationWithConnection;
}) => {
  const state = useToolList(integration);
  const list = state.status === "ready" ? state.list : null;
  const total = list?.published ? list.tools.length : null;
  const readOnly = list?.tools.filter((tool) => tool.readOnly).length ?? 0;
  return (
    <section className="mt-[26px]">
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="text-base font-semibold">Tools</h3>
        {total === null ? null : (
          <span className="text-fg-3 text-xs tabular-nums">
            {total} · {readOnly} read-only
          </span>
        )}
        {state.status === "ready" && state.live ? (
          <span className="text-fg-3 text-xs">
            · from your connection, checked {list?.lastVerified}
          </span>
        ) : null}
        <ToolsSourceLink className="ml-auto" integration={integration} />
      </div>
      <ToolListBody framed integration={integration} />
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
}) => (
  <ToolListBody framed={false} integration={integration} toggles={toggles} />
);

/** Every tool name for "All on / All off" (the live list when connected). */
export const useToolNames = (integration: IntegrationWithConnection) => {
  const state = useToolList(integration);
  const list = state.status === "ready" ? state.list : null;
  return useMemo(() => list?.tools.map((tool) => tool.name) ?? [], [list]);
};
