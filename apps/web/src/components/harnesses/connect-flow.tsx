import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  ArrowLeftIcon,
  CheckIcon,
  CircleAlertIcon,
  CircleXIcon,
  ExternalLinkIcon,
  TimerOffIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  RepoSelection,
  StepFailure,
} from "#/components/harnesses/connect-steps.tsx";
import {
  ApiKeyStep,
  AuthorizeStep,
  CliStep,
  MethodStep,
  ReposStep,
} from "#/components/harnesses/connect-steps.tsx";
import { DefaultModelSelect } from "#/components/harnesses/default-model-select.tsx";
import { HarnessTile } from "#/components/harnesses/harness-badges.tsx";
import { AuthMethodIcon, Spinner } from "#/components/harnesses/harness-ui.tsx";
import {
  ClaudePasteStep,
  DeviceCodeStep,
} from "#/components/harnesses/live-login-steps.tsx";
import { TokenStep } from "#/components/harnesses/token-step.tsx";
import { Button } from "#/components/ui/button.tsx";
import { SheetDescription, SheetTitle } from "#/components/ui/sheet.tsx";
import { useCurrentUser } from "#/lib/auth-user.ts";
import type {
  ConnectionTestResult,
  HarnessAccount,
  HarnessAuthMethod,
  HarnessConnection,
  HarnessErrorCode,
  HarnessWithConnection,
} from "#/lib/harness-types.ts";
import { authMethodLabel } from "#/lib/harness-types.ts";
import { previewHarnessClient } from "#/lib/harnesses-mock.ts";

type Step =
  | { name: "method" }
  | { name: "auth"; method: HarnessAuthMethod }
  | { name: "repos"; method: HarnessAuthMethod; account: HarnessAccount }
  | {
      name: "verify";
      method: HarnessAuthMethod;
      account: HarnessAccount;
      repositories: RepoSelection;
    }
  /** null: a live sign-in; the connection arrives through `harness`. */
  | {
      name: "success";
      connection: HarnessConnection | null;
      /** Live token connects: the test prompt that validated it. */
      test?: ConnectionTestResult;
    }
  | { name: "error"; method: HarnessAuthMethod; failure: StepFailure };

type StageId = "method" | "auth" | "repos" | "done";

const stageOf = (step: Step): StageId => {
  if (step.name === "method") {
    return "method";
  }
  if (step.name === "auth" || step.name === "error") {
    return "auth";
  }
  return step.name === "repos" ? "repos" : "done";
};

