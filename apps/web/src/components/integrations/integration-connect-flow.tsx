import {
  AlertCircleIcon,
  ArrowLeft02Icon,
  ArrowRight02Icon,
  CancelCircleIcon,
  LinkSquare02Icon,
  SecurityCheckIcon,
  SquareLock01Icon,
  Tick02Icon,
  UserIcon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { FormEvent, ReactNode } from "react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import {
  authIcon,
  IntegrationTile,
} from "#/components/integrations/integration-ui.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { SheetDescription, SheetTitle } from "#/components/ui/sheet.tsx";
import type {
  IntegrationAuthRequest,
  IntegrationErrorCode,
  IntegrationScope,
  IntegrationWithConnection,
} from "#/lib/integration-types.ts";
import {
  authLabel,
  isIntegrationError,
  scopeLabel,
} from "#/lib/integration-types.ts";
import {
  fetchIntegrationTools,
  openAuthPopup,
  reopenAuthPopup,
  useIntegrationClient,
  useIntegrationTools,
  useToolList,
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
  | { name: "success" }
  | { name: "error"; choices: Choices; failure: StepFailure };

type StageId = "review" | "auth" | "done";

const stageOf = (step: Step): StageId => {
  if (step.name === "review") {
    return "review";
  }
  return step.name === "success" ? "done" : "auth";
};

const toFailure = (error: unknown): StepFailure =>
  isIntegrationError(error)
    ? { code: error.code, message: error.message }
    : { code: "network", message: "Something went wrong. Try again." };

const hostOf = (serverUrl: string) => {
  try {
    return new URL(serverUrl).host;
  } catch {
    return serverUrl;
  }
};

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
                  "grid size-4 shrink-0 place-items-center rounded-full border text-[11px] transition-colors",
                  done && "bg-foreground text-background border-transparent",
                  active && "border-foreground",
                  !(done || active) && "border-border-strong"
                )}
              >
                {done ? (
                  <Icon className="size-2.5" icon={Tick02Icon} />
                ) : (
                  index + 1
                )}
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
  icon,
  title,
  description,
  name,
  onSelect,
}: {
  checked: boolean;
  description: ReactNode;
  disabled?: boolean;
  icon: AppIcon;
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
        <Icon className="size-3.5" icon={icon} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-base font-medium">{title}</span>
        <span className="text-fg-2 block text-sm">{description}</span>
      </span>
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 grid size-[16px] shrink-0 place-items-center rounded-full border-[1.5px]",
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
              <Icon
                className="text-fg-3 mt-0.5 size-3.5 shrink-0"
                icon={SecurityCheckIcon}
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
              : "Only members who can manage MCP servers can share one."
          }
          disabled={!canManage}
          icon={UserMultipleIcon}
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
          <Icon className="size-3 shrink-0" icon={SquareLock01Icon} />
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
          <Icon icon={ArrowRight02Icon} />
        </Button>
      </div>
    </form>
  );
};

// ---- OAuth -------------------------------------------------------------------------

/** One sign-in attempt, started exactly once in the click handler. */
interface Attempt {
  /** The connection's connectedAt when the attempt started (null: none). */
  baseline: number | null;
  started: Promise<IntegrationAuthRequest>;
}

/**
 * Waits for the sign-in's status in Convex. The popup is never watched:
 * vendors' Cross-Origin-Opener-Policy makes it look closed mid-sign-in.
 * The connection itself appearing (or being re-saved) also counts as done.
 */
