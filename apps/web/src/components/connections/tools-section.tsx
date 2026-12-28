import { Search01Icon } from "@hugeicons/core-free-icons";
import type { ChangeEvent } from "react";
import { useCallback, useMemo, useState } from "react";
import {
  ConnectionRow,
  ConnectionRows,
  ConnectionSection,
} from "#/components/connections/connection-list.tsx";
import { IntegrationSheet } from "#/components/integrations/integration-sheet.tsx";
import {
  IntegrationStatusBadge,
  IntegrationTile,
} from "#/components/integrations/integration-ui.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import type { IntegrationWithConnection } from "#/lib/integration-types.ts";
import { categoryLabel } from "#/lib/integration-types.ts";
import { useIntegrations } from "#/lib/integrations.ts";
import { useCan } from "#/lib/workspace.ts";

const TILE_SIZE = 32;
/** Suggestions under the connected tools, before search or "Show all". */
const SUGGESTED = 4;

const matches = (item: IntegrationWithConnection, needle: string): boolean =>
  [
    item.name,
    item.vendor,
    item.description,
    ...item.categories.map((category) => categoryLabel[category]),
  ]
    .join(" ")
    .toLowerCase()
    .includes(needle);

/** Everyday apps before developer tools in the suggestions. */
const DEV_CATEGORIES = new Set(["dev-tools", "observability", "cloud"]);
const devOnly = (item: IntegrationWithConnection): number =>
  item.categories.every((category) => DEV_CATEGORIES.has(category)) ? 1 : 0;

/** Connected first, then what can be connected, then what can't yet. */
const rank = (item: IntegrationWithConnection): number => {
  if (item.connection) {
    return 0;
  }
  return item.status === "coming-soon" ? 2 : 1;
};

const shownTools = (
  integrations: readonly IntegrationWithConnection[],
  needle: string,
  showAll: boolean
): IntegrationWithConnection[] => {
  if (needle) {
    return integrations
      .filter((item) => matches(item, needle))
      .sort((a, b) => rank(a) - rank(b));
  }
  if (showAll) {
    return [...integrations].sort(
      (a, b) => rank(a) - rank(b) || devOnly(a) - devOnly(b)
    );
  }
  return [
    ...integrations.filter((item) => item.connection),
    ...integrations
      .filter(
        (item) =>
          item.featured && item.status === "available" && !item.connection
      )
      .sort((a, b) => devOnly(a) - devOnly(b))
      .slice(0, SUGGESTED),
  ];
};

const ToolRow = ({
  canManage,
  item,
}: {
  canManage: boolean;
  item: IntegrationWithConnection;
}) => (
  <ConnectionRow
    connect={
      canManage && item.status === "available"
        ? {
            label: "Connect",
            name: item.name,
            search: { connect: true, mcp: item.id },
          }
        : undefined
    }
    icon={<IntegrationTile icon={item.icon} size={TILE_SIZE} />}
    meta={item.tagline}
    search={{ mcp: item.id }}
    status={<IntegrationStatusBadge integration={item} />}
    title={item.name}
  />
);

interface ToolsSectionProps {
  connecting: boolean;
  integrationId: string | undefined;
  onClose: () => void;
  onConnectChange: (connecting: boolean) => void;
}

export const ToolsSection = ({
  connecting,
  integrationId,
  onClose,
  onConnectChange,
}: ToolsSectionProps) => {
  const canManage = useCan("integration:manage");
  const integrations = useIntegrations();
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const onQuery = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
    []
  );
  const toggleAll = useCallback(() => setShowAll((current) => !current), []);
  const needle = query.trim().toLowerCase();
  const shown = useMemo(
    () => shownTools(integrations, needle, showAll),
    [integrations, needle, showAll]
  );
  return (
    <ConnectionSection
      action={
        <div className="relative w-full sm:w-[220px]">
          <Icon
            className="text-fg-4 absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
            icon={Search01Icon}
          />
          <Input
            aria-label="Search tools"
            className="h-7 pl-[30px] text-sm"
            onChange={onQuery}
            placeholder="Search tools"
            type="search"
            value={query}
          />
        </div>
      }
      description="Optional. Connect an app once and your agents can read and act in it: notes, tickets, customers, data."
      id="tools"
      title="Apps your agents can use"
    >
      {shown.length > 0 ? (
        <ConnectionRows label="Tools">
          {shown.map((item) => (
            <ToolRow canManage={canManage} item={item} key={item.id} />
          ))}
        </ConnectionRows>
      ) : (
        <p className="text-fg-2 rounded-xl border border-dashed px-3.5 py-3 text-sm">
          No tool matches “{query.trim()}”.
        </p>
      )}
      {needle ? null : (
        <Button
          aria-expanded={showAll}
          className="text-fg-3 mt-2"
          onClick={toggleAll}
          size="sm"
          variant="ghost"
        >
          {showAll ? "Show fewer" : `Show all ${integrations.length} tools`}
        </Button>
      )}
      <IntegrationSheet
        connecting={connecting}
        integrationId={integrationId}
        onClose={onClose}
        onConnectChange={onConnectChange}
      />
    </ConnectionSection>
  );
};
