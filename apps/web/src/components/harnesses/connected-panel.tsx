import {
  Alert02Icon,
  CheckmarkCircle02Icon,
  DollarCircleIcon,
  PlayIcon,
  Pulse01Icon,
  ReloadIcon,
  Timer02Icon,
} from "@hugeicons/core-free-icons";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import type { ConnectorView } from "#/components/harnesses/connector.ts";
import { useConnector } from "#/components/harnesses/connector.ts";
import { DefaultModelSelect } from "#/components/harnesses/default-model-select.tsx";
import { HarnessTile } from "#/components/harnesses/harness-badges.tsx";
import {
  AuthMethodIcon,
  formatDate,
  formatRelative,
  Spinner,
} from "#/components/harnesses/harness-ui.tsx";
import { RemoteControlStatus } from "#/components/harnesses/remote-control-settings.tsx";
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
  ConnectionTestResult,
  HarnessConnection,
  HarnessHealth,
  HarnessUsage,
  HarnessWithConnection,
} from "#/lib/harness-types.ts";
import { authMethodLabel, isHarnessError } from "#/lib/harness-types.ts";
import { DEFAULT_MODEL_HINT, useHarnessClient } from "#/lib/harnesses.ts";
import { useCan } from "#/lib/workspace.ts";

const PERCENT = 100;
const MS_PER_SECOND = 1000;

const formatDuration = (ms: number) =>
  ms < MS_PER_SECOND ? `${ms} ms` : `${(ms / MS_PER_SECOND).toFixed(1)}s`;

const repoSummary = (repositories: HarnessConnection["repositories"]) => {
  if (repositories === "all") {
    return "All repositories";
  }
  return repositories.length === 1
    ? repositories[0]
    : `${repositories.length} repositories`;
};

