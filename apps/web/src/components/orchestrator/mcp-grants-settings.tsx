import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { commandToolNote } from "@handoff/backend/convex/mcpCommandTools";
import {
  grantedTools,
  HANDOFF_GRANT_ID,
} from "@handoff/backend/convex/mcpGrants";
import {
  GitMergeIcon,
  Search01Icon,
  WorkflowCircle03Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ChangeEvent, ReactNode } from "react";
import { useCallback, useId, useMemo, useState } from "react";
import {
  AccessTag,
  IntegrationTile,
} from "#/components/integrations/integration-ui.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import { IS_DESKTOP, RELOAD_TO_RETRY } from "#/lib/desktop.ts";
import type {
  HandoffCatalogTool,
  HandoffGrant,
  McpAccess,
  McpGrant,
  WorkspaceMcp,
} from "#/lib/orchestrator-mcp.ts";
import {
  ACCESS_OPTIONS,
  effectiveGrants,
  handoffGrantOf,
  useHandoffCatalog,
  useWorkspaceMcps,
  withAccess,
  withHandoffAccess,
} from "#/lib/orchestrator-mcp.ts";

// "Tools & MCPs" on an orchestrator's config page: per workspace MCP
// connection, how far this orchestrator may use it (Off / Read only /
// Read & write / Custom tool list). Edits go into the page draft
// (use-orchestrator-draft.ts) and save with everything else. Tools turned off
// on the Connections page stay off here (the workspace is the ceiling).

const SKELETON_ROWS = ["a", "b"];
const SEARCH_MIN_TOOLS = 8;

interface ServerTool {
  description?: string;
  name: string;
  readOnly?: boolean;
  title?: string;
}

const EMPTY_TOOLS: readonly ServerTool[] = [];

const useServerTools = (connectionId: string) => {
  const { data } = useQuery(
    convexQuery(api.integrationTools.tools, {
      connectionId: connectionId as Id<"integrationConnections">,
    })
  );
  // `null` = connected but the server's list wasn't read yet.
  return { tools: data?.tools ?? EMPTY_TOOLS, loading: data === undefined };
};

const ToolRow = ({
  tool,
  checked,
  disabledHere,
  integrationId,
  readOnly,
  onToggle,
}: {
  checked: boolean;
  disabledHere: boolean;
  integrationId: string;
  onToggle: (name: string, on: boolean) => void;
  readOnly: boolean;
  tool: ServerTool;
}) => {
  const id = useId();
  const onChecked = useCallback(
    (value: boolean | "indeterminate") => onToggle(tool.name, value === true),
    [onToggle, tool.name]
  );
  return (
    <li className="border-divider flex items-start gap-2.5 border-b px-3 py-2 last:border-b-0">
      <Checkbox
        checked={checked && !disabledHere}
        className="mt-0.5"
        disabled={readOnly || disabledHere}
        id={id}
        onCheckedChange={onChecked}
      />
      <div className="min-w-0 flex-1">
        <label
          className={cn(
            "flex items-center gap-1.5 font-mono text-[13px]",
            disabledHere ? "text-fg-3" : "text-foreground"
          )}
          htmlFor={id}
        >
          <span className="truncate">{tool.name}</span>
          <AccessTag readOnly={tool.readOnly === true} />
        </label>
        {disabledHere ? (
          <p className="text-fg-3 text-xs">
            Disabled for the workspace on the{" "}
            <Link
              className="text-brand underline-offset-3 hover:underline"
              search={{ mcp: integrationId }}
              to="/settings/connections"
            >
              Connections page
            </Link>
          </p>
        ) : (
          <p className="text-fg-3 truncate text-xs">
            {tool.description ?? tool.title ?? ""}
          </p>
        )}
      </div>
    </li>
  );
};

