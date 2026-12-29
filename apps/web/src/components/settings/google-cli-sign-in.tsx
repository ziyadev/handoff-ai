import { api } from "@handoff/backend/convex/_generated/api";
import {
  Alert02Icon,
  CheckmarkCircle02Icon,
  Download04Icon,
  LinkSquare02Icon,
} from "@hugeicons/core-free-icons";
import { useAction } from "convex/react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { useCallback, useId, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import type {
  Gateway,
  GatewayProvider,
  LoginView,
} from "#/components/settings/gateway-sign-in.tsx";
import {
  LoginPanel,
  SignOutButton,
  StatusBadge,
  useGatewayStatus,
  useLoginPoll,
} from "#/components/settings/gateway-sign-in.tsx";
import { SettingsRow } from "#/components/settings/settings-page.tsx";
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
import { cn } from "#/lib/utils.ts";
import { useCan } from "#/lib/workspace.ts";

// Google's CLIs on this computer (desktop app): Install (Google's official
// installer, run by the runtime), Sign in (the CLI's own Google sign-in,
// which opens the browser), Signed in + Sign out. One control, used by
// Settings > AI accounts, onboarding and the Agents catalog.

export type GoogleCliProviderId = "google-antigravity" | "google-gemini-cli";

/** The coding agent (harness) each Google CLI runs. */
export const GOOGLE_CLI_PROVIDER_OF: Readonly<
  Record<string, GoogleCliProviderId>
> = {
  antigravity: "google-antigravity",
  "gemini-cli": "google-gemini-cli",
};

interface CliLogin {
  /** Install it here with Google's official installer. */
  canInstall: boolean;
  /** The official install guide (the fallback when installing fails). */
  docsUrl: string;
  hint: string;
  id: GoogleCliProviderId;
  /** Shown when it isn't installed. */
  missing: string;
  /** Shown when it isn't installed but the desktop app is. */
  missingWithApp?: string;
  /** Sign-out confirmation, when it signs out more than this row. */
  signOutWarning?: string;
}

/** Google: its CLIs' own Google sign-in on this computer. */
export const CLI_LOGINS: readonly CliLogin[] = [
  {
    id: "google-antigravity",
    canInstall: true,
    hint: "Google AI Pro or Ultra (Gemini Neon, Hydrogen), through the Antigravity CLI.",
    docsUrl: "https://antigravity.google/docs/cli/install",
    missing:
      "Install the Antigravity CLI (agy) from Google, then sign in here. Already installed? Press Refresh.",
    missingWithApp:
      "Found the Antigravity app, but not its CLI (agy). Install the CLI: it uses the app's sign-in, so it's signed in right away.",
    signOutWarning:
      "This signs out the Antigravity CLI on this computer. The Antigravity app shares that sign-in, so it signs out too.",
  },
  {
    id: "google-gemini-cli",
    canInstall: false,
    hint: "Gemini Code Assist or a Gemini API key, through Gemini CLI.",
    docsUrl: "https://geminicli.com/docs/get-started/installation/",
    missing:
      "Gemini CLI isn't installed yet (Handoff installs it on start). Install it yourself, or press Refresh in a minute.",
  },
];

const cliLoginOf = (id: GoogleCliProviderId): CliLogin =>
  CLI_LOGINS.find((login) => login.id === id) ?? CLI_LOGINS[0];

/** What a Google CLI row says under its name. */
const cliDescription = (login: CliLogin, provider: GatewayProvider): string => {
  if (provider.cli?.problem && !provider.signedIn) {
    return provider.cli.problem;
  }
  if (!provider.cli?.installed) {
    return provider.cli?.appInstalled && login.missingWithApp
      ? login.missingWithApp
      : login.missing;
  }
  if (provider.cli.keySaved) {
    return `${login.hint} Runs on the Gemini API key saved in Settings.`;
  }
  if (provider.signedIn && provider.cli.account) {
    return `${login.hint} Signed in as ${provider.cli.account}.`;
  }
  return login.hint;
};

const ANTIGRAVITY = "google-antigravity";

/** The check after a sign-in: a real request, as an agent makes it. */
type CliCheck =
  | { status: "checking" }
  | { message: string; status: "ok" | "error" };

/**
 * The last check per CLI, shared by every place that shows its row (the
 * Settings list and the agent panel over it), so they never disagree.
 */
