import {
  ConnectionRow,
  ConnectionRows,
  ConnectionSection,
} from "#/components/connections/connection-list.tsx";
import type { StoppedRun } from "#/components/connections/use-continue-run.ts";
import { useContinueRun } from "#/components/connections/use-continue-run.ts";
import {
  HarnessStatusBadge,
  HarnessTile,
} from "#/components/harnesses/harness-badges.tsx";
import { HarnessSheet } from "#/components/harnesses/harness-sheet.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { HarnessWithConnection } from "#/lib/harness-types.ts";
import { useHarnesses, useReconcileConnections } from "#/lib/harnesses.ts";
import { useCan } from "#/lib/workspace.ts";

const TILE_SIZE = 32;

const isBroken = (harness: HarnessWithConnection): boolean => {
  const health = harness.connection?.health;
  return health === "auth-expired" || health === "error";
};

const metaOf = (harness: HarnessWithConnection): string => {
  const { connection } = harness;
  if (IS_DESKTOP && harness.status !== "coming-soon") {
    return connection && !isBroken(harness)
      ? `Signed in on this computer as ${connection.account.email ?? connection.account.name}`
      : "Not signed in on this computer";
  }
  return connection
    ? `Connected as ${connection.account.email ?? connection.account.name}`
    : harness.description;
};

const connectLabelOf = (
  harness: HarnessWithConnection,
  canManage: boolean
): string | undefined => {
  if (IS_DESKTOP) {
    // Nothing to connect: the sheet says how to sign in on this computer.
    const signedIn = harness.connection !== null && !isBroken(harness);
    return harness.status === "available" && !signedIn ? "Set up" : undefined;
  }
  if (!canManage) {
    return;
  }
  if (isBroken(harness)) {
    return "Reconnect";
  }
  return harness.status === "available" ? "Connect" : undefined;
};

const AgentRow = ({
  canManage,
  harness,
}: {
  canManage: boolean;
  harness: HarnessWithConnection;
}) => {
  const label = connectLabelOf(harness, canManage);
  return (
    <ConnectionRow
      connect={
        label
          ? {
              label,
              name: harness.name,
              search: { connect: true, harness: harness.id },
            }
          : undefined
      }
      icon={<HarnessTile icon={harness.icon} size={TILE_SIZE} />}
      meta={metaOf(harness)}
      search={{ harness: harness.id }}
      status={<HarnessStatusBadge harness={harness} />}
      title={harness.name}
    />
  );
};

interface AgentsSectionProps {
  /** `?connect=true`: open straight in the connect steps. */
  connecting: boolean;
  harnessId: string | undefined;
  onClose: () => void;
  /** The stopped run to continue once the agent is connected. */
  stoppedRun: StoppedRun;
}

const sectionDescription = (canManage: boolean): string => {
  if (IS_DESKTOP) {
    return "The AI that does your agents' work, with the accounts signed in on this computer. Sign in once; every agent uses it.";
  }
  return canManage
    ? "The AI that does your agents' work, on your own plan. One is enough; everyone here can use it."
    : "The AI that does your agents' work. An admin connects it for everyone here.";
};

export const AgentsSection = ({
  connecting,
  harnessId,
  onClose,
  stoppedRun,
}: AgentsSectionProps) => {
  const continueRun = useContinueRun(stoppedRun);
  useReconcileConnections();
  const canManage = useCan("harness:manage");
  const harnesses = useHarnesses();
  // Connected ones first; what can't be connected yet is one line of names.
  const usable = harnesses
    .filter((item) => item.status !== "coming-soon")
    .sort(
      (a, b) => Number(b.connection !== null) - Number(a.connection !== null)
    );
  const soon = harnesses.filter((item) => item.status === "coming-soon");
  return (
    <ConnectionSection
      description={sectionDescription(canManage)}
      id="agents"
      title="AI accounts"
    >
      <ConnectionRows label="AI accounts">
        {usable.map((harness) => (
          <AgentRow canManage={canManage} harness={harness} key={harness.id} />
        ))}
      </ConnectionRows>
      {soon.length > 0 ? (
        <p className="text-fg-3 mt-2 px-1 text-sm">
          Coming soon: {soon.map((item) => item.name).join(", ")}
        </p>
      ) : null}
      <HarnessSheet
        connecting={connecting}
        harnessId={harnessId}
        onClose={onClose}
        onConnected={continueRun}
      />
    </ConnectionSection>
  );
};
