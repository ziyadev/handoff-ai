import { Alert02Icon, ReloadIcon } from "@hugeicons/core-free-icons";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import { formatDate } from "#/components/harnesses/harness-ui.tsx";
import type { ToolToggles } from "#/components/integrations/integration-tools-browser.tsx";
import {
  IntegrationToolToggles,
  ToolsSourceLink,
  useToolNames,
} from "#/components/integrations/integration-tools-browser.tsx";
import { authIcon } from "#/components/integrations/integration-ui.tsx";
import { ConfirmAction } from "#/components/settings/confirm-action.tsx";
import {
  Alert,
  AlertAction,
  AlertDescription,
} from "#/components/ui/alert.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type {
  IntegrationConnection,
  IntegrationWithConnection,
} from "#/lib/integration-types.ts";
import { authLabel, scopeLabel } from "#/lib/integration-types.ts";
import {
  enabledToolCount,
  totalToolCount,
  useIntegrationClient,
} from "#/lib/integrations.ts";

interface ConnectedPanelProps {
  integration: IntegrationWithConnection & {
    connection: IntegrationConnection;
  };
  onReconnect: () => void;
}

/** Account, scope, tool switches and actions for a connected integration. */
export const IntegrationConnectedPanel = ({
  integration,
  onReconnect,
}: ConnectedPanelProps) => {
  const { connection } = integration;
  const expired = connection.health === "auth-expired";
  // Workspace connections are shared, so only managers change them.
  const editable = connection.canEdit;
  const client = useIntegrationClient();
  const enabled = enabledToolCount(integration);
  const total = totalToolCount(integration);
  const toolNames = useToolNames(integration);

  const onToggle = useCallback(
    async (tools: readonly string[], on: boolean) => {
      await client.setToolsEnabled(connection.id, tools, on);
    },
    [client, connection.id]
  );
  const setAll = useCallback(
    (on: boolean) => () => onToggle(toolNames, on),
    [onToggle, toolNames]
  );
  const toggles = useMemo<ToolToggles>(
    () => ({
      disabledTools: connection.disabledTools,
      editable,
      onToggle,
    }),
    [connection.disabledTools, editable, onToggle]
  );

  const [refreshing, setRefreshing] = useState(false);
  const refreshTools = useCallback(async () => {
    setRefreshing(true);
    try {
      const count = await client.refreshTools(connection.id);
      toast.success(`Found ${count} tools on ${integration.name}`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Couldn't read the tools."
      );
    } finally {
      setRefreshing(false);
    }
  }, [client, connection.id, integration.name]);

  const disconnect = useCallback(async () => {
    await client.disconnect(connection.id);
    toast.success(`${integration.name} disconnected`);
    return true;
  }, [client, connection.id, integration.name]);

  const { account } = connection;
  return (
    <section
      aria-label={`${integration.name} connection`}
      className="bg-card mt-5 overflow-hidden rounded-xl border"
    >
      {expired ? (
        <Alert className="rounded-none" variant="warn">
          <Icon icon={Alert02Icon} />
          <AlertDescription className="text-foreground">
            {editable
              ? `Authorization expired. Agents can't call ${integration.name} until you reconnect.`
              : `Authorization expired. Agents can't call ${integration.name} until an admin reconnects it.`}
          </AlertDescription>
          {editable ? (
            <AlertAction>
              <Button onClick={onReconnect} size="sm">
                <Icon icon={ReloadIcon} />
                Reconnect
              </Button>
            </AlertAction>
          ) : null}
        </Alert>
      ) : null}
      <div className="flex items-center gap-3 px-3.5 py-3">
        <UserAvatar name={account.name} size={36} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-medium">{account.name}</p>
          <p className="text-fg-3 flex min-w-0 items-center gap-1.5 truncate text-xs">
            <Icon
              className="size-3 shrink-0"
              icon={authIcon[integration.auth]}
            />
            {account.email ? `${account.email} · ` : ""}
            {authLabel[integration.auth]} · {formatDate(connection.connectedAt)}
          </p>
        </div>
        <Badge>{scopeLabel[connection.scope]}</Badge>
      </div>

      <div className="border-divider flex items-center gap-2 border-t px-3.5 pt-3 pb-2">
        <h4 className="text-sm font-semibold">Tools</h4>
        {total === null ? null : (
          <span className="text-fg-3 text-xs tabular-nums">
            {enabled} of {total} on
          </span>
        )}
        <ToolsSourceLink integration={integration} />
        {editable && total !== null ? (
          <span className="ml-auto flex gap-0.5">
            <Button
              aria-label="Check the server for new tools"
              disabled={refreshing || expired}
              onClick={refreshTools}
              size="icon-sm"
              title="Check the server for new tools"
              variant="ghost"
            >
              <Icon
                className={refreshing ? "animate-spin" : undefined}
                icon={ReloadIcon}
              />
            </Button>
            <Button
              disabled={enabled === total || toolNames.length === 0}
              onClick={setAll(true)}
              size="sm"
              variant="ghost"
            >
              All on
            </Button>
            <Button
              disabled={enabled === 0 || toolNames.length === 0}
              onClick={setAll(false)}
              size="sm"
              variant="ghost"
            >
              All off
            </Button>
          </span>
        ) : null}
      </div>
      <IntegrationToolToggles integration={integration} toggles={toggles} />

      <div className="flex flex-wrap items-center gap-2 border-t px-3.5 py-3">
        {editable ? (
          <>
            <Button onClick={onReconnect} variant="secondary">
              <Icon icon={ReloadIcon} />
              Reconnect
            </Button>
            <span className="ml-auto">
              <ConfirmAction
                confirmLabel="Disconnect"
                description={
                  connection.scope === "workspace"
                    ? `Agents in every member's threads lose access to ${integration.name}, and its stored credentials are deleted. You can reconnect at any time.`
                    : `Your threads lose access to ${integration.name}, and its stored credentials are deleted. You can reconnect at any time.`
                }
                onConfirm={disconnect}
                title={`Disconnect ${integration.name}?`}
                triggerLabel="Disconnect"
              />
            </span>
          </>
        ) : (
          <p className="text-fg-3 text-xs">
            Shared with the workspace by {connection.connectedBy}. Ask an admin
            to change it.
          </p>
        )}
      </div>
    </section>
  );
};
