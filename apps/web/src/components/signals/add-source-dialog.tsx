import {
  Alert02Icon,
  AlertCircleIcon,
  ArrowLeft02Icon,
  CheckmarkCircle02Icon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import type { PosthogPick } from "#/components/signals/posthog-sign-in.tsx";
import { PosthogSignIn } from "#/components/signals/posthog-sign-in.tsx";
import { SourceIcon } from "#/components/signals/signal-parts.tsx";
import {
  CopyField,
  SetupSteps,
  VendorSecretForm,
} from "#/components/signals/source-setup.tsx";
import { Alert, AlertDescription } from "#/components/ui/alert.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { useStartGithubInstall } from "#/lib/repositories.ts";
import type {
  SignalSourceId,
  SignalSourceKind,
  SignalSourceView,
} from "#/lib/signals.ts";
import {
  senderName,
  signalErrorMessage,
  sourceKindInfo,
  sourceKinds,
  sourceLabel,
  useConnectLinear,
  useConnectPosthog,
  useConnectPosthogWithIntegration,
  useConnectVercel,
  useCreateSource,
  useSignalSources,
} from "#/lib/signals.ts";

// "Add source" (DESIGN.md 5.15): pick a kind, name it (PostHog: sign in and
// pick a project, or an API key; Vercel and Linear: an API key; or set it up
// by hand), then show the URL and secret once with the vendor's setup steps.

type Mode = "auto" | "manual";

/** What the last step shows. */
type Outcome =
  | {
      id: SignalSourceId;
      kind: SignalSourceKind;
      secret: string | null;
      type: "manual";
      url: string | null;
    }
  | {
      error?: string;
      kind: SignalSourceKind;
      type: "auto";
    };

/** Kinds whose auto-setup signs in with the vendor (OAuth) by default. */
const SIGN_IN_KINDS: ReadonlySet<SignalSourceKind> = new Set(["posthog"]);

const DIALOG_CLASS =
  "gap-0 p-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[92vh] max-sm:max-w-full max-sm:rounded-t-[14px] max-sm:rounded-b-none";

const keepOpen = (event: Event) => event.preventDefault();

/**
 * DialogContent props that block outside clicks, Escape and the corner X while
 * a one-time secret is on screen: only the explicit "Done" button closes it.
 */
export const secretLockProps = (locked: boolean) =>
  locked
    ? {
        onEscapeKeyDown: keepOpen,
        onInteractOutside: keepOpen,
        showCloseButton: false,
      }
    : {};

// ---- Step 1: pick a kind ----------------------------------------------------------------

const KindTile = ({
  kind,
  disabledReason,
  onPick,
}: {
  disabledReason?: string;
  kind: SignalSourceKind;
  onPick: (kind: SignalSourceKind) => void;
}) => {
  const pick = useCallback(() => onPick(kind), [kind, onPick]);
  const info = sourceKindInfo[kind];
  return (
    <li>
      <button
        className="hover:bg-surface-2 hover:border-border-strong flex h-full w-full items-start gap-2.5 rounded-lg border p-3 text-left transition-colors outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)] disabled:pointer-events-none disabled:opacity-45"
        disabled={disabledReason !== undefined}
        onClick={pick}
        type="button"
      >
        <SourceIcon kind={kind} size={28} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-base font-medium">
            {info.label}
            {info.connect === "auto" ? (
              <span className="text-fg-3 text-xs font-normal">auto-setup</span>
            ) : null}
          </span>
          <span className="text-fg-2 mt-0.5 block text-xs leading-[1.45]">
            {disabledReason ?? info.description}
          </span>
        </span>
      </button>
    </li>
  );
};

const PickKind = ({
  sources,
  onPick,
}: {
  onPick: (kind: SignalSourceKind) => void;
  sources: readonly SignalSourceView[];
}) => {
  const hasGithub = sources.some((source) => source.kind === "github");
  return (
    <>
      <DialogHeader className="px-4 pt-3.5 text-left">
        <DialogTitle>Add a signal source</DialogTitle>
        <DialogDescription>
          Where alerts and events come from. Each source gets its own URL and
          secret.
        </DialogDescription>
      </DialogHeader>
      <ul className="grid gap-2 overflow-y-auto px-4 py-3.5 sm:grid-cols-2">
        {/* The desktop app has no GitHub App to receive events through. */}
        {sourceKinds
          .filter((kind) => !(IS_DESKTOP && kind === "github"))
          .map((kind) => (
            <KindTile
              disabledReason={
                kind === "github" && hasGithub
                  ? "Already connected."
                  : undefined
              }
              key={kind}
              kind={kind}
              onPick={onPick}
            />
          ))}
      </ul>
    </>
  );
};

// ---- Step 2: configure --------------------------------------------------------------------

interface FieldSpec {
  hint?: string;
  key: string;
  label: string;
  optional?: boolean;
  placeholder?: string;
  secret?: boolean;
}

const autoFields: Partial<Record<SignalSourceKind, FieldSpec[]>> = {
  posthog: [
    {
      key: "host",
      label: "PostHog host",
      placeholder: "https://us.posthog.com",
      hint: "Your PostHog app URL (US, EU or self-hosted).",
    },
    {
      key: "projectId",
      label: "Project ID",
      placeholder: "12345",
      hint: "In PostHog under Settings → Project → Project ID.",
    },
    {
      key: "apiKey",
      label: "Personal API key",
      placeholder: "phx_…",
      secret: true,
      hint: "Needs the hog function write scope. Stored encrypted, used to remove the destination later.",
    },
  ],
  vercel: [
    {
      key: "token",
      label: "Access token",
      placeholder: "Vercel access token",
      secret: true,
      hint: "Create one under Account Settings → Tokens, scoped to the team.",
    },
    {
      key: "teamId",
      label: "Team ID",
      placeholder: "team_…",
      optional: true,
      hint: "Leave empty for your personal account.",
    },
  ],
  linear: [
    {
      key: "apiKey",
      label: "Admin API key",
      placeholder: "lin_api_…",
      secret: true,
      hint: "A workspace admin's personal API key (Settings → API).",
    },
    {
      key: "teamId",
      label: "Team ID",
      placeholder: "Optional: one team only",
      optional: true,
      hint: "Leave empty to receive issues from every public team.",
    },
  ],
};

const DEFAULT_VALUES: Record<string, string> = {
  host: "https://us.posthog.com",
};

const TextField = ({
  spec,
  value,
  onChange,
}: {
  onChange: (key: string, value: string) => void;
  spec: FieldSpec;
  value: string;
}) => {
  const id = useId();
  const change = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      onChange(spec.key, event.target.value),
    [onChange, spec.key]
  );
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-sm font-medium" htmlFor={id}>
        {spec.label}
        {spec.optional ? (
          <span className="text-fg-3 font-normal"> (optional)</span>
        ) : null}
      </label>
      <Input
        autoComplete="off"
        className={cn(spec.secret && "font-mono text-xs")}
        id={id}
        onChange={change}
        placeholder={spec.placeholder}
        spellCheck={false}
        type={spec.secret ? "password" : "text"}
        value={value}
      />
      {spec.hint ? <p className="text-fg-3 text-xs">{spec.hint}</p> : null}
    </div>
  );
};