const stageLabel: Record<StageId, string> = {
  method: "Method",
  auth: "Sign in",
  repos: "Repositories",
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
                {done ? <CheckIcon className="size-2.5" /> : index + 1}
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

// ---- Verify --------------------------------------------------------------------

const VERIFY_STEP_MS = 650;
const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const verifyChecks = (harness: HarnessWithConnection) => [
  "Checking credentials",
  harness.runtimes.includes("cloud")
    ? "Starting a test sandbox"
    : "Reaching the Handoff runner",
  harness.models.length > 0 ? "Loading available models" : "Reading agent info",
  ...(harness.repoAccess ? ["Checking repository access"] : []),
];

const VerifyStep = ({
  harness,
  method,
  account,
  repositories,
  onConnected,
  onFailed,
}: {
  account: HarnessAccount;
  harness: HarnessWithConnection;
  method: HarnessAuthMethod;
  onConnected: (connection: HarnessConnection) => void;
  onFailed: (failure: StepFailure) => void;
  repositories: RepoSelection;
}) => {
  const checks = verifyChecks(harness);
  const [completed, setCompleted] = useState(0);
  const input = useRef({
    harness,
    method,
    account,
    repositories,
    onConnected,
    onFailed,
  });

  useEffect(() => {
    let active = true;
    const { current } = input;
    const total = verifyChecks(current.harness).length;
    // The real connect runs while the checklist animates; both must finish.
    const connecting = previewHarnessClient.connect({
      harnessId: current.harness.id,
      authMethod: current.method.kind,
      account: current.account,
      defaultModelId:
        current.harness.connection?.defaultModelId ??
        current.harness.models[0]?.id,
      repositories: current.repositories,
    });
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
            message: `Couldn't finish connecting ${current.harness.name}.`,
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
          Verifying {harness.name}
        </p>
        <p className="text-fg-2 mt-0.5 text-sm">
          Signed in as {account.email ?? account.name}.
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
      <CheckIcon className="size-6" strokeWidth={2.2} />
    </span>
    <div role="status">
      <p className="text-md font-semibold tracking-[-0.01em]">
        {harness.name} is connected
      </p>
      {connection ? (
        <p className="text-fg-2 mt-1 text-sm">{accountSummary(connection)}</p>
      ) : null}
      {test ? (
        <p className="text-fg-3 mt-1 flex items-center justify-center gap-1.5 text-xs">
          {test.ok ? (
            <CheckIcon aria-hidden="true" className="text-green size-3" />
          ) : (
            <CircleAlertIcon aria-hidden="true" className="text-amber size-3" />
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

const failureCopy: Record<
  HarnessErrorCode,
  { icon: typeof CircleXIcon; title: string }
> = {
  cancelled: { icon: CircleXIcon, title: "Sign-in cancelled" },
  denied: { icon: CircleXIcon, title: "Access was denied" },
  timeout: { icon: TimerOffIcon, title: "Sign-in timed out" },
  expired: { icon: TimerOffIcon, title: "Sign-in expired" },
  "invalid-key": { icon: CircleAlertIcon, title: "Credentials rejected" },
  "invalid-code": { icon: CircleAlertIcon, title: "Code not accepted" },
  busy: { icon: CircleAlertIcon, title: "A sign-in is already running" },
  "device-code-disabled": {
    icon: CircleAlertIcon,
    title: "Device code login is off",
  },
  network: { icon: CircleAlertIcon, title: "Couldn't connect" },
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
  const { icon: Icon, title } = failureCopy[failure.code];
  const isCancel = failure.code === "cancelled";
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
              <ExternalLinkIcon />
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
  loginHint,
  onAuthenticated,
  onConnected,
  onFailed,
}: {
  harness: HarnessWithConnection;
  loginHint: string;
  method: HarnessAuthMethod;
  onAuthenticated: (account: HarnessAccount) => void;
  /** Live sign-ins: the backend already stored the connection. */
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
  if (kind === "api-key") {
    return (
      <ApiKeyStep
        harness={harness}
        method={method}
        onAuthenticated={onAuthenticated}
      />
    );
  }
  if (kind === "cli") {
    return (
      <CliStep
        harness={harness}
        onAuthenticated={onAuthenticated}
        onFailed={onFailed}
      />
    );
  }
  return (
    <AuthorizeStep
      harness={harness}
      loginHint={loginHint || undefined}
      method={{ ...method, kind }}
      onAuthenticated={onAuthenticated}
      onFailed={onFailed}
    />
  );
};

interface ConnectFlowProps {
  harness: HarnessWithConnection;
  /** Back to the detail view (also after success). */
  /** Fixed when the flow opens (connecting flips the harness to connected). */
  isReconnect: boolean;
  onExit: () => void;
}

/** Multi-step connect / reconnect flow, rendered inside the detail sheet. */
export const ConnectFlow = ({
  harness,
  isReconnect,
  onExit,
}: ConnectFlowProps) => {
  const viewer = useCurrentUser();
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
  const authenticated = useCallback(
    (account: HarnessAccount) =>
      setStep((current) => {
        if (current.name !== "auth") {
          return current;
        }
        return harness.repoAccess
          ? { name: "repos", method: current.method, account }
          : {
              name: "verify",
              method: current.method,
              account,
              repositories: "all",
            };
      }),
    [harness.repoAccess]
  );
  const failed = useCallback(
    (failure: StepFailure) =>
      setStep((current) =>
        current.name === "auth" || current.name === "verify"
          ? { name: "error", method: current.method, failure }
          : current
      ),
    []
  );
  const reposChosen = useCallback(
    (repositories: RepoSelection) =>
      setStep((current) =>
        current.name === "repos"
          ? { ...current, name: "verify", repositories }
          : current
      ),
    []
  );
  const connected = useCallback(
    (connection: HarnessConnection) => setStep({ name: "success", connection }),
    []
  );
  const liveConnected = useCallback(
    (test?: ConnectionTestResult) =>
      setStep((current) =>
        current.name === "auth"
          ? { name: "success", connection: null, test }
          : current
      ),
    []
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
    ...(harness.repoAccess ? (["repos"] as const) : []),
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
            loginHint={viewer.email}
            method={step.method}
            onAuthenticated={authenticated}
            onConnected={liveConnected}
            onFailed={failed}
          />
        );
      case "repos":
        return (
          <ReposStep
            harness={harness}
            initial={harness.connection?.repositories}
            onContinue={reposChosen}
          />
        );
      case "verify":
        return (
          <VerifyStep
            account={step.account}
            harness={harness}
            method={step.method}
            onConnected={connected}
            onFailed={failed}
            repositories={step.repositories}
          />
        );
      case "success":
        return (
          <SuccessStep
            connection={step.connection ?? harness.connection}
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
        <ArrowLeftIcon />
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