const OAuthStep = ({
  integration,
  attempt,
  onConnected,
  onFailed,
  onCancelled,
}: {
  attempt: Attempt;
  integration: IntegrationWithConnection;
  onCancelled: () => void;
  onConnected: () => void;
  onFailed: (failure: StepFailure) => void;
}) => {
  const client = useIntegrationClient();
  const [request, setRequest] = useState<IntegrationAuthRequest | null>(null);
  const [needsWindow, setNeedsWindow] = useState(false);
  const callbacks = useRef({ client, onConnected, onFailed });
  callbacks.current = { client, onConnected, onFailed };

  useEffect(() => {
    let active = true;
    const abort = new AbortController();
    const run = async () => {
      try {
        // The request was created by the click, so a re-run of this effect
        // (React Strict Mode) waits on the same request instead of a new one.
        const started = await attempt.started;
        if (!active) {
          return;
        }
        setRequest(started);
        setNeedsWindow(!started.opened);
        await callbacks.current.client.waitForAuthorization(
          started,
          abort.signal
        );
        if (active) {
          callbacks.current.onConnected();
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
  }, [attempt]);

  // Belt and braces: the callback saved this user's connection.
  const connectedAt = integration.connection?.connectedAt ?? null;
  useEffect(() => {
    if (connectedAt !== null && connectedAt !== attempt.baseline) {
      callbacks.current.onConnected();
    }
  }, [attempt.baseline, connectedAt]);

  // Same request (state + PKCE verifier) until it is used or expires, so the
  // authorization URL can be opened again as often as needed.
  const openWindow = useCallback(() => {
    if (request) {
      setNeedsWindow(!reopenAuthPopup(request.url));
    }
  }, [request]);
  const cancel = useCallback(() => {
    const requestId = request?.id;
    // Leaving the step unmounts it, and its cleanup stops the wait.
    onCancelled();
    if (requestId) {
      // Marked server-side so a late callback connects nothing. Already
      // finished or expired requests have nothing left to cancel.
      callbacks.current.client
        .cancelAuthorization(requestId)
        .catch(() => undefined);
    }
  }, [onCancelled, request]);

  const renderStatus = () => {
    if (!request) {
      return `Opening ${integration.vendor}…`;
    }
    return needsWindow
      ? `Open the ${integration.vendor} sign-in window to continue.`
      : `Finish signing in to ${integration.vendor} in the other window.`;
  };

  return (
    <div className="flex flex-col items-center gap-4 py-6 text-center">
      <p
        aria-live="polite"
        className="text-fg-2 flex items-center gap-2 text-sm"
        role="status"
      >
        {needsWindow ? null : <Spinner className="text-fg-3" />}
        {renderStatus()}
      </p>
      <p className="text-fg-3 max-w-[340px] text-xs">
        {needsWindow
          ? "Your browser didn't open it automatically."
          : "This page updates as soon as you approve access. The window closes on its own when you're done."}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={cancel} variant="ghost">
          Cancel
        </Button>
        <Button
          disabled={!request}
          onClick={openWindow}
          variant={needsWindow ? "default" : "secondary"}
        >
          <Icon icon={LinkSquare02Icon} />
          {needsWindow ? "Open sign-in window" : "Reopen window"}
        </Button>
      </div>
    </div>
  );
};

// ---- Success / error ---------------------------------------------------------------------

/** Live progress of the first tool discovery after connecting. */
const ToolsProgress = ({
  integration,
}: {
  integration: IntegrationWithConnection;
}) => {
  const { connection } = integration;
  const client = useIntegrationClient();
  const tools = useToolList(integration);
  const [checking, setChecking] = useState(false);
  const checkAgain = useCallback(async () => {
    if (!connection) {
      return;
    }
    setChecking(true);
    try {
      await client.refreshTools(connection.id);
    } catch {
      // The connection records the failure; it shows below.
    } finally {
      setChecking(false);
    }
  }, [client, connection]);

  if (!connection) {
    return null;
  }
  if (connection.health === "auth-expired") {
    return (
      <p className="text-amber text-sm">
        {integration.vendor} rejected the new authorization. Try reconnecting.
      </p>
    );
  }
  if (tools.status === "ready" && tools.list) {
    const total = tools.list.tools.length;
    const enabled = Math.max(0, total - connection.disabledTools.length);
    return (
      <p className="text-fg-2 text-sm tabular-nums">
        {enabled} of {total} tools on
      </p>
    );
  }
  if (connection.toolsError) {
    return (
      <div className="flex flex-col items-center gap-2">
        <p className="text-red flex max-w-[340px] items-start gap-1.5 text-sm">
          <Icon className="mt-0.5 size-3.5 shrink-0" icon={AlertCircleIcon} />
          Couldn't read its tools: {connection.toolsError}
        </p>
        <Button
          disabled={checking}
          onClick={checkAgain}
          size="sm"
          variant="secondary"
        >
          {checking ? <Spinner /> : null}
          {checking ? "Checking…" : "Check again"}
        </Button>
      </div>
    );
  }
  return (
    <p className="text-fg-2 flex items-center gap-2 text-sm">
      <Spinner className="text-fg-3" />
      Reading the tools {integration.vendor} exposes…
    </p>
  );
};

const SuccessStep = ({
  integration,
  onDone,
}: {
  integration: IntegrationWithConnection;
  onDone: () => void;
}) => {
  const { connection } = integration;
  return (
    <div className="flex flex-col items-center gap-4 py-4 text-center">
      <span className="text-green grid size-12 animate-[pop-check_420ms_var(--ease-spring)_both] place-items-center rounded-full bg-[color-mix(in_srgb,var(--green)_12%,transparent)]">
        <Icon className="size-6" icon={Tick02Icon} />
      </span>
      <div aria-live="polite" className="flex flex-col items-center gap-2">
        <p className="text-md font-semibold tracking-[-0.01em]">
          {integration.name} is connected
        </p>
        {connection ? (
          <p className="text-fg-2 text-sm">
            {connection.account.email ?? connection.account.name} ·{" "}
            {scopeLabel[connection.scope]}
          </p>
        ) : null}
        <ToolsProgress integration={integration} />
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
  denied: "Access was declined",
  expired: "Sign-in timed out",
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
  const icon = isCancel ? CancelCircleIcon : AlertCircleIcon;
  return (
    <div
      className="flex flex-col items-center gap-3 py-6 text-center"
      role="alert"
    >
      <Icon
        className={cn("size-[24px]", isCancel ? "text-fg-4" : "text-red")}
        icon={icon}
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

const STAGES: StageId[] = ["review", "auth", "done"];
const STAGE_LABELS: Record<StageId, string> = {
  review: "Review",
  auth: "Authorize",
  done: "Done",
};

/** Review → authorize in a popup → done, rendered inside the detail sheet. */
export const IntegrationConnectFlow = ({
  integration,
  isReconnect,
  canManage,
  onExit,
}: IntegrationConnectFlowProps) => {
  const [step, setStep] = useState<Step>({ name: "review" });
  const client = useIntegrationClient();
  const queryClient = useQueryClient();
  // The current sign-in; a new object per click remounts the auth step.
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const latest = useRef({ client, queryClient, integration });
  latest.current = { client, queryClient, integration };

  /**
   * Opens the sign-in window and starts exactly one authorization request.
   * Must run inside a click handler (popup blockers); a null popup (blocked)
   * makes the auth step offer a button instead.
   */
  const startAuth = useCallback((choices: Choices) => {
    const popup = openAuthPopup();
    const { current } = latest;
    // "Start read-only" turns off every write tool; a reconnect keeps the
    // current switches.
    const disabledTools = async () => {
      if (!choices.readOnly) {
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
    const started = (async () =>
      current.client.authorize(
        {
          integrationId: current.integration.id,
          scope: choices.scope,
          disabledTools: await disabledTools(),
          readOnly: choices.readOnly,
        },
        popup
      ))();
    // Handled by the auth step; this only avoids an unhandled rejection when
    // the step is gone first (cancelled before the request was created).
    started.catch(() => undefined);
    setAttempt({
      started,
      baseline: current.integration.connection?.connectedAt ?? null,
    });
    setStep({ name: "auth", choices });
  }, []);
  const failed = useCallback(
    (failure: StepFailure) =>
      setStep((current) =>
        current.name === "auth"
          ? { name: "error", choices: current.choices, failure }
          : current
      ),
    []
  );
  const connected = useCallback(
    () =>
      setStep((current) =>
        current.name === "auth" ? { name: "success" } : current
      ),
    []
  );
  const retry = useCallback(() => {
    if (step.name === "error") {
      startAuth(step.choices);
    }
  }, [startAuth, step]);
  const back = useCallback(() => setStep({ name: "review" }), []);

  const renderStep = () => {
    switch (step.name) {
      case "review":
        return (
          <ReviewStep
            canManage={canManage}
            integration={integration}
            onCancel={onExit}
            onContinue={startAuth}
          />
        );
      case "auth":
        return attempt ? (
          <OAuthStep
            attempt={attempt}
            integration={integration}
            onCancelled={back}
            onConnected={connected}
            onFailed={failed}
          />
        ) : null;
      case "success":
        return <SuccessStep integration={integration} onDone={onExit} />;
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
        <Icon icon={ArrowLeft02Icon} />
        {integration.name}
      </Button>
      <div className="mt-3 flex items-center gap-3">
        <IntegrationTile icon={integration.icon} size={36} />
        <div className="min-w-0">
          <SheetTitle className="text-xl font-semibold tracking-[-0.018em]">
            {isReconnect ? "Reconnect" : "Connect"} {integration.name}
          </SheetTitle>
          <SheetDescription className="text-fg-2 flex items-center gap-1.5 text-sm">
            <Icon
              className="text-fg-3 size-3.5"
              icon={authIcon[integration.auth]}
            />
            {authLabel[integration.auth]} · {hostOf(integration.serverUrl)}
          </SheetDescription>
        </div>
      </div>
      <div className="border-divider mt-4 border-b pb-3">
        <Stepper
          complete={step.name === "success"}
          current={stageOf(step)}
          labels={STAGE_LABELS}
          stages={STAGES}
        />
      </div>
      <div className="relative mt-5 min-h-[260px]" key={step.name}>
        <div className="animate-rise-in">{renderStep()}</div>
      </div>
    </div>
  );
};