const checks = new Map<GoogleCliProviderId, CliCheck | null>();
const checkListeners = new Set<() => void>();
const setSharedCheck = (id: GoogleCliProviderId, next: CliCheck | null) => {
  checks.set(id, next);
  for (const listener of checkListeners) {
    listener();
  }
};
const subscribeChecks = (listener: () => void) => {
  checkListeners.add(listener);
  return () => {
    checkListeners.delete(listener);
  };
};

const useSharedCheck = (id: GoogleCliProviderId) => {
  const check = useSyncExternalStore(
    subscribeChecks,
    () => checks.get(id) ?? null,
    () => null
  );
  const setCheck = useCallback(
    (next: CliCheck | null) => setSharedCheck(id, next),
    [id]
  );
  return [check, setCheck] as const;
};

/** Starting, running and finishing a Google CLI's install and sign-in. */
const useGoogleCli = (
  id: GoogleCliProviderId,
  gateway: Gateway,
  onChange?: () => void
) => {
  const startLogin = useAction(api.llmGateway.login);
  const startInstall = useAction(api.llmGateway.installCli);
  const logout = useAction(api.llmGateway.logout);
  const verifyCli = useAction(api.llmGateway.verifyCli);
  const [run, setRun] = useState<LoginView | null>(null);
  const [starting, setStarting] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const [check, setCheck] = useSharedCheck(id);
  const { refresh } = gateway;

  const changed = useCallback(async () => {
    const next = await refresh();
    onChange?.();
    return next?.providers.find((provider) => provider.id === id);
  }, [id, onChange, refresh]);

  /**
   * One real request through the CLI, exactly as an agent runs it: only a
   * reply shows "Connected · verified".
   */
  const verify = useCallback(async () => {
    setCheck({ status: "checking" });
    try {
      const result = await verifyCli({ provider: id });
      setCheck(
        result.ok
          ? { status: "ok", message: result.message }
          : { status: "error", message: result.message }
      );
    } catch (error) {
      setCheck({
        status: "error",
        message: errorMessage(error, "Couldn't check the sign-in."),
      });
    }
    await changed();
  }, [changed, id, setCheck, verifyCli]);

  const signIn = useCallback(async () => {
    setStarting(true);
    try {
      const view = await startLogin({ provider: id });
      if (view.status === "error") {
        toast.error(view.message ?? "Sign-in failed.");
        return;
      }
      if (view.status === "done") {
        toast.success("Signed in");
        await changed();
        await verify();
        return;
      }
      // The CLI opens the browser itself.
      setRun(view);
    } catch (error) {
      toast.error(errorMessage(error, "Couldn't start the sign-in."));
    } finally {
      setStarting(false);
    }
  }, [changed, id, startLogin, verify]);

  const install = useCallback(async () => {
    if (id !== ANTIGRAVITY) {
      return;
    }
    setInstallError(null);
    setStarting(true);
    try {
      const view = await startInstall({ provider: id });
      if (view.status === "error") {
        setInstallError(view.message ?? "The install failed.");
        return;
      }
      setRun(view);
    } catch (error) {
      setInstallError(errorMessage(error, "Couldn't start the installer."));
    } finally {
      setStarting(false);
    }
  }, [id, startInstall]);

  useLoginPoll(run, setRun, {
    onDone: (view) => {
      if (view.task !== "install") {
        toast.success("Signed in");
        verify().catch(() => undefined);
        return;
      }
      toast.success("Antigravity CLI installed");
      // Installed: sign it in, unless it already shares a sign-in.
      changed()
        .then((provider) =>
          provider && !provider.signedIn ? signIn() : undefined
        )
        .catch(() => undefined);
    },
    onError: (message) => {
      if (run?.task === "install") {
        setInstallError(message ?? "The install failed.");
        return;
      }
      toast.error(message ?? "Sign-in failed.");
    },
  });

  const signOut = useCallback(async () => {
    try {
      await logout({ provider: id });
      setCheck(null);
      toast.success("Signed out");
      await changed();
    } catch (error) {
      toast.error(errorMessage(error, "Couldn't sign out."));
    }
  }, [changed, id, logout, setCheck]);

  const saveKey = useCallback(
    async (apiKey: string) => {
      try {
        await startLogin({ provider: id, apiKey });
        toast.success("API key saved");
        await changed();
        return true;
      } catch (error) {
        toast.error(errorMessage(error, "Couldn't save the key."));
        return false;
      }
    },
    [changed, id, startLogin]
  );

  const cancel = useCallback(() => setRun(null), []);
  const dismissError = useCallback(() => setInstallError(null), []);
  const dismissCheck = useCallback(() => setCheck(null), [setCheck]);

  return {
    busy: starting || run !== null || check?.status === "checking",
    cancel,
    check,
    dismissCheck,
    verify,
    dismissError,
    install,
    installError,
    run,
    saveKey,
    signIn,
    signOut,
  };
};

