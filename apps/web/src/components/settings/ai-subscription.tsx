import { api } from "@handoff/backend/convex/_generated/api";
import {
  CheckmarkCircle02Icon,
  LinkSquare02Icon,
  ReloadIcon,
} from "@hugeicons/core-free-icons";
import { useAction } from "convex/react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { useCallback, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import {
  SettingsRow,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "#/components/ui/alert-dialog.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { errorMessage } from "#/lib/repositories.ts";
import { useCan } from "#/lib/workspace.ts";

// Settings > AI subscription (desktop app): sign the local runtime's LLM
// gateway in to a Claude / ChatGPT / Copilot subscription (browser OAuth),
// sign Google's CLIs in with their own Google sign-in (the runtime runs it),
// or save an API key. The browser can't reach the runtime, so every call
// goes through Convex actions (api.llmGateway.*), which call it with the
// service secret.

type Status = typeof api.llmGateway.status._returnType;
type Provider = Status["providers"][number];
type LoginView = typeof api.llmGateway.login._returnType;
type ProviderId =
  | "anthropic"
  | "openai-codex"
  | "github-copilot"
  | "google-antigravity"
  | "google-gemini-cli"
  | "openai"
  | "openrouter";

const POLL_MS = 2000;

/** Subscriptions, in the order people look for them. */
const SUBSCRIPTIONS: readonly { id: ProviderId; hint: string }[] = [
  { id: "anthropic", hint: "Claude Pro or Max." },
  { id: "openai-codex", hint: "ChatGPT Plus or Pro (Codex models)." },
  { id: "github-copilot", hint: "Any GitHub Copilot plan." },
];

interface CliLogin {
  hint: string;
  id: ProviderId;
  /** The official install page ("Install" when the CLI isn't found). */
  installUrl: string;
  /** Shown when it isn't installed. */
  missing: string;
  /** Shown when it isn't installed but the desktop app is. */
  missingWithApp?: string;
  /** Sign-out confirmation, when it signs out more than this row. */
  signOutWarning?: string;
}

/**
 * Google: its CLIs' own Google sign-in on this computer (the gateway runs
 * the CLIs). "Sign in" runs the CLI's sign-in, which opens the browser.
 */
const CLI_LOGINS: readonly CliLogin[] = [
  {
    id: "google-antigravity",
    hint: "Google AI Pro or Ultra (Gemini Neon, Hydrogen), through the Antigravity CLI.",
    installUrl: "https://antigravity.google/docs/cli/install",
    missing:
      "Install the Antigravity CLI (agy), then sign in here. Already installed? Press Refresh.",
    missingWithApp:
      "Found the Antigravity app, but not its CLI (agy). Install the CLI: it uses the app's sign-in, so it's signed in right away.",
    signOutWarning:
      "This signs out the Antigravity CLI on this computer. The Antigravity app shares that sign-in, so it signs out too.",
  },
  {
    id: "google-gemini-cli",
    hint: "Gemini Code Assist or a Gemini API key, through Gemini CLI.",
    installUrl: "https://geminicli.com/docs/get-started/installation/",
    missing:
      "Gemini CLI isn't installed yet (Handoff installs it on start). Install it yourself, or press Refresh in a minute.",
  },
];

const isCliLogin = (id: ProviderId): boolean =>
  CLI_LOGINS.some((login) => login.id === id);

const API_KEYS: readonly {
  id: ProviderId;
  label: string;
  placeholder: string;
}[] = [
  { id: "anthropic", label: "Anthropic API key", placeholder: "sk-ant-…" },
  { id: "openai", label: "OpenAI API key", placeholder: "sk-…" },
  { id: "openrouter", label: "OpenRouter API key", placeholder: "sk-or-…" },
];

/** Opens the sign-in page; the desktop shell sends it to the system browser. */
const openExternal = (url: string) => {
  window.open(url, "_blank", "noopener,noreferrer");
};

const useGatewayStatus = () => {
  const load = useAction(api.llmGateway.status);
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setStatus(await load({}));
    } catch (error) {
      toast.error(errorMessage(error, "Couldn't read the sign-in status."));
    } finally {
      setLoading(false);
    }
  }, [load]);
  useEffect(() => {
    refresh().catch(() => undefined);
  }, [refresh]);
  return { status, loading, refresh };
};

