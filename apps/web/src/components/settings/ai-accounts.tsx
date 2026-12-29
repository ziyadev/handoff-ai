import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useAction, useMutation } from "convex/react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { HarnessTile } from "#/components/harnesses/harness-badges.tsx";
import { HarnessSheet } from "#/components/harnesses/harness-sheet.tsx";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { AI_ACCOUNTS_PATH } from "#/components/nav-items.ts";
import type {
  Gateway,
  GatewayProvider,
  LoginView,
  ProviderId,
} from "#/components/settings/gateway-sign-in.tsx";
import {
  LoginPanel,
  openExternal,
  SignOutButton,
  useGatewayStatus,
  useLoginPoll,
} from "#/components/settings/gateway-sign-in.tsx";
import { GoogleCliAccount } from "#/components/settings/google-cli-sign-in.tsx";
import {
  SettingsRow,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import type {
  AccountProviderId,
  AccountState,
  AiAccount,
  ComputerSide,
} from "#/lib/ai-accounts.ts";
import { AI_ACCOUNTS, mergeAccountState } from "#/lib/ai-accounts.ts";
import type { HarnessWithConnection } from "#/lib/harness-types.ts";
import {
  useHarnesses,
  useReconcileConnections,
  useRefreshHostLogins,
} from "#/lib/harnesses.ts";
import { errorMessage } from "#/lib/repositories.ts";
import { useCan } from "#/lib/workspace.ts";

// Settings > AI accounts (desktop app, lib/ai-accounts.ts): each AI account
// once, with one status and one button. Signing in once serves the agents
// and Handoff's orchestrators; "Use for Handoff" picks the one Handoff
// thinks with. Every call goes through Convex actions (gateway-sign-in.tsx).

const TILE_SIZE = 32;
const handoffAccountQuery = convexQuery(api.aiAccounts.handoffAccount, {});

const API_KEYS: readonly {
  id: ProviderId;
  label: string;
  placeholder: string;
}[] = [
  { id: "anthropic", label: "Anthropic API key", placeholder: "sk-ant-…" },
  { id: "openai", label: "OpenAI API key", placeholder: "sk-…" },
  { id: "openrouter", label: "OpenRouter API key", placeholder: "sk-or-…" },
];

const isBroken = (harness: HarnessWithConnection | undefined): boolean => {
  const health = harness?.connection?.health;
  return health === "auth-expired" || health === "error";
};

/** The computer's login for the account, as the agents see it. */
const computerSide = (
  harness: HarnessWithConnection | undefined
): ComputerSide | null => {
  const connection = harness?.connection;
  if (!connection) {
    return null;
  }
  const who = connection.account.email ?? connection.account.name;
  return { broken: isBroken(harness), ...(who ? { account: who } : {}) };
};

const stateOf = (
  account: AiAccount,
  harness: HarnessWithConnection | undefined,
  provider: GatewayProvider | undefined
): AccountState =>
  mergeAccountState(
    account.providerId,
    computerSide(harness),
    provider
      ? {
          signedIn: provider.signedIn,
          kind: provider.kind,
          ...(provider.fromComputer ? { fromComputer: true } : {}),
          ...(provider.computerOff ? { computerOff: true } : {}),
          ...(provider.cli?.problem ? { problem: provider.cli.problem } : {}),
        }
      : undefined
  );

/** What the row says under the name. */
const metaOf = (account: AiAccount, state: AccountState): string => {
  if (state.note) {
    return state.note;
  }
  if (state.status === "signed-in") {
    return state.account
      ? `Signed in as ${state.account}. Your agents and Handoff use it.`
      : "Your agents and Handoff use it.";
  }
  return account.hint;
};

const StateBadge = ({ state }: { state: AccountState }) => {
  if (state.tone === "green") {
    return (
      <Badge variant="green">
        <Icon icon={CheckmarkCircle02Icon} />
        {state.label}
      </Badge>
    );
  }
  return (
    <Badge variant={state.tone === "amber" ? "amber" : "secondary"}>
      {state.label}
    </Badge>
  );
};

/** "Handoff uses this", or the button that makes it so. */
const HandoffChoice = ({
  account,
  canManage,
  current,
  ready,
}: {
  account: AiAccount;
  canManage: boolean;
  current: boolean;
  ready: boolean;
}) => {
  const choose = useMutation(api.aiAccounts.setHandoffAccount);
  const [pending, setPending] = useState(false);
  const onChoose = useCallback(async () => {
    setPending(true);
    try {
      await choose({ provider: account.providerId });
      toast.success(`Handoff now thinks with ${account.name}`);
    } catch (error) {
      toast.error(errorMessage(error, "Couldn't switch the account."));
    } finally {
      setPending(false);
    }
  }, [account, choose]);
  if (current && ready) {
    return <Badge variant="brand">Handoff uses this</Badge>;
  }
  if (!(ready && canManage)) {
    return null;
  }
  return (
    <Button disabled={pending} onClick={onChoose} size="sm" variant="ghost">
      {pending ? <Spinner /> : null}
      Use for Handoff
    </Button>
  );
};

/** One account: name and one line, then its controls (DESIGN.md 10.5 rows). */
const AccountRowFrame = ({
  account,
  below,
  children,
  harnessIcon,
  meta,
}: {
  account: AiAccount;
  below?: ReactNode;
  children: ReactNode;
  harnessIcon: string;
  meta: string;
}) => (
  <li data-account={account.providerId}>
    <div className="hover:bg-surface-2 relative flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2 transition-colors has-[a[data-row]:focus-visible]:shadow-[inset_0_0_0_2px_var(--ring)]">
      <HarnessTile icon={harnessIcon} size={TILE_SIZE} />
      <span className="flex min-w-0 flex-1 basis-56 flex-col">
        <Link
          className="truncate text-base font-medium outline-none after:absolute after:inset-0"
          data-row
          resetScroll={false}
          search={{ harness: account.harnessId }}
          to={AI_ACCOUNTS_PATH}
        >
          {account.name}
        </Link>
        <span className="text-fg-3 text-sm">{meta}</span>
      </span>
      <span className="relative flex shrink-0 flex-wrap items-center justify-end gap-2">
        {children}
      </span>
    </div>
    {below ? <div className="px-3.5 pb-3">{below}</div> : null}
  </li>
);

interface RowProps {
  account: AiAccount;
  canManage: boolean;
  current: boolean;
  gateway: Gateway;
  harness: HarnessWithConnection | undefined;
  onChanged: () => void;
}

/** Claude, ChatGPT, Copilot: Handoff's sign-in plus the computer's login. */
const SubscriptionRow = ({
  account,
  canManage,
  current,
  gateway,
  harness,
  onChanged,
}: RowProps) => {
  const startLogin = useAction(api.llmGateway.login);
  const signOut = useAction(api.llmGateway.logout);
  const [login, setLogin] = useState<LoginView | null>(null);
  const [starting, setStarting] = useState(false);
  const provider = gateway.status?.providers.find(
    (row) => row.id === account.providerId
  );
  const state = stateOf(account, harness, provider);
  useLoginPoll(
    login,
    setLogin,
    {
      onDone: () => {
        toast.success("Signed in");
        onChanged();
      },
      onError: (message) => {
        toast.error(message ?? "Sign-in failed.");
      },
    },
    account.providerId
  );
  const signIn = useCallback(async () => {
    setStarting(true);
    try {
      const view = await startLogin({ provider: account.providerId });
      if (view.status === "error") {
        toast.error(view.message ?? "Sign-in failed.");
        return;
      }
      if (view.status === "done") {
        toast.success("Signed in");
        onChanged();
        return;
      }
      if (view.url) {
        openExternal(view.url);
      }
      setLogin(view);
    } catch (error) {
      toast.error(errorMessage(error, "Couldn't start the sign-in."));
    } finally {
      setStarting(false);
    }
  }, [account.providerId, onChanged, startLogin]);
  const remove = useCallback(async () => {
    try {
      await signOut({ provider: account.providerId });
      toast.success("Signed out");
      onChanged();
    } catch (error) {
      toast.error(errorMessage(error, "Couldn't sign out."));
    }
  }, [account.providerId, onChanged, signOut]);
  const cancel = useCallback(() => setLogin(null), []);
  // Until the runtime answers, what a click would do isn't known yet.
  const busy = starting || login !== null || !provider;
  const action =
    state.action === "sign-out" ? (
      <SignOutButton
        disabled={busy}
        onSignOut={remove}
        title={account.name}
        warning={
          provider?.fromComputer
            ? `Handoff and your agents stop using the ${account.name} login on this computer. Your own apps stay signed in. Sign in brings it back.`
            : undefined
        }
      />
    ) : (
      <Button disabled={busy} onClick={signIn} size="sm">
        {busy ? <Spinner /> : null}
        Sign in
      </Button>
    );
  return (
    <AccountRowFrame
      account={account}
      below={
        login?.status === "pending" ? (
          <LoginPanel login={login} onCancel={cancel} />
        ) : null
      }
      harnessIcon={harness?.icon ?? account.harnessId}
      meta={metaOf(account, state)}
    >
      <HandoffChoice
        account={account}
        canManage={canManage}
        current={current}
        ready={state.handoffReady}
      />
      <StateBadge state={state} />
      {canManage ? action : null}
    </AccountRowFrame>
  );
};

/** Google's CLIs: one login (the CLI's) for agents and Handoff. */
const GoogleRow = ({
  account,
  canManage,
  current,
  gateway,
  harness,
  onChanged,
}: RowProps) => (
  <GoogleCliAccount
    canManage={canManage}
    gateway={gateway}
    id={
      account.providerId as Extract<
        AccountProviderId,
        "google-antigravity" | "google-gemini-cli"
      >
    }
    onChange={onChanged}
  >
    {({ actions, description, keyForm, panels, provider }) => (
      <AccountRowFrame
        account={account}
        below={
          <>
            {panels}
            {keyForm}
          </>
        }
        harnessIcon={harness?.icon ?? account.harnessId}
        meta={description}
      >
        <HandoffChoice
          account={account}
          canManage={canManage}
          current={current}
          ready={provider.signedIn}
        />
        {actions}
      </AccountRowFrame>
    )}
  </GoogleCliAccount>
);

const isGoogle = (account: AiAccount): boolean =>
  account.providerId === "google-antigravity" ||
  account.providerId === "google-gemini-cli";

const ApiKeyRow = ({
  canManage,
  label,
  onRemove,
  onSave,
  placeholder,
  provider,
}: {
  canManage: boolean;
  label: string;
  onRemove: () => void;
  onSave: (key: string) => Promise<boolean>;
  placeholder: string;
  provider: GatewayProvider | undefined;
}) => {
  const [key, setKey] = useState("");
  const [pending, setPending] = useState(false);
  const inputId = useId();
  const onChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setKey(event.target.value),
    []
  );
  const onSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setPending(true);
      if (await onSave(key)) {
        setKey("");
      }
      setPending(false);
    },
    [key, onSave]
  );
  const hasKey = provider?.kind === "api_key";
  if (hasKey || !canManage) {
    return (
      <SettingsRow title={label}>
        {hasKey ? (
          <Badge variant="green">API key</Badge>
        ) : (
          <Badge variant="secondary">Not set</Badge>
        )}
        {hasKey && canManage ? (
          <Button onClick={onRemove} size="sm" variant="secondary">
            Remove
          </Button>
        ) : null}
      </SettingsRow>
    );
  }
  return (
    <SettingsRow htmlFor={inputId} title={label}>
      <form className="flex items-center gap-2" onSubmit={onSubmit}>
        <Input
          autoComplete="off"
          className="w-[220px]"
          id={inputId}
          onChange={onChange}
          placeholder={placeholder}
          type="password"
          value={key}
        />
        <Button disabled={pending || !key.trim()} size="sm" type="submit">
          {pending ? <Spinner /> : null}
          Save
        </Button>
      </form>
    </SettingsRow>
  );
};