type GoogleCli = ReturnType<typeof useGoogleCli>;

const INSTALL_TITLE =
  "Install Google's Antigravity CLI from antigravity.google?";

/** "Install", after a confirmation: Handoff runs Google's installer. */
const InstallButton = ({
  busy,
  onInstall,
}: {
  busy: boolean;
  onInstall: () => void;
}) => (
  <AlertDialog>
    <AlertDialogTrigger asChild>
      <Button disabled={busy} size="sm">
        {busy ? <Spinner /> : <Icon icon={Download04Icon} />}
        Install
      </Button>
    </AlertDialogTrigger>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{INSTALL_TITLE}</AlertDialogTitle>
        <AlertDialogDescription>
          Handoff downloads and runs Google's official installer. It puts the
          Antigravity CLI (agy) in your user folder, with no admin rights
          needed, then you sign in with Google.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction onClick={onInstall}>Install</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
);

const DocsLink = ({ href, label }: { href: string; label: string }) => (
  <Button asChild size="sm" variant="secondary">
    <a href={href} rel="noopener noreferrer" target="_blank">
      {label}
      <Icon icon={LinkSquare02Icon} />
    </a>
  </Button>
);

/** Badge and button for a Google CLI: Install, Sign in or Sign out. */
const GoogleCliActions = ({
  canManage,
  cli,
  login,
  provider,
}: {
  canManage: boolean;
  cli: GoogleCli;
  login: CliLogin;
  provider: GatewayProvider;
}) => {
  const installed = provider.cli?.installed === true;
  if (!installed) {
    const canInstall =
      canManage && login.canInstall && provider.cli?.canInstall === true;
    return (
      <>
        <Badge variant="secondary">Not installed</Badge>
        {canInstall ? (
          <InstallButton busy={cli.busy} onInstall={cli.install} />
        ) : (
          <DocsLink href={login.docsUrl} label="Install" />
        )}
      </>
    );
  }
  const reconnect = !provider.signedIn && Boolean(provider.cli?.problem);
  let action: ReactNode = null;
  if (!provider.signedIn) {
    action = (
      <Button disabled={cli.busy} onClick={cli.signIn} size="sm">
        {cli.busy ? <Spinner /> : null}
        {reconnect ? "Sign in again" : "Sign in"}
      </Button>
    );
  } else if (provider.kind !== "api_key") {
    action = (
      <SignOutButton
        disabled={cli.busy}
        onSignOut={cli.signOut}
        title={provider.label}
        warning={login.signOutWarning}
      />
    );
  }
  const check =
    provider.signedIn && cli.check?.status !== "checking" ? (
      <Button
        disabled={cli.busy}
        onClick={cli.verify}
        size="sm"
        variant="ghost"
      >
        Check
      </Button>
    ) : null;
  return (
    <>
      <CliBadge check={cli.check} provider={provider} reconnect={reconnect} />
      {canManage ? check : null}
      {canManage ? action : null}
    </>
  );
};

/** Signed in, verified by a real request, or waiting to be reconnected. */
const CliBadge = ({
  check,
  provider,
  reconnect,
}: {
  check: CliCheck | null;
  provider: GatewayProvider;
  reconnect: boolean;
}) => {
  if (reconnect) {
    return <Badge variant="amber">Needs sign-in</Badge>;
  }
  if (provider.signedIn && check?.status === "ok") {
    return (
      <Badge variant="green">
        <Icon icon={CheckmarkCircle02Icon} />
        Connected · verified
      </Badge>
    );
  }
  return <StatusBadge provider={provider} />;
};

/** The installer at work: its last line. */
const InstallPanel = ({
  onCancel,
  view,
}: {
  onCancel: () => void;
  view: LoginView;
}) => (
  <div className="bg-sunken mt-2 rounded-md border p-3.5" role="status">
    <div className="flex items-center gap-2 text-base font-medium">
      <Spinner />
      Installing the Antigravity CLI…
    </div>
    <p className="text-fg-2 mt-1 truncate font-mono text-xs">
      {view.progress ?? "Starting Google's installer…"}
    </p>
    <Button className="mt-2.5" onClick={onCancel} size="sm" variant="ghost">
      Hide
    </Button>
  </div>
);

