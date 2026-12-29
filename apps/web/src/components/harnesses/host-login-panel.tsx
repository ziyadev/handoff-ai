import {
  Alert02Icon,
  Pulse01Icon,
  ReloadIcon,
} from "@hugeicons/core-free-icons";
import { useCallback, useId } from "react";
import { toast } from "sonner";
import { DefaultModelSelect } from "#/components/harnesses/default-model-select.tsx";
import { HarnessTile } from "#/components/harnesses/harness-badges.tsx";
import { formatRelative, Spinner } from "#/components/harnesses/harness-ui.tsx";
import {
  GOOGLE_CLI_PROVIDER_OF,
  GoogleCliSignIn,
} from "#/components/settings/google-cli-sign-in.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { HOST_SIGN_IN_COMMANDS } from "#/lib/desktop.ts";
import type { HarnessWithConnection } from "#/lib/harness-types.ts";
import { isHarnessError } from "#/lib/harness-types.ts";
import { DEFAULT_MODEL_HINT, useRefreshHostLogins } from "#/lib/harnesses.ts";
import { useCan } from "#/lib/workspace.ts";

// Desktop app (lib/desktop.ts): a coding agent runs on the login already on
// this computer, so the sheet shows which login that is, or how to sign in
// once in a terminal. Google's CLIs install and sign in right here
// (google-cli-sign-in.tsx). There is nothing to connect or disconnect.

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

/** "Sign in once in a terminal", with the command for this harness. */
const SignInSteps = ({ harness }: { harness: HarnessWithConnection }) => {
  const command = HOST_SIGN_IN_COMMANDS[harness.id];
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
              ? `The ${harness.name} login on this computer stopped working`
              : `${harness.name} isn't signed in on this computer`}
          </p>
          {google ? (
            <p className="text-fg-2 mt-1 text-sm">
              Install it and sign in with Google here; Handoff uses that
              sign-in.
            </p>
          ) : null}
          {command && !google ? (
            <p className="text-fg-2 mt-1 text-sm">
              Sign in from Settings &gt; AI accounts, or once in a terminal and
              press Refresh:{" "}
              <code className="bg-sunken rounded border px-1.5 py-0.5 font-mono text-xs">
                {command}
              </code>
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
          <RefreshButton name={harness.name} />
        </div>
      ) : null}
    </section>
  );
};

/** The login on this computer a harness runs on, or how to sign in. */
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
            <span className="text-fg-2">
              Using the {harness.name} login on this computer
            </span>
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
            To switch accounts, sign in again in a terminal.
          </p>
        </div>
      )}
    </section>
  );
};