const LocalOnlyHint = () => (
  <Alert variant="warn">
    <Icon icon={Alert02Icon} />
    <AlertDescription className="text-fg-2 leading-[1.5]">
      {IS_DESKTOP ? (
        <>
          Vendors can&rsquo;t reach this computer, so auto-setup is off. Send
          events from scripts on this computer, or test with curl.
        </>
      ) : (
        <>
          Vendors can&rsquo;t reach localhost, so auto-setup is off. Run{" "}
          <code className="font-mono text-xs">bun run dev --tunnel</code> to get
          a public URL, or set it up by hand to test with curl.
        </>
      )}
    </AlertDescription>
  </Alert>
);

const useConnect = (kind: SignalSourceKind) => {
  const posthog = useConnectPosthog();
  const vercel = useConnectVercel();
  const linear = useConnectLinear();
  return useCallback(
    (name: string, values: Record<string, string>) => {
      const value = (key: string) => values[key]?.trim() ?? "";
      const optional = (key: string) => value(key) || undefined;
      if (kind === "posthog") {
        return posthog({
          name,
          host: value("host"),
          projectId: value("projectId"),
          apiKey: value("apiKey"),
        });
      }
      if (kind === "vercel") {
        return vercel({
          name,
          token: value("token"),
          teamId: optional("teamId"),
        });
      }
      return linear({
        name,
        apiKey: value("apiKey"),
        teamId: optional("teamId"),
      });
    },
    [kind, linear, posthog, vercel]
  );
};

const manualHint = (kind: SignalSourceKind): string => {
  const { label, secret } = sourceKindInfo[kind];
  if (kind === "github") {
    return "Uses the Handoff GitHub App installation. No URL or secret to copy.";
  }
  if (secret === "vendor") {
    return `Next you get the URL to paste into ${label}, then paste ${label}'s signing secret back here.`;
  }
  return `Next you get the URL and a secret to paste into ${senderName(kind)}.`;
};