const StatusBadge = ({ provider }: { provider: Provider | undefined }) => {
  if (!provider?.signedIn) {
    return <Badge variant="secondary">Not signed in</Badge>;
  }
  return (
    <Badge variant="green">
      <Icon icon={CheckmarkCircle02Icon} />
      {provider.kind === "api_key" ? "API key" : "Signed in"}
    </Badge>
  );
};

/** Polls a pending sign-in until it is done or failed. */
const useLoginPoll = (
  login: LoginView | null,
  setLogin: (view: LoginView | null) => void,
  onDone: () => void
) => {
  const poll = useAction(api.llmGateway.loginStatus);
  const loginId = login?.status === "pending" ? login.loginId : undefined;
  useEffect(() => {
    if (!loginId) {
      return;
    }
    const timer = setInterval(() => {
      poll({ loginId })
        .then((view) => {
          if (view.status === "pending") {
            setLogin(view);
            return;
          }
          setLogin(null);
          if (view.status === "done") {
            toast.success("Signed in");
            onDone();
          } else {
            toast.error(view.message ?? "Sign-in failed.");
          }
        })
        .catch((error: unknown) => {
          setLogin(null);
          toast.error(errorMessage(error, "Sign-in failed."));
        });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [loginId, poll, setLogin, onDone]);
};

const CodeForm = ({ loginId }: { loginId: string }) => {
  const submit = useAction(api.llmGateway.submitLoginCode);
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const inputId = useId();
  const onChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setCode(event.target.value),
    []
  );
  const onSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setPending(true);
      try {
        await submit({ loginId, code });
        setCode("");
      } catch (error) {
        toast.error(errorMessage(error, "Couldn't send the code."));
      } finally {
        setPending(false);
      }
    },
    [code, loginId, submit]
  );
  return (
    <form className="mt-3 flex flex-col gap-1.5" onSubmit={onSubmit}>
      <label className="text-fg-2 text-sm" htmlFor={inputId}>
        Didn't come back on its own? Paste the code or the final page address
        here.
      </label>
      <div className="flex items-center gap-2">
        <Input
          autoComplete="off"
          className="max-w-[360px]"
          id={inputId}
          onChange={onChange}
          placeholder="Code or redirect URL"
          value={code}
        />
        <Button
          disabled={pending || !code.trim()}
          type="submit"
          variant="secondary"
        >
          {pending ? <Spinner /> : null}
          Send
        </Button>
      </div>
    </form>
  );
};

const LoginPanel = ({
  codeWhenAsked = false,
  login,
  onCancel,
}: {
  /** Only offer the code field once the flow asks for a code. */
  codeWhenAsked?: boolean;
  login: LoginView;
  onCancel: () => void;
}) => (
  <div className="bg-sunken mt-2 rounded-md border p-3.5">
    <div className="flex items-center gap-2 text-base font-medium">
      <Spinner />
      Waiting for you to sign in in your browser…
    </div>
    {login.instructions ? (
      <p className="text-fg-2 mt-1 text-sm">{login.instructions}</p>
    ) : null}
    {login.userCode ? (
      <p className="text-fg-2 mt-2 text-sm">
        Enter this code on the page:{" "}
        <span className="text-foreground font-mono text-base tracking-wider">
          {login.userCode}
        </span>
      </p>
    ) : null}
    <div className="mt-2.5 flex flex-wrap items-center gap-2">
      {login.url ? (
        <Button asChild size="sm" variant="secondary">
          <a href={login.url} rel="noopener noreferrer" target="_blank">
            Open sign-in page
            <Icon icon={LinkSquare02Icon} />
          </a>
        </Button>
      ) : null}
      <Button onClick={onCancel} size="sm" variant="ghost">
        Cancel
      </Button>
    </div>
    {login.loginId && !login.userCode && (login.needsCode || !codeWhenAsked) ? (
      <CodeForm loginId={login.loginId} />
    ) : null}
  </div>
);

