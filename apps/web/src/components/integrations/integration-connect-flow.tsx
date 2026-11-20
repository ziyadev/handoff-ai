import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  CircleAlertIcon,
  CircleXIcon,
  EyeIcon,
  EyeOffIcon,
  LockIcon,
  ShieldCheckIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { IntegrationAuthWindow } from "#/components/integrations/integration-auth-window.tsx";
import {
  authIcon,
  IntegrationTile,
} from "#/components/integrations/integration-ui.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import { Input } from "#/components/ui/input.tsx";
import { SheetDescription, SheetTitle } from "#/components/ui/sheet.tsx";
import { useCurrentUser } from "#/lib/auth-user.ts";
import type {
  IntegrationAccount,
  IntegrationAuthRequest,
  IntegrationConnection,
  IntegrationErrorCode,
  IntegrationScope,
  IntegrationWithConnection,
} from "#/lib/integration-types.ts";
import {
  authLabel,
  isIntegrationError,
  isServerUrl,
  scopeLabel,
  transportLabel,
} from "#/lib/integration-types.ts";
import {
  fetchIntegrationTools,
  integrationClient,
  useIntegrationTools,
} from "#/lib/integrations.ts";

interface StepFailure {
  code: IntegrationErrorCode;
  message: string;
}

interface Choices {
  /** Start with write tools off. */
  readOnly: boolean;
  scope: IntegrationScope;
}

type Step =
  | { name: "review" }
  | { name: "auth"; choices: Choices }
  | { name: "verify"; choices: Choices; account: IntegrationAccount }
  | { name: "success"; connection: IntegrationConnection }
  | { name: "error"; choices: Choices; failure: StepFailure };

type StageId = "review" | "auth" | "verify" | "done";

const stageOf = (step: Step): StageId => {
  if (step.name === "review") {
    return "review";
  }
  if (step.name === "auth" || step.name === "error") {
    return "auth";
  }
  return step.name === "verify" ? "verify" : "done";
};

const toFailure = (error: unknown): StepFailure =>
  isIntegrationError(error)
    ? { code: error.code, message: error.message }
    : { code: "network", message: "Something went wrong. Try again." };

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

// ---- Stepper -------------------------------------------------------------------

