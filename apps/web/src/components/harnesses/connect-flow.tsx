import {
  AlertCircleIcon,
  ArrowLeft02Icon,
  CancelCircleIcon,
  LinkSquare02Icon,
  Tick02Icon,
  TimerOffIcon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useCallback, useState } from "react";
import type { StepFailure } from "#/components/harnesses/connect-steps.tsx";
import { MethodStep } from "#/components/harnesses/connect-steps.tsx";
import { DefaultModelSelect } from "#/components/harnesses/default-model-select.tsx";
import { HarnessTile } from "#/components/harnesses/harness-badges.tsx";
import { AuthMethodIcon } from "#/components/harnesses/harness-ui.tsx";
import {
  ClaudePasteStep,
  DeviceCodeStep,
} from "#/components/harnesses/live-login-steps.tsx";
import { TokenStep } from "#/components/harnesses/token-step.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { SheetDescription, SheetTitle } from "#/components/ui/sheet.tsx";
import type {
  ConnectionTestResult,
  HarnessAuthMethod,
  HarnessConnection,
  HarnessErrorCode,
  HarnessWithConnection,
} from "#/lib/harness-types.ts";
import { authMethodLabel } from "#/lib/harness-types.ts";

type Step =
  | { name: "method" }
  | { name: "auth"; method: HarnessAuthMethod }
  /** The connection arrives through `harness`. */
  | {
      name: "success";
      /** Token connects: the test prompt that validated it. */
      test?: ConnectionTestResult;
    }
  | { name: "error"; method: HarnessAuthMethod; failure: StepFailure };

type StageId = "method" | "auth" | "done";

const stageOf = (step: Step): StageId => {
  if (step.name === "method") {
    return "method";
  }
  if (step.name === "auth" || step.name === "error") {
    return "auth";
  }
  return "done";
};

const stageLabel: Record<StageId, string> = {
  method: "Method",
  auth: "Sign in",
  done: "Done",
};