const UsageStrip = ({ usage }: { usage: HarnessUsage }) => {
  const cells = [
    { icon: PlayIcon, label: "Runs", value: String(usage.runs7d) },
    {
      icon: Timer02Icon,
      label: "Agent time",
      value: `${Math.floor(usage.minutes7d / 60)}h ${usage.minutes7d % 60}m`,
    },
    {
      icon: CheckmarkCircle02Icon,
      label: "Success",
      value: `${Math.round(usage.successRate * PERCENT)}%`,
    },
    {
      icon: DollarCircleIcon,
      label: "Spend",
      value: `$${usage.spendUsd7d.toFixed(2)}`,
    },
  ];
  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <h4 className="text-sm font-semibold">Last 7 days</h4>
        <Badge className="ml-auto">Sample data</Badge>
      </div>
      <dl className="bg-border grid grid-cols-4 gap-px overflow-hidden rounded-lg border max-sm:grid-cols-2">
        {cells.map(({ icon, label, value }) => (
          <div className="bg-card flex flex-col gap-1 px-3 py-2.5" key={label}>
            <dt className="text-fg-2 flex items-center gap-1.5 text-xs">
              <Icon className="text-fg-3 size-3" icon={icon} />
              {label}
            </dt>
            <dd className="text-lg font-semibold tracking-[-0.02em] tabular-nums">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
};

const healthLabel: Record<
  Exclude<HarnessHealth, "auth-expired">,
  { dot: string; label: string }
> = {
  healthy: { dot: "bg-green", label: "Healthy" },
  degraded: { dot: "bg-amber", label: "Degraded" },
  error: { dot: "bg-red", label: "Failing" },
};

const HealthPill = ({ health }: { health: HarnessHealth }) => {
  if (health === "auth-expired") {
    return null;
  }
  const { dot, label } = healthLabel[health];
  return (
    <span className="text-fg-2 flex shrink-0 items-center gap-1.5 text-xs">
      <span className={`${dot} size-1.5 rounded-full`} />
      {label}
    </span>
  );
};

/** The latest "Test connection" outcome, as a row in the details list. */
const TestResult = ({ result }: { result: ConnectionTestResult }) => {
  const duration =
    result.durationMs === undefined ? "" : formatDuration(result.durationMs);
  if (result.ok) {
    return (
      <dd className="flex h-7.5 min-w-0 items-center gap-1.5">
        <Icon className="text-green size-3.5" icon={CheckmarkCircle02Icon} />
        <span className="shrink-0">
          Passed{duration ? ` in ${duration}` : ""}
        </span>
        {result.reply ? (
          <span className="text-fg-3 truncate font-mono text-[11px]">
            {result.reply}
          </span>
        ) : null}
      </dd>
    );
  }
  const message = result.error?.message ?? "The test prompt failed.";
  return (
    <dd className="flex min-h-7.5 min-w-0 items-center gap-1.5">
      <Icon className="text-red size-3.5 shrink-0" icon={Alert02Icon} />
      <span className="line-clamp-2" title={message}>
        {message}
      </span>
    </dd>
  );
};

interface ConnectedPanelProps {
  harness: HarnessWithConnection & { connection: HarnessConnection };
  onReconnect: () => void;
}

/** "Connected as <account>", then "<plan> · by <member>" under it. */
const AccountHeader = ({
  connection,
  connector,
  vendor,
}: {
  connection: HarnessConnection;
  connector: ConnectorView | null;
  vendor: string;
}) => {
  const { account } = connection;
  const byLine = connector ? `by ${connector.name}` : null;
  const meta = [account.plan ?? `${vendor} account`, byLine]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="min-w-0 flex-1">
      <p className="truncate text-base">
        <span className="text-fg-2">Connected as </span>
        <span className="font-medium">{account.email ?? account.name}</span>
      </p>
      <p className="text-fg-3 truncate text-xs">{meta}</p>
    </div>
  );
};

/** Test / Reconnect / Disconnect (admins) or who can change it (members). */
const PanelActions = ({
  canManage,
  harness,
  onDisconnect,
  onReconnect,
  onTest,
  testing,
}: {
  canManage: boolean;
  harness: HarnessWithConnection;
  onDisconnect: () => Promise<boolean>;
  onReconnect: () => void;
  onTest: () => void;
  testing: boolean;
}) => {
  if (!canManage) {
    return (
      <p className="text-fg-3 border-t px-3.5 py-3 text-xs">
        Only workspace admins can test, reconnect or disconnect {harness.name}.
        Ask an admin if it stops working.
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 border-t px-3.5 py-3">
      <Button disabled={testing} onClick={onTest} variant="secondary">
        {testing ? <Spinner /> : <Icon icon={Pulse01Icon} />}
        {testing ? "Testing…" : "Test connection"}
      </Button>
      <Button onClick={onReconnect} variant="secondary">
        <Icon icon={ReloadIcon} />
        Reconnect
      </Button>
      <span className="ml-auto max-sm:ml-0">
        <ConfirmAction
          confirmLabel="Disconnect"
          description={`Every thread in this workspace stops running on ${harness.name} until someone connects it again, and its stored credentials are deleted from Handoff.${harness.id === "claude-code" ? " Running Continue in Claude sessions end too." : ""}`}
          onConfirm={onDisconnect}
          title={`Disconnect ${harness.name} for everyone?`}
          triggerLabel="Disconnect"
        />
      </span>
    </div>
  );
};

/** The workspace's connection: account, who connected it, settings, actions. */
export const ConnectedPanel = ({
  harness,
  onReconnect,
}: ConnectedPanelProps) => {
  const { connection } = harness;
  const client = useHarnessClient();
  const canManage = useCan("harness:manage");
  const connector = useConnector(connection.connectedBy);
  const modelId = useId();
  const [testing, setTesting] = useState(false);
  const [lastTest, setLastTest] = useState<ConnectionTestResult | null>(null);
  const expired = connection.health === "auth-expired";

  const test = useCallback(async () => {
    setTesting(true);
    try {
      const result = await client.testConnection(harness.id);
      setLastTest(result);
      if (result.ok) {
        const took =
          result.durationMs === undefined
            ? ""
            : ` in ${formatDuration(result.durationMs)}`;
        toast.success(`${harness.name} answered a test prompt${took}`);
      } else if (
        result.error?.code === "not_logged_in" ||
        result.error?.code === "invalid_token"
      ) {
        toast.error(
          `${harness.name}'s token no longer works. Reconnect to keep runs going.`
        );
      } else {
        toast.error(result.error?.message ?? "Connection test failed.");
      }
    } catch (error) {
      toast.error(
        isHarnessError(error) ? error.message : "Connection test failed."
      );
    } finally {
      setTesting(false);
    }
  }, [client, harness.id, harness.name]);

  const disconnect = useCallback(async () => {
    try {
      await client.disconnect(harness.id);
    } catch (error) {
      toast.error(
        isHarnessError(error) ? error.message : "Couldn't disconnect."
      );
      return false;
    }
    toast.success(`${harness.name} disconnected`);
    return true;
  }, [client, harness.id, harness.name]);

  return (
    <section
      aria-label={`${harness.name} connection`}
      className="bg-card mt-5 overflow-hidden rounded-xl border"
    >
      {expired ? (
        <Alert className="rounded-none" variant="warn">
          <Icon icon={Alert02Icon} />
          <AlertDescription className="text-foreground">
            {canManage
              ? `Authorization expired. Runs on ${harness.name} are paused.`
              : `Authorization expired. Runs on ${harness.name} are paused until an admin reconnects it.`}
          </AlertDescription>
          {canManage ? (
            <AlertAction>
              <Button onClick={onReconnect} size="sm" variant="secondary">
                Reconnect
              </Button>
            </AlertAction>
          ) : null}
        </Alert>
      ) : null}
      <div className="flex items-center gap-3 px-3.5 py-3">
        {connector ? (
          <UserAvatar
            image={connector.image}
            name={connector.name}
            size={36}
            userId={connector.userId}
          />
        ) : (
          <HarnessTile icon={harness.icon} size={36} />
        )}
        <AccountHeader
          connection={connection}
          connector={connector}
          vendor={harness.vendor}
        />
        <HealthPill health={connection.health} />
      </div>
      <dl className="border-divider grid grid-cols-[132px_minmax(0,1fr)] gap-y-0.5 border-t px-3.5 py-2.5 text-sm max-sm:grid-cols-[112px_minmax(0,1fr)]">
        <dt className="text-fg-2 flex h-7.5 items-center">Used by</dt>
        <dd className="flex h-7.5 items-center">Every run in this workspace</dd>
        <dt className="text-fg-2 flex h-7.5 items-center">Signed in with</dt>
        <dd className="flex h-7.5 items-center gap-1.5">
          <AuthMethodIcon className="text-fg-3" kind={connection.authMethod} />
          {authMethodLabel[connection.authMethod]}
        </dd>
        <dt className="text-fg-2 flex h-7.5 items-center">Connected</dt>
        <dd className="flex h-7.5 min-w-0 items-center gap-1.5">
          <span className="shrink-0">
            {formatDate(connection.connectedAt)}
            {connector ? " by" : ""}
          </span>
          {connector ? (
            <>
              <UserAvatar
                image={connector.image}
                name={connector.name}
                size={18}
                userId={connector.userId}
              />
              <span className="truncate">
                {connector.name}
                {connector.isViewer ? (
                  <span className="text-fg-3"> (you)</span>
                ) : null}
              </span>
            </>
          ) : null}
        </dd>
        {harness.repoAccess ? (
          <>
            <dt className="text-fg-2 flex h-7.5 items-center">Repositories</dt>
            <dd className="flex h-7.5 items-center">
              {repoSummary(connection.repositories)}
            </dd>
          </>
        ) : null}
        {harness.models.length > 0 ? (
          <>
            <dt className="text-fg-2 flex h-7.5 items-center">
              <label htmlFor={modelId}>Default model</label>
            </dt>
            <dd className="flex min-h-7.5 items-center">
              <DefaultModelSelect
                connection={connection}
                disabled={!canManage}
                harness={harness}
                id={modelId}
              />
            </dd>
            <dd className="text-fg-3 col-span-2 pb-1 text-xs">
              {DEFAULT_MODEL_HINT}
            </dd>
          </>
        ) : null}
        <dt className="text-fg-2 flex h-7.5 items-center">Last checked</dt>
        <dd className="text-fg-2 flex h-7.5 items-center gap-1.5">
          <Icon className="text-fg-4 size-3" icon={Pulse01Icon} />
          {formatRelative(connection.lastCheckedAt)}
        </dd>
        {lastTest ? (
          <>
            <dt className="text-fg-2 flex h-7.5 items-center">Last test</dt>
            <TestResult result={lastTest} />
          </>
        ) : null}
      </dl>
      {connection.usage ? (
        <div className="border-divider border-t px-3.5 py-3">
          <UsageStrip usage={connection.usage} />
        </div>
      ) : null}
      {harness.id === "claude-code" ? (
        <RemoteControlStatus
          canManage={canManage}
          connector={connector}
          onReconnect={onReconnect}
        />
      ) : null}
      <PanelActions
        canManage={canManage}
        harness={harness}
        onDisconnect={disconnect}
        onReconnect={onReconnect}
        onTest={test}
        testing={testing}
      />
    </section>
  );
};