const SubscriptionRow = ({
  hint,
  provider,
  busy,
  canManage,
  onSignIn,
  onSignOut,
}: {
  busy: boolean;
  canManage: boolean;
  hint: string;
  onSignIn: () => void;
  onSignOut: () => void;
  provider: Provider;
}) => {
  const action = provider.signedIn ? (
    <Button disabled={busy} onClick={onSignOut} size="sm" variant="secondary">
      Sign out
    </Button>
  ) : (
    <Button disabled={busy} onClick={onSignIn} size="sm">
      {busy ? <Spinner /> : null}
      Sign in
    </Button>
  );
  return (
    <SettingsRow description={hint} title={provider.label}>
      <StatusBadge provider={provider} />
      {canManage ? action : null}
    </SettingsRow>
  );
};

const SignOutButton = ({
  disabled,
  onSignOut,
  title,
  warning,
}: {
  disabled: boolean;
  onSignOut: () => void;
  title: string;
  warning?: string;
}) => {
  if (!warning) {
    return (
      <Button
        disabled={disabled}
        onClick={onSignOut}
        size="sm"
        variant="secondary"
      >
        Sign out
      </Button>
    );
  }
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button disabled={disabled} size="sm" variant="secondary">
          Sign out
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Sign out of {title}?</AlertDialogTitle>
          <AlertDialogDescription>{warning}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onSignOut}>Sign out</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

/** What a Google CLI row says under its name. */
const cliDescription = (login: CliLogin, provider: Provider): string => {
  if (!provider.cli?.installed) {
    return provider.cli?.appInstalled && login.missingWithApp
      ? login.missingWithApp
      : login.missing;
  }
  if (provider.signedIn && provider.cli.account) {
    return `${login.hint} Signed in as ${provider.cli.account}.`;
  }
  return login.hint;
};

const CliLoginRow = ({
  busy,
  canManage,
  login,
  onSignIn,
  onSignOut,
  provider,
}: {
  busy: boolean;
  canManage: boolean;
  login: CliLogin;
  onSignIn: () => void;
  onSignOut: () => void;
  provider: Provider;
}) => {
  const installed = provider.cli?.installed === true;
  let badge = <StatusBadge provider={provider} />;
  let action: ReactNode = null;
  if (!installed) {
    badge = <Badge variant="secondary">Not installed</Badge>;
    action = (
      <Button asChild size="sm" variant="secondary">
        <a href={login.installUrl} rel="noopener noreferrer" target="_blank">
          Install
          <Icon icon={LinkSquare02Icon} />
        </a>
      </Button>
    );
  } else if (!provider.signedIn) {
    action = (
      <Button disabled={busy} onClick={onSignIn} size="sm">
        {busy ? <Spinner /> : null}
        Sign in
      </Button>
    );
  } else if (provider.kind !== "api_key") {
    action = (
      <SignOutButton
        disabled={busy}
        onSignOut={onSignOut}
        title={provider.label}
        warning={login.signOutWarning}
      />
    );
  }
  return (
    <SettingsRow
      description={cliDescription(login, provider)}
      title={provider.label}
    >
      {badge}
      {canManage || !installed ? action : null}
    </SettingsRow>
  );
};

