import { Alert02Icon, PlugSocketIcon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { useCallback } from "react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { IntegrationSourceState } from "#/lib/apps.ts";
import { isBlocked } from "#/lib/apps.ts";

// What an app shows instead of a live integration source's data when it
// can't read it (lib/apps.ts useIntegrationSources): "Connect Stripe" when
// the person hasn't connected it, "Reconnect" when the grant expired, and
// the reason (with Try again) when the read failed or was refused. A
// banner on top of the app (spec and custom) says it once per integration
// with the button; each table, list and chart of that source says what's
// missing where its data would be.

export type Blocked = Extract<
  IntegrationSourceState,
  { status: "not_connected" | "expired" | "refused" | "error" }
>;

const needsConnection = (state: Blocked): boolean =>
  state.status === "not_connected" || state.status === "expired";

/** What a blocked source is missing, in one line. */
export const titleOf = (state: Blocked): string => {
  if (state.status === "not_connected") {
    return `Connect ${state.name} to see this`;
  }
  if (state.status === "expired") {
    return `${state.name} needs to be reconnected`;
  }
  return state.name ? `Couldn't read ${state.name}` : "Couldn't read this";
};

const bodyOf = (state: Blocked): string => {
  if (state.status === "not_connected") {
    return `This app reads live data from ${state.name} with your own connection. It only reads; nothing in ${state.name} changes.`;
  }
  if (state.status === "expired") {
    return `Your ${state.name} sign-in expired. Sign in again to see the latest data.`;
  }
  return state.message;
};

const ConnectButton = ({ state }: { state: Blocked }) => (
  <Button asChild size="sm">
    <Link
      hash="tools"
      search={{ connect: true, mcp: state.integration }}
      to="/settings/connections"
    >
      <Icon icon={PlugSocketIcon} />
      {state.status === "expired"
        ? `Reconnect ${state.name}`
        : `Connect ${state.name}`}
    </Link>
  </Button>
);

const RetryButton = ({ onRetry }: { onRetry: () => void }) => (
  <Button onClick={onRetry} size="sm" variant="secondary">
    Try again
  </Button>
);

/**
 * Where a table, list or chart of a blocked source would be: what's
 * missing, in one line (the banner on top has the button).
 */
export const IntegrationGate = ({ state }: { state: Blocked }) => (
  <div
    className="text-fg-3 flex items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-8 text-center text-sm"
    data-integration-gate={state.status}
  >
    {state.integration ? (
      <IntegrationIcon name={state.integration} size={16} />
    ) : (
      <Icon className="text-red" icon={Alert02Icon} />
    )}
    {titleOf(state)}
  </div>
);

const BannerRow = ({
  onRetry,
  sourceId,
  state,
}: {
  onRetry: (sourceId: string) => void;
  sourceId: string;
  state: Blocked;
}) => {
  const retry = useCallback(() => onRetry(sourceId), [onRetry, sourceId]);
  return (
    <div
      className="bg-card flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3"
      data-integration-banner={state.integration}
      role="status"
    >
      {state.integration ? (
        <IntegrationIcon name={state.integration} size={20} />
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <p className="text-sm font-medium">{titleOf(state)}</p>
        <p className="text-fg-2 text-sm">{bodyOf(state)}</p>
      </div>
      {needsConnection(state) ? (
        <ConnectButton state={state} />
      ) : (
        <RetryButton onRetry={retry} />
      )}
    </div>
  );
};

/** One line per integration the app can't read now, on top of the app. */
export const IntegrationBanner = ({
  onRetry,
  states,
}: {
  onRetry: (sourceId: string) => void;
  states: Record<string, IntegrationSourceState>;
}) => {
  const seen = new Set<string>();
  const rows: { sourceId: string; state: Blocked }[] = [];
  for (const [sourceId, state] of Object.entries(states)) {
    // Databases say it on their own card (app-database.tsx).
    if (!isBlocked(state) || "database" in state) {
      continue;
    }
    const key = `${state.integration}:${state.status}`;
    if (!seen.has(key)) {
      seen.add(key);
      rows.push({ sourceId, state });
    }
  }
  if (rows.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-2">
      {rows.map(({ sourceId, state }) => (
        <BannerRow
          key={`${state.integration}:${state.status}`}
          onRetry={onRetry}
          sourceId={sourceId}
          state={state}
        />
      ))}
    </div>
  );
};
