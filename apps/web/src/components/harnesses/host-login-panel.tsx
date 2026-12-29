import {
  Alert02Icon,
  Pulse01Icon,
  ReloadIcon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { useCallback, useId } from "react";
import { toast } from "sonner";
import { DefaultModelSelect } from "#/components/harnesses/default-model-select.tsx";
import { HarnessTile } from "#/components/harnesses/harness-badges.tsx";
import { formatRelative, Spinner } from "#/components/harnesses/harness-ui.tsx";
import { AI_ACCOUNTS_PATH } from "#/components/nav-items.ts";
import {
  GOOGLE_CLI_PROVIDER_OF,
  GoogleCliSignIn,
} from "#/components/settings/google-cli-sign-in.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { HarnessWithConnection } from "#/lib/harness-types.ts";
import { isHarnessError } from "#/lib/harness-types.ts";
import { DEFAULT_MODEL_HINT, useRefreshHostLogins } from "#/lib/harnesses.ts";
import { useCan } from "#/lib/workspace.ts";

// Desktop app (lib/desktop.ts): a coding agent runs on the one sign-in for
// its AI account, made in Settings > AI accounts, so the sheet shows which
// sign-in that is, or where to sign in. Google's CLIs install and sign in
// right here (google-cli-sign-in.tsx). There is nothing else to connect.

/** Google's CLIs: Install / Sign in / Signed in, as in Settings. */
const GoogleCliControl = ({ harness }: { harness: HarnessWithConnection }) => {
  const { refresh } = useRefreshHostLogins();
  const onChange = useCallback(() => {
    refresh().catch(() => undefined);
  }, [refresh]);
  const id = GOOGLE_CLI_PROVIDER_OF[harness.id];
  if (!id) {
    return null;
  }
  return (
    <div className="border-t px-3.5 py-3">
      <GoogleCliSignIn id={id} onChange={onChange} />
    </div>
  );
};

const RefreshButton = ({ name }: { name: string }) => {
  const { refresh, refreshing } = useRefreshHostLogins();
  const onClick = useCallback(async () => {
    try {
      await refresh();
    } catch (error) {
      toast.error(
        isHarnessError(error)
          ? error.message
          : `Couldn't look for the ${name} login.`
      );
    }
  }, [name, refresh]);
  return (
    <Button disabled={refreshing} onClick={onClick} variant="secondary">
      {refreshing ? <Spinner /> : <Icon icon={ReloadIcon} />}
      {refreshing ? "Checking…" : "Refresh"}
    </Button>
  );
};

/** The harnesses that run on a sign-in made in Settings > AI accounts. */
const SIGNS_IN_HERE = new Set(["claude-code", "codex", "github-copilot"]);

/** Where the one sign-in is made: Settings > AI accounts. */
const SignInLink = ({ label }: { label: string }) => (
  <Button asChild size="sm" variant="secondary">
    <Link to={AI_ACCOUNTS_PATH}>{label}</Link>
  </Button>
);

/** Where to sign in, for this harness's account. */
const SignInSteps = ({ harness }: { harness: HarnessWithConnection }) => {
  const command = SIGNS_IN_HERE.has(harness.id);
  const google = harness.id in GOOGLE_CLI_PROVIDER_OF;
  const expired = harness.connection?.health === "auth-expired";
  return (
    <section
      aria-label={`${harness.name} login`}
      className="bg-card mt-5 overflow-hidden rounded-xl border"
    >
      <div className="flex items-start gap-3 px-3.5 py-3">
        <Icon
          className="text-amber mt-0.5 size-4 shrink-0"
          icon={Alert02Icon}
        />
        <div className="min-w-0 flex-1">
          <p className="text-base font-medium">
            {expired
              ? `The ${harness.name} sign-in expired`
              : `${harness.name} isn't signed in`}
          </p>
          {google ? (
            <p className="text-fg-2 mt-1 text-sm">
              Install it and sign in with Google here; Handoff uses that
              sign-in.
            </p>
          ) : null}
          {command && !google ? (
            <p className="text-fg-2 mt-1 text-sm">
              {expired ? "Sign in again" : "Sign in once"} in Settings &gt; AI
              accounts: your agents and Handoff both use that sign-in.
            </p>
          ) : null}
          {command || google ? null : (
            <p className="text-fg-2 mt-1 text-sm">
              {harness.name} doesn't run in the desktop app yet.
            </p>
          )}
        </div>
      </div>
      {google ? <GoogleCliControl harness={harness} /> : null}
      {command && !google ? (
        <div className="flex flex-wrap items-center gap-2 border-t px-3.5 py-3">
          <SignInLink label={expired ? "Sign in again" : "Sign in"} />
          <RefreshButton name={harness.name} />
        </div>
      ) : null}
    </section>
  );
};

/** The sign-in a harness runs on, or where to sign in. */
export const HostLoginPanel = ({
  harness,
}: {
  harness: HarnessWithConnection;
}) => {
  const canManage = useCan("harness:manage");
  const modelId = useId();
  const { connection } = harness;
  if (!connection || connection.health === "auth-expired") {
    return <SignInSteps harness={harness} />;
  }
  const { account } = connection;
  const who = account.email ?? account.name;
  return (
    <section
      aria-label={`${harness.name} login`}
      className="bg-card mt-5 overflow-hidden rounded-xl border"
    >
      <div className="flex items-center gap-3 px-3.5 py-3">
        <HarnessTile icon={harness.icon} size={36} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base">
            <span className="text-fg-2">Using your {harness.name} sign-in</span>
            {account.email ? (
              <span className="font-medium"> ({who})</span>
            ) : null}
          </p>
          <p className="text-fg-3 truncate text-xs">
            {account.plan ?? `${harness.vendor} account`} · every run in this
            workspace
          </p>
        </div>
      </div>
      <dl className="border-divider grid grid-cols-[144px_minmax(0,1fr)] gap-y-0.5 border-t px-3.5 py-2.5 text-sm max-sm:grid-cols-[124px_minmax(0,1fr)]">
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
      </dl>
      {harness.id in GOOGLE_CLI_PROVIDER_OF ? (
        <GoogleCliControl harness={harness} />
      ) : (
        <div className="flex flex-wrap items-center gap-2 border-t px-3.5 py-3">
          <RefreshButton name={harness.name} />
          <p className="text-fg-3 text-xs">
            To switch accounts, sign out and in again in Settings &gt; AI
            accounts.
          </p>
        </div>
      )}
    </section>
  );
};