const Stepper = ({
  stages,
  current,
  complete,
  labels,
}: {
  complete: boolean;
  current: StageId;
  labels: Record<StageId, string>;
  stages: StageId[];
}) => {
  const currentIndex = stages.indexOf(current);
  return (
    <ol aria-label="Connection steps" className="flex items-center gap-1.5">
      {stages.map((stage, index) => {
        const done = index < currentIndex || (complete && stage === current);
        const active = index === currentIndex && !complete;
        return (
          <li className="flex min-w-0 items-center gap-1.5" key={stage}>
            {index > 0 ? (
              <span
                aria-hidden="true"
                className={cn(
                  "h-px w-4 shrink-0 transition-colors sm:w-6",
                  index <= currentIndex ? "bg-fg-4" : "bg-border-strong"
                )}
              />
            ) : null}
            <span
              aria-current={active ? "step" : undefined}
              className={cn(
                "flex items-center gap-1.5 text-xs font-medium whitespace-nowrap",
                active || done ? "text-foreground" : "text-fg-3"
              )}
            >
              <span
                className={cn(
                  "grid size-4 shrink-0 place-items-center rounded-full border text-[10px] transition-colors",
                  done && "bg-foreground text-background border-transparent",
                  active && "border-foreground",
                  !(done || active) && "border-border-strong"
                )}
              >
                {done ? <CheckIcon className="size-2.5" /> : index + 1}
              </span>
              <span className={cn(!active && "max-sm:sr-only")}>
                {labels[stage]}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
};

// ---- Review --------------------------------------------------------------------

const ScopeOption = ({
  value,
  checked,
  disabled,
  icon: Icon,
  title,
  description,
  name,
  onSelect,
}: {
  checked: boolean;
  description: ReactNode;
  disabled?: boolean;
  icon: typeof UsersIcon;
  name: string;
  onSelect: (value: IntegrationScope) => void;
  title: string;
  value: IntegrationScope;
}) => {
  const onChange = useCallback(() => onSelect(value), [onSelect, value]);
  return (
    <label
      className={cn(
        "bg-background flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors",
        "has-[:focus-visible]:border-ring has-[:focus-visible]:shadow-[0_0_0_3px_var(--brand-soft)]",
        checked
          ? "border-brand-line bg-[color-mix(in_srgb,var(--brand)_4%,var(--background))]"
          : "hover:border-border-strong hover:bg-surface-2",
        disabled && "pointer-events-none opacity-55"
      )}
    >
      <input
        checked={checked}
        className="sr-only"
        disabled={disabled}
        name={name}
        onChange={onChange}
        type="radio"
        value={value}
      />
      <span className="bg-surface-2 text-fg-2 grid size-8 shrink-0 place-items-center rounded-[7px] border">
        <Icon aria-hidden="true" className="size-3.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-base font-medium">{title}</span>
        <span className="text-fg-2 block text-sm">{description}</span>
      </span>
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 grid size-[15px] shrink-0 place-items-center rounded-full border-[1.5px]",
          checked ? "border-primary" : "border-border-strong"
        )}
      >
        {checked ? (
          <span className="bg-primary size-[7px] rounded-full" />
        ) : null}
      </span>
    </label>
  );
};

const ReviewStep = ({
  integration,
  canManage,
  onContinue,
  onCancel,
}: {
  canManage: boolean;
  integration: IntegrationWithConnection;
  onCancel: () => void;
  onContinue: (choices: Choices) => void;
}) => {
  const name = useId();
  const readOnlyId = useId();
  const [scope, setScope] = useState<IntegrationScope>(
    integration.connection?.scope ?? (canManage ? "workspace" : "personal")
  );
  const writeCount =
    integration.toolCount === null
      ? 0
      : integration.toolCount - integration.readOnlyCount;
  // Warm the lazy tool list now; "Start read-only" needs the write tool names.
  useIntegrationTools(integration.id);
  const [readOnly, setReadOnly] = useState(false);
  const onReadOnly = useCallback(
    (checked: boolean | "indeterminate") => setReadOnly(checked === true),
    []
  );
  const submit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      onContinue({ scope, readOnly });
    },
    [onContinue, readOnly, scope]
  );
  const continueLabel =
    integration.auth === "oauth"
      ? `Continue to ${integration.vendor}`
      : "Continue";

  return (
    <form className="flex flex-col gap-5" onSubmit={submit}>
      <section>
        <h3 className="mb-2 text-sm font-semibold">
          {integration.name} will be able to
        </h3>
        <ul className="flex flex-col gap-2 rounded-lg border px-3 py-2.5">
          {integration.access.map((item) => (
            <li className="flex items-start gap-2 text-sm" key={item}>
              <ShieldCheckIcon
                aria-hidden="true"
                className="text-fg-3 mt-0.5 size-3.5 shrink-0"
              />
              {item}
            </li>
          ))}
        </ul>
        {writeCount > 0 ? (
          <div className="mt-2.5 flex items-start gap-2">
            <Checkbox
              checked={readOnly}
              className="mt-0.5"
              id={readOnlyId}
              onCheckedChange={onReadOnly}
            />
            <label className="text-sm" htmlFor={readOnlyId}>
              Start read-only
              <span className="text-fg-3 block text-xs">
                Turns off {writeCount} of {integration.toolCount} tools that can
                make changes. You can turn them on later.
              </span>
            </label>
          </div>
        ) : null}
      </section>
      <fieldset className="flex flex-col gap-2 border-0 p-0">
        <legend className="mb-2 text-sm font-semibold">Who can use it</legend>
        <ScopeOption
          checked={scope === "workspace"}
          description={
            canManage
              ? "Agents in any member's thread can call it, with this account."
              : "Only members who can manage integrations can share one."
          }
          disabled={!canManage}
          icon={UsersIcon}
          name={name}
          onSelect={setScope}
          title="Everyone in the workspace"
          value="workspace"
        />
        <ScopeOption
          checked={scope === "personal"}
          description="Only threads you start can call it. Others connect their own."
          icon={UserIcon}
          name={name}
          onSelect={setScope}
          title="Just me"
          value="personal"
        />
      </fieldset>
      <div className="border-divider flex items-center gap-2 border-t pt-4">
        <p className="text-fg-3 hidden min-w-0 flex-1 items-center gap-1.5 text-xs sm:flex">
          <LockIcon aria-hidden="true" className="size-3 shrink-0" />
          Credentials are encrypted and never shown to agents.
        </p>
        <Button
          className="max-sm:flex-1"
          onClick={onCancel}
          type="button"
          variant="ghost"
        >
          Cancel
        </Button>
        <Button className="max-sm:flex-1" type="submit">
          {continueLabel}
          <ArrowRightIcon />
        </Button>
      </div>
    </form>
  );
};

// ---- OAuth -------------------------------------------------------------------------

const OAuthStep = ({
  integration,
  onAuthenticated,
  onFailed,
}: {
  integration: IntegrationWithConnection;
  onAuthenticated: (account: IntegrationAccount) => void;
  onFailed: (failure: StepFailure) => void;
}) => {
  const viewer = useCurrentUser();
  const [request, setRequest] = useState<IntegrationAuthRequest | null>(null);
  const controller = useRef<AbortController | null>(null);
  const callbacks = useRef({ onAuthenticated, onFailed });
  callbacks.current = { onAuthenticated, onFailed };
  const integrationId = integration.id;
  const loginHint = viewer.email || undefined;

  useEffect(() => {
    let active = true;
    const abort = new AbortController();
    controller.current = abort;
    const run = async () => {
      try {
        const started = await integrationClient.authorize(integrationId, {
          loginHint,
        });
        if (!active) {
          return;
        }
        setRequest(started);
        const account = await integrationClient.waitForAuthorization(
          started,
          abort.signal
        );
        if (active) {
          callbacks.current.onAuthenticated(account);
        }
      } catch (error) {
        if (active) {
          callbacks.current.onFailed(toFailure(error));
        }
      }
    };
    run();
    return () => {
      active = false;
      abort.abort();
    };
  }, [integrationId, loginHint]);

  const closeWindow = useCallback(() => {
    // Closing the vendor window counts as cancelling; report it before abort.
    callbacks.current.onFailed({
      code: "cancelled",
      message: `The ${integration.vendor} window was closed before you authorized. Nothing was connected.`,
    });
    controller.current?.abort();
  }, [integration.vendor]);

  return (
    <div className="flex flex-col items-center gap-4">
      <p
        aria-live="polite"
        className="text-fg-2 flex items-center gap-2 text-sm"
        role="status"
      >
        <Spinner className="text-fg-3" />
        {request
          ? `Waiting for you to authorize in the ${integration.vendor} window…`
          : `Opening ${integration.vendor}…`}
      </p>
      {request ? (
        <IntegrationAuthWindow
          integration={integration}
          loginHint={loginHint}
          onClose={closeWindow}
          request={request}
        />
      ) : null}
    </div>
  );
};

// ---- API key ------------------------------------------------------------------------

const ApiKeyStep = ({
  integration,
  onAuthenticated,
}: {
  integration: IntegrationWithConnection;
  onAuthenticated: (account: IntegrationAccount) => void;
}) => {
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  const [key, setKey] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = integration.keyLabel ?? "API key";

  const onChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setKey(event.target.value);
    setError(null);
  }, []);
  const toggleReveal = useCallback(() => setRevealed((value) => !value), []);
  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!key.trim()) {
        setError(`Paste a ${label.toLowerCase()} to continue.`);
        return;
      }
      setPending(true);
      setError(null);
      try {
        onAuthenticated(
          await integrationClient.validateApiKey(integration.id, key)
        );
      } catch (caught) {
        setError(toFailure(caught).message);
        setPending(false);
      }
    },
    [integration.id, key, label, onAuthenticated]
  );

  const placeholder = integration.keyPrefix
    ? `${integration.keyPrefix}…`
    : `Paste ${label.toLowerCase()}`;
  return (
    <form className="flex flex-col gap-3.5" noValidate onSubmit={submit}>
      <div className="flex flex-col gap-1.5">
        <label className="text-sm font-medium" htmlFor={inputId}>
          {label}
        </label>
        <div className="relative">
          <Input
            aria-describedby={error ? errorId : hintId}
            aria-invalid={error ? true : undefined}
            autoCapitalize="off"
            autoComplete="off"
            autoFocus
            className="pr-9 font-mono text-sm"
            disabled={pending}
            id={inputId}
            onChange={onChange}
            placeholder={placeholder}
            spellCheck={false}
            type={revealed ? "text" : "password"}
            value={key}
          />
          <Button
            aria-label={revealed ? "Hide value" : "Show value"}
            aria-pressed={revealed}
            className="absolute top-1/2 right-1 -translate-y-1/2"
            onClick={toggleReveal}
            size="icon-xs"
            type="button"
            variant="ghost"
          >
            {revealed ? <EyeOffIcon /> : <EyeIcon />}
          </Button>
        </div>
        {error ? (
          <p
            className="text-red flex items-start gap-1 text-xs"
            id={errorId}
            role="alert"
          >
            <CircleAlertIcon
              aria-hidden="true"
              className="mt-px size-3 shrink-0"
            />
            {error}
          </p>
        ) : (
          <p className="text-fg-3 flex items-start gap-1 text-xs" id={hintId}>
            <LockIcon aria-hidden="true" className="mt-px size-3 shrink-0" />
            Encrypted at rest and only passed to the {integration.name} server.
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={pending} type="submit">
          {pending ? <Spinner /> : null}
          {pending ? "Checking…" : `Verify ${label.toLowerCase()}`}
        </Button>
        <Button asChild variant="ghost">
          <a
            href={integration.docsUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            Where do I find this?
          </a>
        </Button>
      </div>
    </form>
  );
};

// ---- Verify --------------------------------------------------------------------------

const VERIFY_STEP_MS = 600;

const hostOf = (serverUrl: string) => {
  try {
    return new URL(serverUrl).host;
  } catch {
    return serverUrl;
  }
};

const verifyChecks = (integration: IntegrationWithConnection) => [
  integration.transport !== "stdio" && isServerUrl(integration.serverUrl)
    ? `Reaching ${hostOf(integration.serverUrl)}`
    : "Starting the server on the Handoff runner",
  integration.auth === "none" ? "Negotiating capabilities" : "Authenticating",
  integration.toolCount === null
    ? "Discovering tools"
    : `Discovering tools (${integration.toolCount})`,
  "Checking tool permissions",
];

const VerifyStep = ({
  integration,
  account,
  choices,
  onConnected,
  onFailed,
}: {
  account: IntegrationAccount;
  choices: Choices;
  integration: IntegrationWithConnection;
  onConnected: (connection: IntegrationConnection) => void;
  onFailed: (failure: StepFailure) => void;
}) => {
  const viewer = useCurrentUser();
  const queryClient = useQueryClient();
  const checks = verifyChecks(integration);
  const [completed, setCompleted] = useState(0);
  const input = useRef({
    integration,
    account,
    choices,
    viewer,
    queryClient,
    onConnected,
    onFailed,
  });

  useEffect(() => {
    let active = true;
    const { current } = input;
    const total = verifyChecks(current.integration).length;
    // The real connect runs while the checklist animates; both must finish.
    const disabledTools = async () => {
      if (!current.choices.readOnly) {
        return current.integration.connection?.disabledTools ?? [];
      }
      const list = await fetchIntegrationTools(
        current.queryClient,
        current.integration.id
      );
      return (list?.tools ?? [])
        .filter((tool) => !tool.readOnly)
        .map((tool) => tool.name);
    };
    const connecting = disabledTools().then((tools) =>
      integrationClient.connect({
        integrationId: current.integration.id,
        account: current.account,
        scope: current.choices.scope,
        connectedBy: current.viewer.name,
        disabledTools: tools,
      })
    );
    const ticker = setInterval(
      () => setCompleted((value) => Math.min(value + 1, total)),
      VERIFY_STEP_MS
    );
    const finish = async () => {
      try {
        const [connection] = await Promise.all([
          connecting,
          wait(VERIFY_STEP_MS * total + VERIFY_STEP_MS / 2),
        ]);
        if (active) {
          current.onConnected(connection);
        }
      } catch {
        if (active) {
          current.onFailed({
            code: "network",
            message: `Couldn't finish connecting ${current.integration.name}.`,
          });
        }
      }
    };
    finish();
    return () => {
      active = false;
      clearInterval(ticker);
    };
  }, []);

  return (
    <div className="flex flex-col gap-4 py-2">
      <div aria-live="polite" role="status">
        <p className="text-md font-semibold tracking-[-0.01em]">
          Connecting {integration.name}
        </p>
        <p className="text-fg-2 mt-0.5 text-sm">
          {account.email ? `Signed in as ${account.email}` : account.name} ·{" "}
          {scopeLabel[choices.scope]}
        </p>
      </div>
      <ul className="flex flex-col gap-2.5">
        {checks.map((check, index) => {
          const done = index < completed;
          const running = index === completed;
          return (
            <li
              className={cn(
                "flex items-center gap-2.5 text-sm transition-colors",
                done || running ? "text-foreground" : "text-fg-3"
              )}
              key={check}
            >
              <span className="grid size-4 place-items-center">
                {done ? (
                  <CheckIcon className="text-green animate-pop-in size-3.5" />
                ) : null}
                {running ? <Spinner className="text-fg-3" /> : null}
                {done || running ? null : (
                  <span className="bg-border-strong size-1.5 rounded-full" />
                )}
              </span>
              {check}
            </li>
          );
        })}
      </ul>
    </div>
  );
};

// ---- Success / error ---------------------------------------------------------------------

const SuccessStep = ({
  integration,
  connection,
  onDone,
}: {
  connection: IntegrationConnection;
  integration: IntegrationWithConnection;
  onDone: () => void;
}) => {
  const total = integration.toolCount;
  const enabled =
    total === null
      ? null
      : Math.max(0, total - connection.disabledTools.length);
  return (
    <div className="flex flex-col items-center gap-4 py-4 text-center">
      <span className="text-green grid size-12 animate-[pop-check_420ms_var(--ease-spring)_both] place-items-center rounded-full bg-[color-mix(in_srgb,var(--green)_12%,transparent)]">
        <CheckIcon className="size-6" strokeWidth={2.2} />
      </span>
      <div role="status">
        <p className="text-md font-semibold tracking-[-0.01em]">
          {integration.name} is connected
        </p>
        <p className="text-fg-2 mt-1 text-sm">
          {connection.account.email ?? connection.account.name} ·{" "}
          {scopeLabel[connection.scope]}
          {total === null ? null : (
            <span className="tabular-nums">
              {" "}
              · {enabled} of {total} tools on
            </span>
          )}
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={onDone} variant="secondary">
          Manage tools
        </Button>
        <Button asChild>
          <Link search={{ compose: 1 }} to="/dashboard">
            Try it in a thread
          </Link>
        </Button>
      </div>
    </div>
  );
};

const failureTitle: Record<IntegrationErrorCode, string> = {
  cancelled: "Sign-in cancelled",
  denied: "Access was denied",
  "invalid-key": "Credentials rejected",
  network: "Couldn't connect",
};

const ErrorStep = ({
  failure,
  onRetry,
  onBack,
}: {
  failure: StepFailure;
  onBack: () => void;
  onRetry: () => void;
}) => {
  const isCancel = failure.code === "cancelled";
  const Icon = isCancel ? CircleXIcon : CircleAlertIcon;
  return (
    <div
      className="flex flex-col items-center gap-3 py-6 text-center"
      role="alert"
    >
      <Icon
        aria-hidden="true"
        className={cn("size-[22px]", isCancel ? "text-fg-4" : "text-red")}
      />
      <div>
        <p className="text-md font-semibold tracking-[-0.01em]">
          {failureTitle[failure.code]}
        </p>
        <p className="text-fg-2 mx-auto mt-1 max-w-[340px] text-sm">
          {failure.message}
        </p>
      </div>
      <div className="mt-1 flex flex-wrap justify-center gap-2">
        <Button onClick={onBack} variant="ghost">
          Back to review
        </Button>
        <Button autoFocus onClick={onRetry}>
          Try again
        </Button>
      </div>
    </div>
  );
};

// ---- Flow ------------------------------------------------------------------------------------

interface IntegrationConnectFlowProps {
  canManage: boolean;
  integration: IntegrationWithConnection;
  /** Fixed when the flow opens (connecting flips the integration to connected). */
  isReconnect: boolean;
  /** Back to the detail view (also after success). */
  onExit: () => void;
}

/** Review → sign in → verify → done, rendered inside the detail sheet. */
export const IntegrationConnectFlow = ({
  integration,
  isReconnect,
  canManage,
  onExit,
}: IntegrationConnectFlowProps) => {
  const needsAuth = integration.auth !== "none";
  const [step, setStep] = useState<Step>({ name: "review" });
  // Each attempt remounts the auth step so it starts from a clean state.
  const [attempt, setAttempt] = useState(0);

  const reviewed = useCallback(
    (choices: Choices) => {
      setAttempt((value) => value + 1);
      setStep(
        needsAuth
          ? { name: "auth", choices }
          : {
              name: "verify",
              choices,
              account: { name: "No sign-in required" },
            }
      );
    },
    [needsAuth]
  );
  const authenticated = useCallback(
    (account: IntegrationAccount) =>
      setStep((current) =>
        current.name === "auth"
          ? { name: "verify", choices: current.choices, account }
          : current
      ),
    []
  );
  const failed = useCallback(
    (failure: StepFailure) =>
      setStep((current) =>
        current.name === "auth" || current.name === "verify"
          ? { name: "error", choices: current.choices, failure }
          : current
      ),
    []
  );
  const connected = useCallback(
    (connection: IntegrationConnection) =>
      setStep({ name: "success", connection }),
    []
  );
  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
    setStep((current) =>
      current.name === "error"
        ? { name: "auth", choices: current.choices }
        : current
    );
  }, []);
  const back = useCallback(() => setStep({ name: "review" }), []);

  const stages: StageId[] = [
    "review",
    ...(needsAuth ? (["auth"] as const) : []),
    "verify",
    "done",
  ];
  const labels: Record<StageId, string> = {
    review: "Review",
    auth: integration.auth === "oauth" ? "Authorize" : "Credentials",
    verify: "Connect",
    done: "Done",
  };
  const AuthIcon = authIcon[integration.auth];

  const renderStep = () => {
    switch (step.name) {
      case "review":
        return (
          <ReviewStep
            canManage={canManage}
            integration={integration}
            onCancel={onExit}
            onContinue={reviewed}
          />
        );
      case "auth":
        return integration.auth === "oauth" ? (
          <OAuthStep
            integration={integration}
            key={attempt}
            onAuthenticated={authenticated}
            onFailed={failed}
          />
        ) : (
          <ApiKeyStep
            integration={integration}
            key={attempt}
            onAuthenticated={authenticated}
          />
        );
      case "verify":
        return (
          <VerifyStep
            account={step.account}
            choices={step.choices}
            integration={integration}
            onConnected={connected}
            onFailed={failed}
          />
        );
      case "success":
        return (
          <SuccessStep
            connection={step.connection}
            integration={integration}
            onDone={onExit}
          />
        );
      default:
        return (
          <ErrorStep failure={step.failure} onBack={back} onRetry={retry} />
        );
    }
  };

  return (
    <div className="animate-rise-in relative flex flex-col">
      <Button
        className="text-fg-2 -ml-2 self-start"
        onClick={onExit}
        size="sm"
        variant="ghost"
      >
        <ArrowLeftIcon />
        {integration.name}
      </Button>
      <div className="mt-3 flex items-center gap-3">
        <IntegrationTile icon={integration.icon} size={36} />
        <div className="min-w-0">
          <SheetTitle className="text-xl font-semibold tracking-[-0.018em]">
            {isReconnect ? "Reconnect" : "Connect"} {integration.name}
          </SheetTitle>
          <SheetDescription className="text-fg-2 flex items-center gap-1.5 text-sm">
            <AuthIcon aria-hidden="true" className="text-fg-3 size-3.5" />
            {authLabel[integration.auth]} ·{" "}
            {transportLabel[integration.transport]}
          </SheetDescription>
        </div>
      </div>
      <div className="border-divider mt-4 border-b pb-3">
        <Stepper
          complete={step.name === "success"}
          current={stageOf(step)}
          labels={labels}
          stages={stages}
        />
      </div>
      <div className="relative mt-5 min-h-[260px]" key={step.name}>
        <div className="animate-rise-in">{renderStep()}</div>
      </div>
    </div>
  );
};