const Stepper = ({
  stages,
  current,
  complete,
}: {
  complete: boolean;
  current: StageId;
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
                {done ? (
                  <Icon className="size-2.5" icon={Tick02Icon} />
                ) : (
                  index + 1
                )}
              </span>
              <span className={cn(!active && "max-sm:sr-only")}>
                {stageLabel[stage]}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
};

// ---- Success / error -----------------------------------------------------------

const accountSummary = (connection: HarnessConnection) =>
  [
    connection.account.email ?? connection.account.name,
    connection.account.plan,
    authMethodLabel[connection.authMethod],
  ]
    .filter(Boolean)
    .join(" · ");

const MS_PER_SECOND = 1000;

const testSummary = (test: ConnectionTestResult) => {
  const took =
    test.durationMs === undefined
      ? ""
      : ` in ${(test.durationMs / MS_PER_SECOND).toFixed(1)}s`;
  if (test.ok) {
    return `Answered a test prompt${took}.`;
  }
  return test.error?.code === "rate_limited"
    ? "Token works, but the plan's usage limit is reached right now."
    : `Test prompt didn't pass${took}.`;
};

const SuccessStep = ({
  harness,
  connection,
  test,
  onDone,
}: {
  connection: HarnessConnection | null;
  harness: HarnessWithConnection;
  onDone: () => void;
  test?: ConnectionTestResult;
}) => (
  <div className="flex flex-col items-center gap-4 py-4 text-center">
    <span className="text-green grid size-12 animate-[pop-check_420ms_var(--ease-spring)_both] place-items-center rounded-full bg-[color-mix(in_srgb,var(--green)_12%,transparent)]">
      <Icon className="size-6" icon={Tick02Icon} />
    </span>
    <div role="status">
      <p className="text-md font-semibold tracking-[-0.01em]">
        {harness.name} is connected for this workspace
      </p>
      {connection ? (
        <p className="text-fg-2 mt-1 text-sm">{accountSummary(connection)}</p>
      ) : null}
      {test ? (
        <p className="text-fg-3 mt-1 flex items-center justify-center gap-1.5 text-xs">
          {test.ok ? (
            <Icon className="text-green size-3" icon={Tick02Icon} />
          ) : (
            <Icon className="text-amber size-3" icon={AlertCircleIcon} />
          )}
          {testSummary(test)}
        </p>
      ) : null}
    </div>
    {connection && harness.models.length > 0 ? (
      <div className="flex items-center gap-2 text-sm">
        <span className="text-fg-2">Default model</span>
        <DefaultModelSelect connection={connection} harness={harness} />
      </div>
    ) : null}
    <div className="flex flex-wrap justify-center gap-2">
      <Button onClick={onDone} variant="secondary">
        Done
      </Button>
      <Button asChild>
        <Link search={{ compose: 1 }} to="/dashboard">
          Hand off a thread
        </Link>
      </Button>
    </div>
  </div>
);

const failureCopy: Record<HarnessErrorCode, { icon: AppIcon; title: string }> =
  {
    cancelled: { icon: CancelCircleIcon, title: "Sign-in cancelled" },
    denied: { icon: CancelCircleIcon, title: "Access was denied" },
    timeout: { icon: TimerOffIcon, title: "Sign-in timed out" },
    expired: { icon: TimerOffIcon, title: "Sign-in expired" },
    "invalid-key": { icon: AlertCircleIcon, title: "Credentials rejected" },
    "invalid-code": { icon: AlertCircleIcon, title: "Code not accepted" },
    busy: { icon: AlertCircleIcon, title: "A sign-in is already running" },
    "device-code-disabled": {
      icon: AlertCircleIcon,
      title: "Device code login is off",
    },
    network: { icon: AlertCircleIcon, title: "Couldn't connect" },
  };

const ErrorStep = ({
  failure,
  onRetry,
  onChooseAnother,
}: {
  failure: StepFailure;
  onChooseAnother?: () => void;
  onRetry: () => void;
}) => {
  const { icon, title } = failureCopy[failure.code];
  const isCancel = failure.code === "cancelled";
  return (
    <div
      className="flex flex-col items-center gap-3 py-6 text-center"
      role="alert"
    >
      <Icon
        className={cn("size-[22px]", isCancel ? "text-fg-4" : "text-red")}
        icon={icon}
      />
      <div>
        <p className="text-md font-semibold tracking-[-0.01em]">{title}</p>
        <p className="text-fg-2 mx-auto mt-1 max-w-[340px] text-sm">
          {failure.message}
        </p>
      </div>
      <div className="mt-1 flex flex-wrap justify-center gap-2">
        {failure.help ? (
          <Button asChild variant="secondary">
            <a
              href={failure.help.href}
              rel="noopener noreferrer"
              target="_blank"
            >
              {failure.help.label}
              <Icon icon={LinkSquare02Icon} />
            </a>
          </Button>
        ) : null}
        {onChooseAnother ? (
          <Button onClick={onChooseAnother} variant="ghost">
            Choose another method
          </Button>
        ) : null}
        <Button autoFocus onClick={onRetry}>
          Try again
        </Button>
      </div>
    </div>
  );
};

// ---- Flow ----------------------------------------------------------------------

const AuthBody = ({
  harness,
  method,
  onConnected,
  onFailed,
}: {
  harness: HarnessWithConnection;
  method: HarnessAuthMethod;
  /** The backend already stored the connection. */
  onConnected: (test?: ConnectionTestResult) => void;
  onFailed: (failure: StepFailure) => void;
}) => {
  const { kind } = method;
  if (kind === "token") {
    return (
      <TokenStep harness={harness} method={method} onConnected={onConnected} />
    );
  }
  if (kind === "claude-paste") {
    return (
      <ClaudePasteStep
        harness={harness}
        onConnected={onConnected}
        onFailed={onFailed}
      />
    );
  }
  if (kind === "device-code") {
    return (
      <DeviceCodeStep
        harness={harness}
        onConnected={onConnected}
        onFailed={onFailed}
      />
    );
  }
  return null;
};

interface ConnectFlowProps {
  harness: HarnessWithConnection;
  /** Fixed when the flow opens (connecting flips the harness to connected). */
  isReconnect: boolean;
  /** The agent is connected (the backend stored it). */
  onConnected?: () => void;
  /** Back to the detail view (also after success). */
  onExit: () => void;
}

/** Multi-step connect / reconnect flow, rendered inside the detail sheet. */
export const ConnectFlow = ({
  harness,
  isReconnect,
  onConnected,
  onExit,
}: ConnectFlowProps) => {
  const methods = harness.authMethods;
  const [onlyMethod] = methods;
  const singleMethod = methods.length === 1 && onlyMethod !== undefined;
  const [step, setStep] = useState<Step>(() =>
    singleMethod ? { name: "auth", method: onlyMethod } : { name: "method" }
  );
  // Each attempt remounts the auth step so it starts from a clean state.
  const [attempt, setAttempt] = useState(0);

  const chooseMethod = useCallback((method: HarnessAuthMethod) => {
    setAttempt((value) => value + 1);
    setStep({ name: "auth", method });
  }, []);
  const failed = useCallback(
    (failure: StepFailure) =>
      setStep((current) =>
        current.name === "auth"
          ? { name: "error", method: current.method, failure }
          : current
      ),
    []
  );
  const liveConnected = useCallback(
    (test?: ConnectionTestResult) => {
      setStep((current) =>
        current.name === "auth" ? { name: "success", test } : current
      );
      onConnected?.();
    },
    [onConnected]
  );
  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
    setStep((current) =>
      current.name === "error"
        ? { name: "auth", method: current.method }
        : current
    );
  }, []);
  const chooseAnother = useCallback(() => setStep({ name: "method" }), []);

  const stages: StageId[] = [
    ...(singleMethod ? [] : (["method"] as const)),
    "auth",
    "done",
  ];
  const activeMethod = "method" in step ? step.method : undefined;

  const renderStep = () => {
    switch (step.name) {
      case "method":
        return <MethodStep methods={methods} onChoose={chooseMethod} />;
      case "auth":
        return (
          <AuthBody
            harness={harness}
            key={attempt}
            method={step.method}
            onConnected={liveConnected}
            onFailed={failed}
          />
        );
      case "success":
        return (
          <SuccessStep
            connection={harness.connection}
            harness={harness}
            onDone={onExit}
            test={step.test}
          />
        );
      default:
        return (
          <ErrorStep
            failure={step.failure}
            onChooseAnother={singleMethod ? undefined : chooseAnother}
            onRetry={retry}
          />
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
        {harness.name}
      </Button>
      <div className="mt-3 flex items-center gap-3">
        <HarnessTile icon={harness.icon} size={36} />
        <div className="min-w-0">
          <SheetTitle className="text-xl font-semibold tracking-[-0.018em]">
            {isReconnect ? "Reconnect" : "Connect"} {harness.name}
          </SheetTitle>
          <SheetDescription className="text-fg-2 flex items-center gap-1.5 text-sm">
            {activeMethod ? (
              <>
                <AuthMethodIcon
                  className="text-fg-3"
                  kind={activeMethod.kind}
                />
                {activeMethod.label}
              </>
            ) : (
              `${methods.length} ways to sign in`
            )}
          </SheetDescription>
        </div>
      </div>
      <p className="text-fg-2 mt-3 flex items-start gap-1.5 text-sm">
        <Icon
          aria-hidden="true"
          className="text-fg-3 mt-0.5 size-3.5 shrink-0"
          icon={UserMultipleIcon}
        />
        One account for the whole workspace: everyone's runs on {harness.name}{" "}
        use the account you connect here, not their own.
      </p>
      <div className="border-divider mt-4 border-b pb-3">
        <Stepper
          complete={step.name === "success"}
          current={stageOf(step)}
          stages={stages}
        />
      </div>
      <div className="relative mt-5 min-h-[260px]" key={step.name}>
        <div className="animate-rise-in">{renderStep()}</div>
      </div>
    </div>
  );
};
