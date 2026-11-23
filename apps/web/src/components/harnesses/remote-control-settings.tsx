import { ComputerPhoneSyncIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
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

/** Plan and "Continue in Claude" readiness for the connected Claude account. */
export const RemoteControlStatus = ({
  onReconnect,
}: {
  onReconnect: () => void;
}) => {
  const { data: connection } = useQuery(claudeConnectionQuery);
  if (!connection?.connected) {
    return null;
  }
  const plan = planLabel(connection.subscriptionType);
  let note = "Remote Control ready";
  if (connection.needsReconnect) {
    note = "Sign-in expired — reconnect";
  } else if (connection.needsUpgrade) {
    note = "Reconnect once to enable Continue in Claude";
  } else if (!connection.remoteControlReady) {
    note = "Continue in Claude isn't available yet";
  }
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
      {actionable ? (
        <Button onClick={onReconnect} size="sm" variant="secondary">
          Reconnect
        </Button>
      ) : null}
    </section>
  );
};