const missingField = (
  fields: readonly FieldSpec[],
  values: Record<string, string>
) => fields.find((spec) => !(spec.optional || values[spec.key]?.trim()))?.label;

/** Auto-setup inputs: vendor sign-in (with an API key fallback) or API key fields. */
const AutoSetup = ({
  kind,
  fields,
  values,
  onValue,
  pick,
  onPick,
  useApiKey,
  onToggleApiKey,
}: {
  fields: readonly FieldSpec[];
  kind: SignalSourceKind;
  onPick: (pick: PosthogPick | null) => void;
  onToggleApiKey: () => void;
  onValue: (key: string, value: string) => void;
  pick: PosthogPick | null;
  useApiKey: boolean;
  values: Record<string, string>;
}) => {
  const canSignIn = SIGN_IN_KINDS.has(kind);
  return (
    <>
      {canSignIn && !useApiKey ? (
        <PosthogSignIn onPick={onPick} pick={pick} />
      ) : (
        fields.map((spec) => (
          <TextField
            key={spec.key}
            onChange={onValue}
            spec={spec}
            value={values[spec.key] ?? ""}
          />
        ))
      )}
      {canSignIn ? (
        <Button
          className="h-auto self-start p-0 text-xs"
          onClick={onToggleApiKey}
          type="button"
          variant="link"
        >
          {useApiKey
            ? `Sign in with ${sourceLabel(kind)} instead`
            : "Use an API key instead"}
        </Button>
      ) : null}
    </>
  );
};

/** Why the form can't be submitted yet, or null. */
const formProblem = (form: {
  label: string;
  missing: string | undefined;
  name: string;
  needsPick: boolean;
}): string | null => {
  if (!form.name) {
    return "Give the source a name.";
  }
  if (form.missing) {
    return `Fill in ${form.missing}.`;
  }
  return form.needsPick ? `Sign in to ${form.label} and pick a project.` : null;
};

/** The default name gets the project's name ("PostHog Web app"). */
const signInName = (name: string, label: string, pick: PosthogPick) =>
  name === label ? `${label} ${pick.projectName}` : name;

const Configure = ({
  kind,
  localOnly,
  onBack,
  onDone,
}: {
  kind: SignalSourceKind;
  localOnly: boolean;
  onBack: () => void;
  onDone: (outcome: Outcome) => void;
}) => {
  const info = sourceKindInfo[kind];
  const fields = autoFields[kind] ?? [];
  const canAuto = info.connect === "auto";
  const nameId = useId();
  const [name, setName] = useState(info.label);
  const [mode, setMode] = useState<Mode>(
    canAuto && !localOnly ? "auto" : "manual"
  );
  const [values, setValues] = useState<Record<string, string>>(DEFAULT_VALUES);
  const [useApiKey, setUseApiKey] = useState(false);
  const [pick, setPick] = useState<PosthogPick | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = useCreateSource();
  const connect = useConnect(kind);
  const connectWithSignIn = useConnectPosthogWithIntegration();
  const onName = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setName(event.target.value),
    []
  );
  const onMode = useCallback((next: string) => {
    if (next === "auto" || next === "manual") {
      setMode(next);
      setError(null);
    }
  }, []);
  const onValue = useCallback((key: string, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setError(null);
  }, []);
  const onPick = useCallback((next: PosthogPick | null) => {
    setPick(next);
    setError(null);
  }, []);
  const toggleApiKey = useCallback(() => {
    setUseApiKey((current) => !current);
    setError(null);
  }, []);
  const auto = canAuto && mode === "auto";
  const signIn = auto && SIGN_IN_KINDS.has(kind) && !useApiKey;
  const keyFields = auto && !signIn;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    const problem = formProblem({
      name: trimmed,
      label: info.label,
      missing: keyFields ? missingField(fields, values) : undefined,
      needsPick: signIn && !pick,
    });
    if (problem) {
      setError(problem);
      return;
    }
    setPending(true);
    try {
      if (signIn && pick) {
        const result = await connectWithSignIn({
          name: signInName(trimmed, info.label, pick),
          connectionId: pick.connectionId,
          host: pick.host,
          projectId: pick.projectId,
        });
        onDone({ type: "auto", kind, error: result.error });
        return;
      }
      if (auto) {
        const result = await connect(trimmed, values);
        onDone({ type: "auto", kind, error: result.error });
        return;
      }
      const created = await create({ kind, name: trimmed, config: {} });
      onDone({ type: "manual", kind, ...created });
    } catch (failure) {
      setError(
        signalErrorMessage(failure, "Couldn't add the source. Try again.")
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <form className="flex min-h-0 flex-col" onSubmit={submit}>
      <DialogHeader className="px-4 pt-3.5 text-left">
        <DialogTitle className="flex items-center gap-2">
          <SourceIcon kind={kind} size={20} />
          Add {info.label}
        </DialogTitle>
        <DialogDescription>{info.description}</DialogDescription>
      </DialogHeader>
      <div className="flex min-h-0 flex-col gap-3.5 overflow-y-auto px-4 py-3.5">
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium" htmlFor={nameId}>
            Name
          </label>
          <Input
            autoFocus
            id={nameId}
            maxLength={80}
            onChange={onName}
            value={name}
          />
        </div>
        {canAuto ? (
          <div className="flex flex-col gap-2">
            <ToggleGroup
              aria-label="Setup"
              onValueChange={onMode}
              type="single"
              value={mode}
            >
              <ToggleGroupItem disabled={localOnly} value="auto">
                {SIGN_IN_KINDS.has(kind)
                  ? "Connect automatically"
                  : "Connect with API key"}
              </ToggleGroupItem>
              <ToggleGroupItem value="manual">Set up by hand</ToggleGroupItem>
            </ToggleGroup>
            {localOnly ? <LocalOnlyHint /> : null}
          </div>
        ) : null}
        {auto ? (
          <AutoSetup
            fields={fields}
            kind={kind}
            onPick={onPick}
            onToggleApiKey={toggleApiKey}
            onValue={onValue}
            pick={pick}
            useApiKey={useApiKey}
            values={values}
          />
        ) : (
          <p className="text-fg-3 text-xs">{manualHint(kind)}</p>
        )}
        {error ? (
          <p className="text-red flex items-start gap-1 text-xs" role="alert">
            <Icon
              aria-hidden="true"
              className="mt-px size-3 shrink-0"
              icon={AlertCircleIcon}
            />
            {error}
          </p>
        ) : null}
      </div>
      <DialogFooter className="border-t px-4 py-3 sm:items-center">
        <Button
          className="sm:mr-auto"
          onClick={onBack}
          type="button"
          variant="ghost"
        >
          <Icon icon={ArrowLeft02Icon} />
          Back
        </Button>
        <Button disabled={pending || (signIn && !pick)} type="submit">
          {pending ? <Spinner /> : null}
          {auto ? `Connect ${info.label}` : "Add source"}
        </Button>
      </DialogFooter>
    </form>
  );
};

