import {
  ActivityIcon,
  CircleCheckIcon,
  ClockIcon,
  CoinsIcon,
  PlayIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import { DefaultModelSelect } from "#/components/harnesses/default-model-select.tsx";
import {
  AuthMethodIcon,
  formatDate,
  formatRelative,
  Spinner,
} from "#/components/harnesses/harness-ui.tsx";
import { ConfirmAction } from "#/components/settings/confirm-action.tsx";
import {
  Alert,
  AlertAction,
  AlertDescription,
} from "#/components/ui/alert.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import type {
  HarnessConnection,
  HarnessWithConnection,
} from "#/lib/harness-types.ts";
import { authMethodLabel, isHarnessError } from "#/lib/harness-types.ts";
import { harnessClient } from "#/lib/harnesses.ts";

const PERCENT = 100;

const repoSummary = (repositories: HarnessConnection["repositories"]) => {
  if (repositories === "all") {
    return "All repositories";
  }
  return repositories.length === 1
    ? repositories[0]
    : `${repositories.length} repositories`;
};

const UsageStrip = ({ connection }: { connection: HarnessConnection }) => {
  const { usage } = connection;
  const cells = [
    { icon: PlayIcon, label: "Runs", value: String(usage.runs7d) },
    {
      icon: ClockIcon,
      label: "Agent time",
      value: `${Math.floor(usage.minutes7d / 60)}h ${usage.minutes7d % 60}m`,
    },
    {
      icon: CircleCheckIcon,
      label: "Success",
      value: `${Math.round(usage.successRate * PERCENT)}%`,
    },
    {
      icon: CoinsIcon,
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
        {cells.map(({ icon: Icon, label, value }) => (
          <div className="bg-card flex flex-col gap-1 px-3 py-2.5" key={label}>
            <dt className="text-fg-2 flex items-center gap-1.5 text-xs">
              <Icon aria-hidden="true" className="text-fg-3 size-3" />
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

interface ConnectedPanelProps {
  canManage: boolean;
  harness: HarnessWithConnection & { connection: HarnessConnection };
  onReconnect: () => void;
}

/** Account, settings, usage and actions for a connected harness. */
export const ConnectedPanel = ({
  harness,
  canManage,
  onReconnect,
}: ConnectedPanelProps) => {
  const { connection } = harness;
  const modelId = useId();
  const [testing, setTesting] = useState(false);
  const expired = connection.health === "auth-expired";

  const test = useCallback(async () => {
    setTesting(true);
    try {
      const { latencyMs } = await harnessClient.testConnection(harness.id);
      toast.success(`${harness.name} is reachable · ${latencyMs} ms`);
    } catch (error) {
      toast.error(
        isHarnessError(error) ? error.message : "Connection test failed."
      );
    } finally {
      setTesting(false);
    }
  }, [harness.id, harness.name]);

  const disconnect = useCallback(async () => {
    await harnessClient.disconnect(harness.id);
    toast.success(`${harness.name} disconnected`);
    return true;
  }, [harness.id, harness.name]);

  const { account } = connection;
  return (
    <section
      aria-label={`${harness.name} connection`}
      className="bg-card mt-5 overflow-hidden rounded-xl border"
    >
      {expired ? (
        <Alert className="rounded-none" variant="warn">
          <TriangleAlertIcon />
          <AlertDescription className="text-foreground">
            Authorization expired. Runs on {harness.name} are paused.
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
        <UserAvatar name={account.name} size={36} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-medium">{account.name}</p>
          <p className="text-fg-3 truncate text-xs">
            {account.email ? `${account.email} · ` : ""}
            {account.plan}
          </p>
        </div>
        {expired ? null : (
          <span className="text-fg-2 flex shrink-0 items-center gap-1.5 text-xs">
            <span className="bg-green size-1.5 rounded-full" />
            Healthy
          </span>
        )}
      </div>
      <dl className="border-divider grid grid-cols-[132px_minmax(0,1fr)] gap-y-0.5 border-t px-3.5 py-2.5 text-sm max-sm:grid-cols-[112px_minmax(0,1fr)]">
        <dt className="text-fg-2 flex h-7.5 items-center">Signed in with</dt>
        <dd className="flex h-7.5 items-center gap-1.5">
          <AuthMethodIcon className="text-fg-3" kind={connection.authMethod} />
          {authMethodLabel[connection.authMethod]}
        </dd>
        <dt className="text-fg-2 flex h-7.5 items-center">Connected</dt>
        <dd className="flex h-7.5 min-w-0 items-center truncate">
          {formatDate(connection.connectedAt)} by {connection.connectedBy}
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
          </>
        ) : null}
        <dt className="text-fg-2 flex h-7.5 items-center">Last checked</dt>
        <dd className="text-fg-2 flex h-7.5 items-center gap-1.5">
          <ActivityIcon aria-hidden="true" className="text-fg-4 size-3" />
          {formatRelative(connection.lastCheckedAt)}
        </dd>
      </dl>
      <div className="border-divider border-t px-3.5 py-3">
        <UsageStrip connection={connection} />
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t px-3.5 py-3">
        <Button disabled={testing} onClick={test} variant="secondary">
          {testing ? <Spinner /> : <ActivityIcon />}
          {testing ? "Testing…" : "Test connection"}
        </Button>
        {canManage ? (
          <>
            <Button onClick={onReconnect} variant="secondary">
              <RefreshCwIcon />
              Reconnect
            </Button>
            <span className="ml-auto max-sm:ml-0">
              <ConfirmAction
                confirmLabel="Disconnect"
                description={`Threads assigned to ${harness.name} stop picking up work, and its stored credentials are deleted. You can reconnect at any time.`}
                onConfirm={disconnect}
                title={`Disconnect ${harness.name}?`}
                triggerLabel="Disconnect"
              />
            </span>
          </>
        ) : null}
      </div>
    </section>
  );
};