const ApiKeyRow = ({
  label,
  placeholder,
  provider,
  canManage,
  onSave,
  onRemove,
}: {
  canManage: boolean;
  label: string;
  onRemove: () => void;
  onSave: (key: string) => Promise<boolean>;
  placeholder: string;
  provider: Provider | undefined;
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
        <StatusBadge provider={provider} />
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

/** The whole section: subscriptions, API keys, and the fallback model. */
export const AiSubscriptionSettings = () => {
  const canManage = useCan("harness:manage");
  const { status, loading, refresh } = useGatewayStatus();
  const startLogin = useAction(api.llmGateway.login);
  const signOut = useAction(api.llmGateway.logout);
  const [login, setLogin] = useState<LoginView | null>(null);
  const [loginProvider, setLoginProvider] = useState<ProviderId | null>(null);
  const [starting, setStarting] = useState<ProviderId | null>(null);
  const onLoginDone = useCallback(() => {
    refresh().catch(() => undefined);
  }, [refresh]);
  useLoginPoll(login, setLogin, onLoginDone);

  const providerOf = (id: ProviderId) =>
    status?.providers.find((provider) => provider.id === id);

  const signIn = (id: ProviderId) => async () => {
    setStarting(id);
    try {
      const view = await startLogin({ provider: id });
      if (view.status === "error") {
        toast.error(view.message ?? "Sign-in failed.");
        return;
      }
      if (view.status === "done") {
        toast.success("Signed in");
        onLoginDone();
        return;
      }
      // A Google CLI opens the browser itself.
      if (view.url && !isCliLogin(id)) {
        openExternal(view.url);
      }
      setLoginProvider(id);
      setLogin(view);
    } catch (error) {
      toast.error(errorMessage(error, "Couldn't start the sign-in."));
    } finally {
      setStarting(null);
    }
  };

  const remove = (id: ProviderId) => async () => {
    try {
      await signOut({ provider: id });
      toast.success("Signed out");
      onLoginDone();
    } catch (error) {
      toast.error(errorMessage(error, "Couldn't sign out."));
    }
  };

  const saveKey = (id: ProviderId) => async (apiKey: string) => {
    try {
      await startLogin({ provider: id, apiKey });
      toast.success("API key saved");
      onLoginDone();
      return true;
    } catch (error) {
      toast.error(errorMessage(error, "Couldn't save the key."));
      return false;
    }
  };

  const cancelLogin = useCallback(() => setLogin(null), []);

  if (!status) {
    return (
      <div className="text-fg-3 flex items-center gap-2 text-sm">
        {loading ? <Spinner /> : null}
        {loading ? "Checking sign-ins…" : "The local runtime isn't answering."}
      </div>
    );
  }

  return (
    <>
      <SettingsSection
        description="The orchestrator runs on your own subscription: no API key or credits needed. Sign in once; every orchestrator in this app uses it."
        title="Subscriptions"
      >
        {SUBSCRIPTIONS.map(({ id, hint }) => {
          const provider = providerOf(id);
          if (!provider) {
            return null;
          }
          return (
            <div key={id}>
              <SubscriptionRow
                busy={
                  starting === id || (login !== null && loginProvider === id)
                }
                canManage={canManage}
                hint={hint}
                onSignIn={signIn(id)}
                onSignOut={remove(id)}
                provider={provider}
              />
              {login?.status === "pending" && loginProvider === id ? (
                <LoginPanel login={login} onCancel={cancelLogin} />
              ) : null}
            </div>
          );
        })}
      </SettingsSection>
      <SettingsSection
        description={
          <span className="flex items-center gap-1.5">
            Your Google plan runs through Google's own CLI on this computer,
            with its Google sign-in.
            <Button
              aria-label="Refresh Google sign-ins"
              disabled={loading}
              onClick={refresh}
              size="icon-xs"
              title="Refresh"
              variant="ghost"
            >
              {loading ? <Spinner /> : <Icon icon={ReloadIcon} />}
            </Button>
          </span>
        }
        title="Google"
      >
        {CLI_LOGINS.map((cliLogin) => {
          const { id } = cliLogin;
          const provider = providerOf(id);
          if (!provider) {
            return null;
          }
          return (
            <div key={id}>
              <CliLoginRow
                busy={
                  starting === id || (login !== null && loginProvider === id)
                }
                canManage={canManage}
                login={cliLogin}
                onSignIn={signIn(id)}
                onSignOut={remove(id)}
                provider={provider}
              />
              {login?.status === "pending" && loginProvider === id ? (
                <LoginPanel
                  codeWhenAsked
                  login={login}
                  onCancel={cancelLogin}
                />
              ) : null}
            </div>
          );
        })}
      </SettingsSection>
      <SettingsSection
        description="Pay per token instead. Keys stay on this computer."
        title="API keys"
      >
        {API_KEYS.map(({ id, label, placeholder }) => (
          <ApiKeyRow
            canManage={canManage}
            key={id}
            label={label}
            onRemove={remove(id)}
            onSave={saveKey(id)}
            placeholder={placeholder}
            provider={providerOf(id)}
          />
        ))}
      </SettingsSection>
      <div className="text-fg-3 mt-4 flex items-center gap-2 text-sm">
        <span>
          {status.defaultModel
            ? `Models you aren't signed in for fall back to ${status.defaultModel}.`
            : "Sign in to one of these to run orchestrators."}
        </span>
        <Button
          aria-label="Refresh"
          disabled={loading}
          onClick={refresh}
          size="icon-xs"
          variant="ghost"
        >
          <Icon icon={ReloadIcon} />
        </Button>
      </div>
    </>
  );
};