/** Pay per use instead of a subscription: keys stay on this computer. */
const ApiKeys = ({
  canManage,
  gateway,
}: {
  canManage: boolean;
  gateway: Gateway;
}) => {
  const login = useAction(api.llmGateway.login);
  const logout = useAction(api.llmGateway.logout);
  const { refresh } = gateway;
  const save = (id: ProviderId) => async (apiKey: string) => {
    try {
      await login({ provider: id, apiKey });
      toast.success("API key saved");
      await refresh();
      return true;
    } catch (error) {
      toast.error(errorMessage(error, "Couldn't save the key."));
      return false;
    }
  };
  const remove = (id: ProviderId) => async () => {
    try {
      await logout({ provider: id });
      toast.success("API key removed");
      await refresh();
    } catch (error) {
      toast.error(errorMessage(error, "Couldn't remove the key."));
    }
  };
  return (
    <SettingsSection
      className="mt-9"
      description="No subscription? Handoff can pay per use with an API key instead. Keys stay on this computer."
      title="API keys"
    >
      {API_KEYS.map(({ id, label, placeholder }) => (
        <ApiKeyRow
          canManage={canManage}
          key={id}
          label={label}
          onRemove={remove(id)}
          onSave={save(id)}
          placeholder={placeholder}
          provider={gateway.status?.providers.find((row) => row.id === id)}
        />
      ))}
    </SettingsSection>
  );
};