const CustomTools = ({
  mcp,
  tools,
  selected,
  readOnly,
  onChange,
}: {
  mcp: WorkspaceMcp;
  onChange: (tools: string[]) => void;
  readOnly: boolean;
  selected: readonly string[];
  tools: readonly ServerTool[];
}) => {
  const [query, setQuery] = useState("");
  const onQuery = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
    []
  );
  const disabled = useMemo(
    () => new Set(mcp.connection.disabledTools),
    [mcp.connection.disabledTools]
  );
  const chosen = useMemo(() => new Set(selected), [selected]);
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matches = needle
      ? tools.filter(
          (tool) =>
            tool.name.toLowerCase().includes(needle) ||
            (tool.description ?? "").toLowerCase().includes(needle)
        )
      : [...tools];
    // Workspace-disabled tools sink to the bottom.
    return matches.sort(
      (a, b) => Number(disabled.has(a.name)) - Number(disabled.has(b.name))
    );
  }, [disabled, query, tools]);
  const onToggle = useCallback(
    (name: string, on: boolean) => {
      const next = selected.filter((item) => item !== name);
      onChange(on ? [...next, name] : next);
    },
    [onChange, selected]
  );
  const usable = selected.filter((name) => !disabled.has(name)).length;
  return (
    <div className="mt-3 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {tools.length >= SEARCH_MIN_TOOLS ? (
          <div className="relative min-w-0 flex-1 basis-[200px] sm:max-w-[280px]">
            <Icon
              aria-hidden="true"
              className="text-fg-4 absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
              icon={Search01Icon}
            />
            <Input
              aria-label={`Search ${mcp.definition.name} tools`}
              className="pl-[30px]"
              onChange={onQuery}
              placeholder="Search tools"
              value={query}
            />
          </div>
        ) : null}
        <span className="text-fg-3 text-xs tabular-nums">
          {usable} of {tools.filter((tool) => !disabled.has(tool.name)).length}{" "}
          selected
        </span>
      </div>
      {visible.length === 0 ? (
        <p className="text-fg-3 text-sm">No tools match.</p>
      ) : (
        <ul
          aria-label={`${mcp.definition.name} tools`}
          className="max-h-[300px] overflow-y-auto rounded-md border"
        >
          {visible.map((tool) => (
            <ToolRow
              checked={chosen.has(tool.name)}
              disabledHere={disabled.has(tool.name)}
              integrationId={mcp.definition.id}
              key={tool.name}
              onToggle={onToggle}
              readOnly={readOnly}
              tool={tool}
            />
          ))}
        </ul>
      )}
    </div>
  );
};

