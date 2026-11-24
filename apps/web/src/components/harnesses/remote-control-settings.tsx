import { ComputerPhoneSyncIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import type { ConnectorView } from "#/components/harnesses/connector.ts";
import { claudeConnectionQuery } from "#/components/sessions/remote-control.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";

const PLAN_LABELS: Record<string, string> = {
  pro: "Pro",
  max: "Max",
  team: "Team",
  enterprise: "Enterprise",
};

const planLabel = (type: string | undefined) =>
  type ? (PLAN_LABELS[type.toLowerCase()] ?? type) : undefined;

const readinessNote = (
  connection: {
    connectedByViewer: boolean;
    needsReconnect: boolean;
    needsUpgrade: boolean;
    remoteControlReady: boolean;
  },
  connector: ConnectorView | null
): string => {
  if (connection.needsReconnect) {
    return "Sign-in expired — reconnect";
  }
  if (connection.needsUpgrade) {
    return "Reconnect once to enable Continue in Claude";
  }
  if (!connection.remoteControlReady) {
    return "Continue in Claude isn't available yet";
  }
  if (connection.connectedByViewer) {
    return "You can continue runs in Claude";
  }
  // The session opens in the connector's claude.ai account, so only they can.
  return connector
    ? `Only ${connector.name}, who connected Claude, can continue runs in Claude`
    : "Only the person who connected Claude can continue runs in Claude";
};

/** Plan and "Continue in Claude" readiness for the workspace's Claude account. */
export const RemoteControlStatus = ({
  canManage,
  connector,
  onReconnect,
}: {
  canManage: boolean;
  connector: ConnectorView | null;
  onReconnect: () => void;
}) => {
  const { data: connection } = useQuery(claudeConnectionQuery);
  if (!connection?.connected) {
    return null;
  }
  const plan = planLabel(connection.subscriptionType);
  const note = readinessNote(connection, connector);
  const actionable = connection.needsReconnect || connection.needsUpgrade;
  return (
    <section
      aria-label="Continue in Claude"
      className="border-divider flex flex-wrap items-center gap-x-3 gap-y-2 border-t px-3.5 py-2.5"
    >
      <Icon
        className="text-fg-3 size-4 shrink-0"
        icon={ComputerPhoneSyncIcon}
      />
      <p className="min-w-0 flex-1 text-sm">
        {plan ? <span className="font-medium">{plan} · </span> : null}
        <span className={actionable ? "text-amber" : "text-fg-2"}>{note}</span>
      </p>
      {actionable && canManage ? (
        <Button onClick={onReconnect} size="sm" variant="secondary">
          Reconnect
        </Button>
      ) : null}
    </section>
  );
};