/** The install failed: why, the install guide, and Try again. */
const InstallErrorPanel = ({
  docsUrl,
  message,
  onDismiss,
  onRetry,
}: {
  docsUrl: string;
  message: string;
  onDismiss: () => void;
  onRetry: () => void;
}) => (
  <div className="bg-sunken mt-2 rounded-md border p-3.5" role="alert">
    <div className="flex items-start gap-2">
      <Icon className="text-amber mt-0.5 size-4 shrink-0" icon={Alert02Icon} />
      <div className="min-w-0">
        <p className="text-base font-medium">Couldn't install the CLI</p>
        <p className="text-fg-2 mt-0.5 text-sm break-words" data-selectable="">
          {message}
        </p>
      </div>
    </div>
    <div className="mt-2.5 flex flex-wrap items-center gap-2">
      <Button onClick={onRetry} size="sm" variant="secondary">
        Try again
      </Button>
      <DocsLink href={docsUrl} label="Open install guide" />
      <Button onClick={onDismiss} size="sm" variant="ghost">
        Dismiss
      </Button>
    </div>
  </div>
);

/** The check after signing in failed: why, and Sign in again. */
const CheckErrorPanel = ({
  message,
  onDismiss,
  onRetry,
}: {
  message: string;
  onDismiss: () => void;
  onRetry: () => void;
}) => (
  <div className="bg-sunken mt-2 rounded-md border p-3.5" role="alert">
    <div className="flex items-start gap-2">
      <Icon className="text-amber mt-0.5 size-4 shrink-0" icon={Alert02Icon} />
      <div className="min-w-0">
        <p className="text-base font-medium">
          Your agents can't use this sign-in yet
        </p>
        <p className="text-fg-2 mt-0.5 text-sm break-words" data-selectable="">
          {message}
        </p>
      </div>
    </div>
    <div className="mt-2.5 flex flex-wrap items-center gap-2">
      <Button onClick={onRetry} size="sm" variant="secondary">
        Sign in again
      </Button>
      <Button onClick={onDismiss} size="sm" variant="ghost">
        Dismiss
      </Button>
    </div>
  </div>
);

/** Under a Google CLI: the install or sign-in at work, or why it failed. */
const GoogleCliPanels = ({
  cli,
  login,
}: {
  cli: GoogleCli;
  login: CliLogin;
}) => {
  if (cli.run?.status === "pending") {
    return cli.run.task === "install" ? (
      <InstallPanel onCancel={cli.cancel} view={cli.run} />
    ) : (
      <LoginPanel codeWhenAsked login={cli.run} onCancel={cli.cancel} />
    );
  }
  if (cli.check?.status === "checking") {
    return (
      <div className="bg-sunken mt-2 rounded-md border p-3.5" role="status">
        <div className="flex items-center gap-2 text-base font-medium">
          <Spinner />
          Checking that your agents can use it…
        </div>
        <p className="text-fg-2 mt-1 text-sm">
          Handoff asks Google one tiny question, the way an agent does.
        </p>
      </div>
    );
  }
  if (cli.check?.status === "error") {
    return (
      <CheckErrorPanel
        message={cli.check.message}
        onDismiss={cli.dismissCheck}
        onRetry={cli.signIn}
      />
    );
  }
  if (cli.installError) {
    return (
      <InstallErrorPanel
        docsUrl={login.docsUrl}
        message={cli.installError}
        onDismiss={cli.dismissError}
        onRetry={cli.install}
      />
    );
  }
  return null;
};

/** One CLI's row in a settings group. */
export const GoogleCliRow = ({
  canManage,
  gateway,
  id,
}: {
  canManage: boolean;
  gateway: Gateway;
  id: GoogleCliProviderId;
}) => {
  const cli = useGoogleCli(id, gateway);
  const login = cliLoginOf(id);
  const provider = gateway.status?.providers.find((row) => row.id === id);
  if (!provider) {
    return null;
  }
  return (
    <div>
      <SettingsRow
        description={cliDescription(login, provider)}
        title={provider.label}
      >
        <GoogleCliActions
          canManage={canManage}
          cli={cli}
          login={login}
          provider={provider}
        />
      </SettingsRow>
      <GoogleCliPanels cli={cli} login={login} />
    </div>
  );
};