// ---- Step 3: URL + secret, once ----------------------------------------------------------

/**
 * GitHub sources ride on the Handoff GitHub App: one click installs it when
 * the workspace hasn't yet (the source turns active once it's installed).
 */
const GithubAppAction = ({ sourceId }: { sourceId: SignalSourceId }) => {
  const { sources } = useSignalSources();
  const install = useStartGithubInstall();
  const source = sources.find((item) => item._id === sourceId);
  if (source?.status !== "needs-setup") {
    return (
      <Button asChild className="self-start" size="sm" variant="secondary">
        <Link hash="github" to="/settings/connections">
          Open Connections
        </Link>
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        disabled={install.pending}
        onClick={install.start}
        size="sm"
        type="button"
      >
        {install.pending ? <Spinner /> : null}
        Install the GitHub App
      </Button>
      <Button asChild size="sm" variant="ghost">
        <Link hash="github" to="/settings/connections">
          Open Connections
        </Link>
      </Button>
    </div>
  );
};

/** URL + secret (once) + setup steps for a manual source. Shared with "Rotate". */
export const SourceCredentials = ({
  kind,
  url,
  secret,
  sourceId,
  showVendorForm = true,
}: {
  kind: SignalSourceKind;
  secret: string | null;
  showVendorForm?: boolean;
  sourceId: SignalSourceId;
  url: string | null;
}) => {
  const vendorSecret = sourceKindInfo[kind].secret === "vendor";
  const shownSecret = vendorSecret ? null : secret;
  return (
    <div className="flex flex-col gap-3.5">
      {url ? <CopyField label="URL" value={url} /> : null}
      {shownSecret ? (
        <CopyField
          hint="Shown once. Copy it now; you can rotate it later."
          label="Secret"
          value={shownSecret}
        />
      ) : null}
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">
          Set it up in {senderName(kind)}
        </h3>
        <SetupSteps kind={kind} secret={shownSecret} url={url} />
      </section>
      {vendorSecret && showVendorForm ? (
        <VendorSecretForm kind={kind} sourceId={sourceId} />
      ) : null}
      {kind === "github" ? <GithubAppAction sourceId={sourceId} /> : null}
    </div>
  );
};

const AutoResult = ({
  kind,
  error,
}: {
  error?: string;
  kind: SignalSourceKind;
}): ReactNode =>
  error ? (
    <Alert className="items-start" variant="danger">
      <Icon className="mt-0.5" icon={AlertCircleIcon} />
      <AlertDescription className="text-fg-2 leading-[1.5]">
        <span className="text-foreground font-medium">
          {sourceLabel(kind)} setup failed.
        </span>{" "}
        {error} The source is saved with the error; remove it and try again.
      </AlertDescription>
    </Alert>
  ) : (
    <Alert className="items-start" variant="ok">
      <Icon className="mt-0.5" icon={CheckmarkCircle02Icon} />
      <AlertDescription className="text-fg-2 leading-[1.5]">
        <span className="text-foreground font-medium">
          Connected to {sourceLabel(kind)}.
        </span>{" "}
        Handoff created the webhook for you. New events show up in the feed as
        they happen; use &ldquo;Send test event&rdquo; to check.
      </AlertDescription>
    </Alert>
  );

const Done = ({
  outcome,
  onClose,
}: {
  onClose: () => void;
  outcome: Outcome;
}) => (
  <>
    <DialogHeader className="px-4 pt-3.5 text-left">
      <DialogTitle className="flex items-center gap-2">
        <SourceIcon kind={outcome.kind} size={20} />
        {outcome.type === "auto" && !outcome.error
          ? `${sourceLabel(outcome.kind)} connected`
          : `Finish setting up ${sourceLabel(outcome.kind)}`}
      </DialogTitle>
      <DialogDescription>
        {outcome.type === "manual" && outcome.secret
          ? "Copy the secret now. It won't be shown again."
          : "The source is saved."}
      </DialogDescription>
    </DialogHeader>
    <div className="flex min-h-0 flex-col gap-3.5 overflow-y-auto px-4 py-3.5">
      {outcome.type === "auto" ? (
        <AutoResult error={outcome.error} kind={outcome.kind} />
      ) : (
        <SourceCredentials
          kind={outcome.kind}
          secret={outcome.secret}
          sourceId={outcome.id}
          url={outcome.url}
        />
      )}
    </div>
    <DialogFooter className="border-t px-4 py-3">
      <Button onClick={onClose}>
        {outcome.type === "manual" && outcome.secret
          ? "I've copied it"
          : "Done"}
      </Button>
    </DialogFooter>
  </>
);

// ---- Dialog -------------------------------------------------------------------------------------

type Step =
  | { name: "pick" }
  | { kind: SignalSourceKind; name: "configure" }
  | { name: "done"; outcome: Outcome };

const AddSourceFlow = ({
  sources,
  localOnly,
  onClose,
  onSecretShown,
}: {
  localOnly: boolean;
  onClose: () => void;
  onSecretShown: (shown: boolean) => void;
  sources: readonly SignalSourceView[];
}) => {
  const [step, setStep] = useState<Step>({ name: "pick" });
  const pick = useCallback(
    (kind: SignalSourceKind) => setStep({ name: "configure", kind }),
    []
  );
  const back = useCallback(() => setStep({ name: "pick" }), []);
  const done = useCallback(
    (outcome: Outcome) => {
      setStep({ name: "done", outcome });
      onSecretShown(outcome.type === "manual" && Boolean(outcome.secret));
    },
    [onSecretShown]
  );
  if (step.name === "pick") {
    return <PickKind onPick={pick} sources={sources} />;
  }
  if (step.name === "configure") {
    return (
      <Configure
        kind={step.kind}
        localOnly={localOnly}
        onBack={back}
        onDone={done}
      />
    );
  }
  return <Done onClose={onClose} outcome={step.outcome} />;
};

export const AddSourceDialog = ({
  open,
  onOpenChange,
  sources,
  localOnly,
}: {
  localOnly: boolean;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  sources: readonly SignalSourceView[];
}) => {
  const [secretShown, setSecretShown] = useState(false);
  const change = useCallback(
    (next: boolean) => {
      if (!next) {
        setSecretShown(false);
      }
      onOpenChange(next);
    },
    [onOpenChange]
  );
  const close = useCallback(() => change(false), [change]);
  return (
    <Dialog onOpenChange={change} open={open}>
      <DialogContent className={DIALOG_CLASS} {...secretLockProps(secretShown)}>
        {open ? (
          <AddSourceFlow
            localOnly={localOnly}
            onClose={close}
            onSecretShown={setSecretShown}
            sources={sources}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
};

export { DIALOG_CLASS as SOURCE_DIALOG_CLASS };