/** Under the list: which account Handoff thinks with, in one line. */
const HandoffLine = ({
  current,
  ready,
}: {
  current: AiAccount | undefined;
  ready: boolean;
}) => {
  if (!current) {
    return null;
  }
  return (
    <p className="text-fg-3 mt-2 px-1 text-sm" data-handoff-account>
      {ready
        ? `Handoff thinks with ${current.name}. Pick another with Use for Handoff.`
        : `Handoff is set to think with ${current.name}, which isn't signed in. Sign in, or pick another account with Use for Handoff.`}
    </p>
  );
};

/** The page: the accounts, the agent sheet behind each, then API keys. */
export const AiAccountsSettings = ({
  harnessId,
  onClose,
}: {
  harnessId: string | undefined;
  onClose: () => void;
}) => {
  useReconcileConnections();
  const canManage = useCan("harness:manage");
  const gateway = useGatewayStatus();
  const harnesses = useHarnesses();
  const { data: handoffProvider } = useQuery(handoffAccountQuery);
  const { refresh: refreshLogins } = useRefreshHostLogins();
  const { refresh } = gateway;
  const onChanged = useCallback(() => {
    refresh().catch(() => undefined);
    refreshLogins().catch(() => undefined);
  }, [refresh, refreshLogins]);
  const harnessOf = (account: AiAccount) =>
    harnesses.find((harness) => harness.id === account.harnessId);
  const current = AI_ACCOUNTS.find(
    (account) => account.providerId === handoffProvider
  );
  const currentProvider = gateway.status?.providers.find(
    (row) => row.id === current?.providerId
  );
  const soon = harnesses.filter((item) => item.status === "coming-soon");
  return (
    <>
      <ul
        aria-label="AI accounts"
        className="bg-card divide-divider divide-y overflow-hidden rounded-xl border"
      >
        {AI_ACCOUNTS.map((account) => {
          const props: RowProps = {
            account,
            canManage,
            current: account.providerId === handoffProvider,
            gateway,
            harness: harnessOf(account),
            onChanged,
          };
          return isGoogle(account) ? (
            <GoogleRow key={account.providerId} {...props} />
          ) : (
            <SubscriptionRow key={account.providerId} {...props} />
          );
        })}
      </ul>
      {gateway.status ? (
        <HandoffLine
          current={current}
          ready={currentProvider?.signedIn ?? false}
        />
      ) : (
        <p className="text-fg-3 mt-2 flex items-center gap-2 px-1 text-sm">
          {gateway.loading ? <Spinner /> : null}
          {gateway.loading
            ? "Checking sign-ins…"
            : "The local runtime isn't answering."}
        </p>
      )}
      {soon.length > 0 ? (
        <p className="text-fg-3 mt-1 px-1 text-sm">
          Coming soon: {soon.map((item) => item.name).join(", ")}
        </p>
      ) : null}
      <ApiKeys canManage={canManage} gateway={gateway} />
      <HarnessSheet harnessId={harnessId} onClose={onClose} />
    </>
  );
};