const McpRow = ({
  mcp,
  grant,
  readOnly,
  onAccess,
}: {
  grant: McpGrant | undefined;
  mcp: WorkspaceMcp;
  onAccess: (
    integrationId: string,
    access: McpAccess,
    tools?: readonly string[]
  ) => void;
  readOnly: boolean;
}) => {
  const { connection, definition } = mcp;
  const { tools, loading } = useServerTools(connection.id);
  const access: McpAccess = grant?.mode ?? "off";
  const expired = connection.health === "auth-expired";
  const available = useMemo(
    () =>
      grant
        ? grantedTools(grant, {
            integrationId: definition.id,
            disabledTools: connection.disabledTools,
            tools,
          }).length
        : 0,
    [connection.disabledTools, definition.id, grant, tools]
  );
  const onValue = useCallback(
    (value: string) => {
      if (!value) {
        return;
      }
      const next = value as McpAccess;
      // Custom starts from what the current mode allows.
      const seed =
        next === "custom" && grant && grant.mode !== "custom"
          ? grantedTools(grant, {
              integrationId: definition.id,
              disabledTools: connection.disabledTools,
              tools,
            }).map((tool) => tool.name)
          : grant?.tools;
      onAccess(definition.id, next, seed);
    },
    [connection.disabledTools, definition.id, grant, onAccess, tools]
  );
  const onTools = useCallback(
    (names: string[]) => onAccess(definition.id, "custom", names),
    [definition.id, onAccess]
  );
  const enabledCount = tools.filter(
    (tool) => !connection.disabledTools.includes(tool.name)
  ).length;
  const note = commandToolNote(definition.id);
  let summary = `${enabledCount} tools on`;
  if (loading) {
    summary = "Loading tools…";
  } else if (access !== "off") {
    summary = `${available} of ${enabledCount} tools`;
  }
  return (
    <li className="border-divider border-b px-3.5 py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <IntegrationTile icon={definition.icon} size={28} />
        <div className="min-w-0 flex-1 basis-[160px]">
          <p className="truncate text-base font-semibold">{definition.name}</p>
          <p className="text-fg-3 flex items-center gap-1.5 text-xs">
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 rounded-full",
                expired ? "bg-amber" : "bg-green"
              )}
            />
            <span className={expired ? "text-amber" : undefined}>
              {expired ? "Auth expired" : "Healthy"}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{summary}</span>
          </p>
        </div>
        <ToggleGroup
          aria-label={`${definition.name} access`}
          disabled={readOnly}
          onValueChange={onValue}
          type="single"
          value={access}
        >
          {ACCESS_OPTIONS.map((option) => (
            <ToggleGroupItem key={option.value} value={option.value}>
              {option.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {note ? <p className="text-fg-3 mt-2 text-xs">{note}</p> : null}
      {access === "custom" ? (
        <CustomTools
          mcp={mcp}
          onChange={onTools}
          readOnly={readOnly}
          selected={grant?.tools ?? []}
          tools={tools}
        />
      ) : null}
    </li>
  );
};

const HANDOFF_AREAS_TEXT =
  "Roles, repository access, orchestrators, routing rules, signal sources, threads and MCP settings.";

const HandoffTools = ({
  tools,
  selected,
  readOnly,
  onChange,
}: {
  onChange: (tools: string[]) => void;
  readOnly: boolean;
  selected: readonly string[];
  tools: readonly HandoffCatalogTool[];
}) => {
  const chosen = useMemo(() => new Set(selected), [selected]);
  const onToggle = useCallback(
    (name: string, on: boolean) => {
      const next = selected.filter((item) => item !== name);
      onChange(on ? [...next, name] : next);
    },
    [onChange, selected]
  );
  return (
    <div className="mt-3 flex flex-col gap-2">
      <span className="text-fg-3 text-xs tabular-nums">
        {selected.length} of {tools.length} selected
      </span>
      <ul
        aria-label="Handoff workspace tools"
        className="max-h-[300px] overflow-y-auto rounded-md border"
      >
        {tools.map((tool) => (
          <ToolRow
            checked={chosen.has(tool.name)}
            disabledHere={false}
            integrationId={HANDOFF_GRANT_ID}
            key={tool.name}
            onToggle={onToggle}
            readOnly={readOnly}
            tool={{
              name: tool.name,
              description: tool.title,
              readOnly: tool.kind === "read",
            }}
          />
        ))}
      </ul>
    </div>
  );
};

/** The built-in "Handoff workspace" grant: the workspace tools behind handoff_call. */
const HandoffRow = ({
  grant,
  readOnly,
  onAccess,
}: {
  grant: HandoffGrant;
  onAccess: (access: McpAccess, tools?: readonly string[]) => void;
  readOnly: boolean;
}) => {
  const { tools, isPending } = useHandoffCatalog();
  const access: McpAccess = grant.mode;
  const allowed = useMemo(
    () =>
      tools.filter((tool) => {
        if (access === "write") {
          return true;
        }
        if (access === "read") {
          return tool.kind === "read";
        }
        return access === "custom" && grant.tools.includes(tool.name);
      }),
    [access, grant.tools, tools]
  );
  const onValue = useCallback(
    (value: string) => {
      if (!value) {
        return;
      }
      const next = value as McpAccess;
      // Custom starts from what the current mode allows.
      onAccess(
        next,
        next === "custom" && access !== "custom"
          ? allowed.map((tool) => tool.name)
          : grant.tools
      );
    },
    [access, allowed, grant.tools, onAccess]
  );
  const onTools = useCallback(
    (names: string[]) => onAccess("custom", names),
    [onAccess]
  );
  const summary = isPending
    ? "Loading tools…"
    : `${allowed.length} of ${tools.length} tools`;
  return (
    <li className="border-divider border-b px-3.5 py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span
          aria-hidden="true"
          className="bg-surface-2 text-fg-2 grid size-7 shrink-0 place-items-center rounded-md border"
        >
          <Icon className="size-3.5" icon={WorkflowCircle03Icon} />
        </span>
        <div className="min-w-0 flex-1 basis-[160px]">
          <p className="truncate text-base font-semibold">Handoff workspace</p>
          <p className="text-fg-3 text-xs">
            <span className="tabular-nums">{summary}</span>
            <span aria-hidden="true"> · </span>
            Built in
          </p>
        </div>
        <ToggleGroup
          aria-label="Handoff workspace access"
          disabled={readOnly}
          onValueChange={onValue}
          type="single"
          value={access}
        >
          {ACCESS_OPTIONS.map((option) => (
            <ToggleGroupItem key={option.value} value={option.value}>
              {option.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <p className="text-fg-3 mt-2 text-xs">
        {HANDOFF_AREAS_TEXT} Changes always show a before/after and wait for
        someone with the right permission to approve, unless the thread runs in
        Never ask mode (deletions and privilege changes always ask).
      </p>
      {access === "custom" ? (
        <HandoffTools
          onChange={onTools}
          readOnly={readOnly}
          selected={grant.tools}
          tools={tools}
        />
      ) : null}
    </li>
  );
};

const MergeNote = () => (
  <div className="flex items-start gap-2.5 rounded-xl border px-3.5 py-3">
    <Icon
      aria-hidden="true"
      className="text-fg-3 mt-0.5 size-3.5 shrink-0"
      icon={GitMergeIcon}
    />
    <p className="text-fg-2 text-sm">
      {IS_DESKTOP
        ? "Handoff can also merge a worker's branch into your git folder once the change is verified. Plain folders have no branches: workers change them directly."
        : "Handoff can also merge a worker's pull request once it's ready for review and CI passes."}{" "}
      Every merge needs someone to approve it on the thread first, unless the
      thread runs in Never ask mode.
    </p>
  </div>
);

const WriteHint = () => (
  <p className="text-fg-3 text-xs">
    Read tools run right away. Write tools ask for approval on the thread unless
    the thread runs in Never ask mode, and each write shows up in the timeline.
  </p>
);

export const McpGrantsSettings = ({
  grants,
  isLead,
  readOnly,
  onChange,
}: {
  grants: McpGrant[] | undefined;
  isLead: boolean;
  onChange: (grants: McpGrant[] | undefined) => void;
  readOnly: boolean;
}) => {
  const { mcps, isPending, isError } = useWorkspaceMcps();
  const current = useMemo(
    () => effectiveGrants(grants, isLead, mcps),
    [grants, isLead, mcps]
  );
  const onAccess = useCallback(
    (integrationId: string, access: McpAccess, tools?: readonly string[]) =>
      onChange(withAccess(current, integrationId, access, tools)),
    [current, onChange]
  );
  const onReset = useCallback(() => onChange(undefined), [onChange]);
  const handoffGrant = useMemo(
    () => handoffGrantOf(grants, isLead),
    [grants, isLead]
  );
  const onHandoffAccess = useCallback(
    (access: McpAccess, tools?: readonly string[]) =>
      onChange(withHandoffAccess(current, access, tools)),
    [current, onChange]
  );
  const handoffList = (
    <ul
      aria-label="Handoff workspace"
      className="bg-card overflow-hidden rounded-xl border"
    >
      <HandoffRow
        grant={handoffGrant}
        onAccess={onHandoffAccess}
        readOnly={readOnly}
      />
    </ul>
  );

  let body: ReactNode;
  if (isPending) {
    body = (
      <div className="flex flex-col gap-2">
        {SKELETON_ROWS.map((key) => (
          <Skeleton className="h-14 rounded-xl" key={key} />
        ))}
      </div>
    );
  } else if (isError) {
    body = (
      <p className="text-fg-2 rounded-xl border px-3.5 py-3 text-sm">
        Couldn't load the workspace MCPs. {RELOAD_TO_RETRY}
      </p>
    );
  } else if (mcps.length === 0) {
    body = (
      <p className="text-fg-2 rounded-xl border px-3.5 py-3 text-sm">
        No workspace MCPs yet.{" "}
        <Link
          className="text-brand underline-offset-3 hover:underline"
          hash="tools"
          to="/settings/connections"
        >
          Connect one
        </Link>{" "}
        to let orchestrators look things up in your tools.
      </p>
    );
  } else {
    body = (
      <ul
        aria-label="Workspace MCPs"
        className="bg-card overflow-hidden rounded-xl border"
      >
        {mcps.map((mcp) => (
          <McpRow
            grant={current.find(
              (grant) => grant.integrationId === mcp.definition.id
            )}
            key={mcp.connection.id}
            mcp={mcp}
            onAccess={onAccess}
            readOnly={readOnly}
          />
        ))}
      </ul>
    );
  }

  const usingDefault = grants === undefined;
  return (
    <div className="flex flex-col gap-3">
      {handoffList}
      {body}
      {mcps.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <div className="min-w-0 flex-1 basis-[240px]">
            <WriteHint />
          </div>
          {usingDefault || readOnly ? null : (
            <Button onClick={onReset} size="sm" variant="ghost">
              {isLead ? "Reset to read only on all" : "Reset to none"}
            </Button>
          )}
        </div>
      ) : null}
      {isLead ? <MergeNote /> : null}
    </div>
  );
};