/** Gemini CLI on a Gemini API key instead of a Google sign-in. */
const GeminiKeyForm = ({
  onSave,
}: {
  onSave: (key: string) => Promise<boolean>;
}) => {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [pending, setPending] = useState(false);
  const inputId = useId();
  const onChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setKey(event.target.value),
    []
  );
  const onOpen = useCallback(() => setOpen(true), []);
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
  if (!open) {
    return (
      <Button
        className="text-fg-2 mt-1.5 -ml-2"
        onClick={onOpen}
        size="sm"
        variant="ghost"
      >
        Use a Gemini API key instead
      </Button>
    );
  }
  return (
    <form className="mt-2.5 flex flex-col gap-1.5" onSubmit={onSubmit}>
      <label className="text-fg-2 text-sm" htmlFor={inputId}>
        Gemini API key (from Google AI Studio). It stays on this computer.
      </label>
      <div className="flex items-center gap-2">
        <Input
          autoComplete="off"
          className="max-w-[260px]"
          id={inputId}
          onChange={onChange}
          placeholder="AIza…"
          type="password"
          value={key}
        />
        <Button disabled={pending || !key.trim()} size="sm" type="submit">
          {pending ? <Spinner /> : null}
          Save
        </Button>
      </div>
    </form>
  );
};

/**
 * One Google CLI's sign-in on its own (onboarding, the Agents catalog):
 * reads the runtime's status itself; `onChange` after it signs in or out.
 */
export const GoogleCliSignIn = ({
  className,
  id,
  onChange,
}: {
  className?: string;
  id: GoogleCliProviderId;
  onChange?: () => void;
}) => {
  const canManage = useCan("harness:manage");
  const gateway = useGatewayStatus();
  const cli = useGoogleCli(id, gateway, onChange);
  const login = cliLoginOf(id);
  const provider = gateway.status?.providers.find((row) => row.id === id);
  if (!provider) {
    return (
      <div
        className={cn("text-fg-3 flex items-center gap-2 text-sm", className)}
      >
        {gateway.loading ? <Spinner /> : null}
        {gateway.loading
          ? "Checking the sign-in…"
          : "The local runtime isn't answering."}
      </div>
    );
  }
  const offerKey =
    id === "google-gemini-cli" &&
    canManage &&
    provider.cli?.installed === true &&
    !provider.signedIn &&
    cli.run === null;
  return (
    <section aria-label={`${provider.label} sign-in`} className={className}>
      <div className="flex items-center gap-3 max-sm:flex-col max-sm:items-start">
        <p className="text-fg-2 min-w-0 flex-1 text-sm">
          {cliDescription(login, provider)}
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <GoogleCliActions
            canManage={canManage}
            cli={cli}
            login={login}
            provider={provider}
          />
        </div>
      </div>
      <GoogleCliPanels cli={cli} login={login} />
      {offerKey ? <GeminiKeyForm onSave={cli.saveKey} /> : null}
    </section>
  );
};

/** What Settings > AI accounts puts in a Google account's row. */
export interface GoogleCliParts {
  /** Badge, Check and Install / Sign in / Sign out. */
  actions: ReactNode;
  /** One line on what to do, or who is signed in. */
  description: string;
  /** Gemini CLI: "Use a Gemini API key instead", when it isn't signed in. */
  keyForm: ReactNode;
  /** Under the row: the sign-in or install at work, or why it failed. */
  panels: ReactNode;
  provider: GatewayProvider;
}

/**
 * A Google CLI's controls for a row someone else lays out (Settings > AI
 * accounts), on a gateway status shared with the other rows.
 */
export const GoogleCliAccount = ({
  canManage,
  children,
  gateway,
  id,
  onChange,
}: {
  canManage: boolean;
  children: (parts: GoogleCliParts) => ReactNode;
  gateway: Gateway;
  id: GoogleCliProviderId;
  onChange?: () => void;
}) => {
  const cli = useGoogleCli(id, gateway, onChange);
  const login = cliLoginOf(id);
  const provider = gateway.status?.providers.find((row) => row.id === id);
  if (!provider) {
    return null;
  }
  const offerKey =
    id === "google-gemini-cli" &&
    canManage &&
    provider.cli?.installed === true &&
    !provider.signedIn &&
    cli.run === null;
  return children({
    actions: (
      <GoogleCliActions
        canManage={canManage}
        cli={cli}
        login={login}
        provider={provider}
      />
    ),
    description: cliDescription(login, provider),
    keyForm: offerKey ? <GeminiKeyForm onSave={cli.saveKey} /> : null,
    panels: <GoogleCliPanels cli={cli} login={login} />,
    provider,
  });
};
