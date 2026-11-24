import {
  AlertCircleIcon,
  InformationCircleIcon,
  LinkSquare02Icon,
  SecurityCheckIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { StepFailure } from "#/components/harnesses/connect-steps.tsx";
import {
  CopyButton,
  HandshakeArt,
  toFailure,
  useCountdown,
} from "#/components/harnesses/connect-steps.tsx";
import {
  formatCountdown,
  Spinner,
} from "#/components/harnesses/harness-ui.tsx";
import { Alert, AlertDescription } from "#/components/ui/alert.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import {
  closePopup,
  navigatePopup,
  openBlankPopup,
  openPopupAt,
} from "#/lib/auth-popup.ts";
import type {
  HarnessClient,
  HarnessDefinition,
  LoginAttempt,
  LoginStatus,
} from "#/lib/harness-types.ts";
import { HarnessError } from "#/lib/harness-types.ts";
import { harnessErrorCodeOf, useHarnessClient } from "#/lib/harnesses.ts";

// Live sign-in for Claude (paste the code back; the claude.ai sign-in runs in
// a Handoff container and its credentials are stored encrypted)
// and Codex (device code; parked, coming soon). These steps start the CLI,
// watch the attempt in Convex and finish when the backend reports
// `connected`. Interfaces: docs/harness-auth-plan.md, "Interfaces".

const POPUP_NAME = "handoff-claude-sign-in";
/** Grace after `expiresAt` before the UI gives up on a silent backend. */
const EXPIRY_GRACE_MS = 5000;
const CHATGPT_SECURITY_URL = "https://chatgpt.com/#settings/Security";
const DEVICE_CODE_HINT =
  "Enable device code login in your ChatGPT security settings";
const WHITESPACE = /\s+/gu;
const DEL = 127;
const FIRST_PRINTABLE = 32;

// ---- Attempt lifecycle -----------------------------------------------------------

const failureFor = (
  attempt: LoginAttempt,
  harness: HarnessDefinition
): StepFailure => {
  if (attempt.status === "expired") {
    return {
      code: "expired",
      message: "The sign-in expired before it finished. Start again.",
    };
  }
  if (attempt.status === "cancelled") {
    return {
      code: "cancelled",
      message: attempt.error?.message ?? "Nothing was connected.",
    };
  }
  const code = harnessErrorCodeOf(attempt.error?.code);
  if (code === "device-code-disabled") {
    return {
      code,
      message: `${DEVICE_CODE_HINT}, then try again. On a workspace plan, an admin turns it on in workspace permissions.`,
      help: { href: CHATGPT_SECURITY_URL, label: "Open ChatGPT settings" },
    };
  }
  if (code === "timeout") {
    return {
      code,
      message: "The sign-in wasn't finished in time. Start again.",
    };
  }
  if (code === "busy") {
    return {
      code,
      message: `Another ${harness.name} sign-in is already running. Finish or cancel it, then try again.`,
    };
  }
  return {
    code,
    message: attempt.error?.message ?? "Sign-in failed. Nothing was connected.",
  };
};

interface LoginCallbacks {
  onConnected: () => void;
  onFailed: (failure: StepFailure) => void;
}

/**
 * Starts a sign-in on demand, follows its attempt row, reports the outcome
 * once, and cancels it if the step goes away before it finished.
 */
const useLoginAttempt = (
  harness: HarnessDefinition,
  callbacks: LoginCallbacks
) => {
  const client = useHarnessClient();
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<LoginAttempt | null>(null);
  const [starting, setStarting] = useState(false);
  const live = useRef<{
    attemptId: string | null;
    finished: boolean;
    unmounted: boolean;
  }>({ attemptId: null, finished: false, unmounted: false });
  const latest = useRef({ callbacks, harness });
  latest.current = { callbacks, harness };

  const finish = useCallback((outcome: (cb: LoginCallbacks) => void) => {
    if (live.current.finished) {
      return;
    }
    live.current.finished = true;
    outcome(latest.current.callbacks);
  }, []);

  useEffect(() => {
    if (!attemptId) {
      return;
    }
    return client.watchLogin(
      attemptId,
      (next) => {
        if (next === null) {
          finish((cb) =>
            cb.onFailed({
              code: "expired",
              message: "This sign-in is no longer available. Start again.",
            })
          );
          return;
        }
        setAttempt(next);
        if (next.status === "connected") {
          finish((cb) => cb.onConnected());
          return;
        }
        if (
          next.status === "error" ||
          next.status === "expired" ||
          next.status === "cancelled"
        ) {
          finish((cb) => cb.onFailed(failureFor(next, latest.current.harness)));
        }
      },
      (error) => finish((cb) => cb.onFailed(toFailure(error)))
    );
  }, [client, attemptId, finish]);

  // A backend that goes quiet past the deadline still ends the step.
  const expiresAt = attempt?.expiresAt;
  useEffect(() => {
    if (expiresAt === undefined) {
      return;
    }
    const timer = setTimeout(
      () => {
        const id = live.current.attemptId;
        if (id && !live.current.finished) {
          client.cancelLogin(id).catch(() => undefined);
        }
        finish((cb) =>
          cb.onFailed({
            code: "expired",
            message: "The sign-in expired before it finished. Start again.",
          })
        );
      },
      Math.max(expiresAt - Date.now(), 0) + EXPIRY_GRACE_MS
    );
    return () => clearTimeout(timer);
  }, [client, expiresAt, finish]);

  // Leaving the step (back, sheet closed) cancels an unfinished sign-in.
  useEffect(() => {
    live.current.unmounted = false;
    return () => {
      const { attemptId: id, finished } = live.current;
      live.current.unmounted = true;
      if (id && !finished) {
        live.current.finished = true;
        client.cancelLogin(id).catch(() => undefined);
      }
    };
  }, [client]);

  /** Starts the sign-in; resolves to the attempt id, or null if it failed. */
  const start = useCallback(async () => {
    setStarting(true);
    try {
      const id = await client.startLogin(latest.current.harness.id);
      if (live.current.finished || live.current.unmounted) {
        // Cancelled or left while it was starting.
        client.cancelLogin(id).catch(() => undefined);
        return null;
      }
      live.current.attemptId = id;
      setAttemptId(id);
      return id;
    } catch (error) {
      finish((cb) => cb.onFailed(toFailure(error)));
      return null;
    } finally {
      setStarting(false);
    }
  }, [client, finish]);

  const cancel = useCallback(() => {
    const id = live.current.attemptId;
    if (id) {
      client.cancelLogin(id).catch(() => undefined);
    }
    finish((cb) =>
      cb.onFailed({ code: "cancelled", message: "Nothing was connected." })
    );
  }, [client, finish]);

  return {
    attempt,
    cancel,
    client,
    start,
    started: starting || attemptId !== null,
  };
};

// ---- Shared pieces ---------------------------------------------------------------

export const StepNumber = ({ n }: { n: number }) => (
  <span className="bg-surface-2 text-fg-2 grid size-5 shrink-0 place-items-center rounded-full border text-[11px] font-semibold">
    {n}
  </span>
);

const StatusRow = ({
  label,
  expiresAt,
  onCancel,
}: {
  expiresAt: number | null;
  label: string;
  onCancel: () => void;
}) => {
  const remaining = useCountdown(expiresAt);
  return (
    <div
      aria-live="polite"
      className="bg-surface-2 flex items-center gap-3 rounded-lg px-3 py-2.5"
      role="status"
    >
      <span className="bg-surface-3 relative h-1 w-14 shrink-0 overflow-hidden rounded-full">
        <span className="bg-primary absolute inset-y-0 left-0 w-1/3 animate-[cli-scan_1.4s_ease-in-out_infinite] rounded-full motion-reduce:animate-none" />
      </span>
      <span className="min-w-0 flex-1 text-sm">{label}</span>
      {expiresAt === null ? null : (
        <span className="text-fg-3 text-xs tabular-nums">
          <span className="sr-only">Expires in </span>
          {formatCountdown(remaining)}
        </span>
      )}
      <Button onClick={onCancel} size="sm" variant="ghost">
        Cancel
      </Button>
    </div>
  );
};

const Intro = ({
  harness,
  title,
  children,
  action,
}: {
  action: ReactNode;
  children: ReactNode;
  harness: HarnessDefinition;
  title: string;
}) => (
  <div className="flex flex-col items-center gap-4 py-4 text-center">
    <HandshakeArt harness={harness} waiting={false} />
    <div>
      <p className="text-md font-semibold tracking-[-0.01em]">{title}</p>
      <div className="text-fg-2 mx-auto mt-1 max-w-[360px] text-sm">
        {children}
      </div>
    </div>
    {action}
  </div>
);

// ---- Claude: paste the code ------------------------------------------------------

/**
 * Claude shows `code#state` after sign-in. Strip whitespace and control
 * characters (they sneak in when copying) and require both halves.
 */
const cleanClaudeCode = (raw: string) =>
  Array.from(raw)
    .filter((char) => {
      const point = char.codePointAt(0) ?? 0;
      return point >= FIRST_PRINTABLE && point !== DEL;
    })
    .join("")
    .replace(WHITESPACE, "");

const isFullClaudeCode = (code: string) => {
  const [secret, state, ...rest] = code.split("#");
  return Boolean(secret) && Boolean(state) && rest.length === 0;
};

const NOT_FULL_CODE =
  "That doesn't look like the full code. Copy all of it, including the part after #.";
const CODE_REJECTED =
  "Claude didn't accept that code. Copy it again from the Claude window, or open sign-in again for a new one.";

const claudeStatusLabel = (status: LoginStatus | undefined) => {
  if (status === "verifying") {
    return "Checking the code and creating the token…";
  }
  if (status === "awaiting-user") {
    return "Waiting for your code…";
  }
  return "Starting a secure sign-in…";
};

/** Step 2 of the Claude sign-in: paste `code#state`, send it, show verdicts. */
const ClaudeCodeForm = ({
  attempt,
  client,
}: {
  attempt: LoginAttempt | null;
  client: HarnessClient;
}) => {
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  const [code, setCode] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** The attempt's invalid_code only counts for a code the user just sent. */
  const [awaitingVerdict, setAwaitingVerdict] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // The code field is this step's one job: focus it as soon as it shows, so
  // the user can paste right away when they come back from the Claude window.
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const onChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setCode(event.target.value);
    setLocalError(null);
    setAwaitingVerdict(false);
  }, []);

  const attemptId = attempt?.id;
  const status = attempt?.status;
  /** Only an attempt waiting for a code accepts one. */
  const ready = status === "awaiting-user";
  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!ready || submitting) {
        return;
      }
      const cleaned = cleanClaudeCode(code);
      if (!isFullClaudeCode(cleaned)) {
        setLocalError(NOT_FULL_CODE);
        return;
      }
      if (!attemptId) {
        return;
      }
      setSubmitting(true);
      setLocalError(null);
      try {
        await client.submitClaudeCode(attemptId, cleaned);
        setAwaitingVerdict(true);
      } catch (caught) {
        const invalid =
          caught instanceof HarnessError && caught.code === "invalid-code";
        setLocalError(invalid ? CODE_REJECTED : toFailure(caught).message);
      } finally {
        setSubmitting(false);
      }
    },
    [attemptId, client, code, ready, submitting]
  );

  const rejected =
    awaitingVerdict && ready && attempt?.error?.code === "invalid_code";
  const error = localError ?? (rejected ? CODE_REJECTED : null);
  const verifying = status === "verifying";
  const busy = submitting || verifying;

  return (
    <form
      className="flex min-w-0 flex-1 flex-col gap-1.5"
      noValidate
      onSubmit={submit}
    >
      <label className="text-sm font-medium" htmlFor={inputId}>
        Paste the code Claude shows you
      </label>
      <div className="flex gap-2">
        <Input
          aria-describedby={error ? errorId : hintId}
          aria-invalid={error ? true : undefined}
          autoCapitalize="off"
          autoComplete="off"
          className="font-mono text-sm"
          id={inputId}
          onChange={onChange}
          placeholder="Paste code here"
          // Never `disabled`: a disabled input drops clicks, right-click
          // paste and Ctrl/Cmd+V (they land on the list item behind it).
          readOnly={busy}
          ref={inputRef}
          spellCheck={false}
          value={code}
        />
        <Button
          className="shrink-0"
          disabled={!ready || busy || code.trim() === ""}
          type="submit"
        >
          {submitting || verifying ? <Spinner /> : null}
          {verifying ? "Verifying…" : "Connect"}
        </Button>
      </div>
      {error ? (
        <p
          className="text-red flex items-start gap-1 text-xs"
          id={errorId}
          role="alert"
        >
          <Icon className="mt-px size-3 shrink-0" icon={AlertCircleIcon} />
          {error}
        </p>
      ) : (
        <p className="text-fg-3 text-xs" id={hintId}>
          Copy the whole code, including the part after the #.
        </p>
      )}
    </form>
  );
};

export const ClaudePasteStep = ({
  harness,
  onConnected,
  onFailed,
}: {
  harness: HarnessDefinition;
  onConnected: () => void;
  onFailed: (failure: StepFailure) => void;
}) => {
  const { attempt, cancel, client, start, started } = useLoginAttempt(harness, {
    onConnected,
    onFailed,
  });
  const popup = useRef<Window | null>(null);
  const [windowShown, setWindowShown] = useState(false);

  const authorizeUrl = attempt?.authorizeUrl;
  // Point the window opened on click at Claude once the URL is known.
  useEffect(() => {
    if (!authorizeUrl) {
      return;
    }
    setWindowShown(navigatePopup(popup.current, authorizeUrl));
    popup.current = null;
  }, [authorizeUrl]);

  useEffect(() => () => closePopup(popup.current), []);

  const begin = useCallback(async () => {
    // Synchronously in the click, before any await, or the browser blocks it.
    popup.current = openBlankPopup(POPUP_NAME);
    const id = await start();
    if (id === null) {
      closePopup(popup.current);
      popup.current = null;
    }
  }, [start]);

  const reopen = useCallback(() => {
    if (authorizeUrl) {
      setWindowShown(openPopupAt(POPUP_NAME, authorizeUrl));
    }
  }, [authorizeUrl]);

  if (!started) {
    return (
      <Intro
        action={
          <div className="flex flex-col items-center gap-2.5">
            <Button onClick={begin} size="lg">
              Open Claude sign-in
              <Icon icon={LinkSquare02Icon} />
            </Button>
            <p className="text-fg-3 flex max-w-[360px] items-start gap-1.5 text-left text-xs">
              <Icon
                className="mt-px size-3 shrink-0"
                icon={SecurityCheckIcon}
              />
              Handoff never sees your password. It keeps this Claude sign-in
              (encrypted) so every agent in this workspace can run on it;
              disconnect to delete it.
            </p>
          </div>
        }
        harness={harness}
        title="Sign in with Claude"
      >
        Sign in with the claude.ai account (Pro, Max, Team or Enterprise) the
        whole workspace runs on. A Claude window opens: sign in there, then copy
        the code it shows you back here.
      </Intro>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <ol className="flex flex-col gap-4">
        <li className="flex gap-3">
          <StepNumber n={1} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">
              Sign in to Claude in the window that opened
            </p>
            {authorizeUrl ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button
                  onClick={reopen}
                  size="sm"
                  variant={windowShown ? "secondary" : "default"}
                >
                  {windowShown
                    ? "Reopen Claude sign-in"
                    : "Open Claude sign-in"}
                  <Icon icon={LinkSquare02Icon} />
                </Button>
                {windowShown ? null : (
                  <span className="text-fg-3 text-xs">
                    Your browser blocked the window.
                  </span>
                )}
              </div>
            ) : (
              <Skeleton className="mt-2 h-6.5 w-40" />
            )}
          </div>
        </li>
        <li className="flex gap-3">
          <StepNumber n={2} />
          <ClaudeCodeForm attempt={attempt} client={client} />
        </li>
      </ol>
      <StatusRow
        expiresAt={attempt?.expiresAt ?? null}
        label={claudeStatusLabel(attempt?.status)}
        onCancel={cancel}
      />
    </div>
  );
};

// ---- Codex: device code ----------------------------------------------------------

const codexStatusLabel = (status: LoginStatus | undefined) => {
  if (status === "verifying") {
    return "Approved. Finishing sign-in…";
  }
  if (status === "awaiting-user") {
    return "Waiting for you to approve in ChatGPT…";
  }
  return "Getting a sign-in code…";
};

const DeviceCodeHint = ({ className }: { className?: string }) => (
  <p className={cn("text-fg-3 text-xs", className)}>
    Code not accepted?{" "}
    <a
      className="text-primary underline-offset-3 hover:underline"
      href={CHATGPT_SECURITY_URL}
      rel="noopener noreferrer"
      target="_blank"
    >
      {DEVICE_CODE_HINT}
    </a>
    .
  </p>
);

export const DeviceCodeStep = ({
  harness,
  onConnected,
  onFailed,
}: {
  harness: HarnessDefinition;
  onConnected: () => void;
  onFailed: (failure: StepFailure) => void;
}) => {
  const { attempt, cancel, start, started } = useLoginAttempt(harness, {
    onConnected,
    onFailed,
  });
  const begin = useCallback(async () => {
    await start();
  }, [start]);

  if (!started) {
    return (
      <Intro
        action={
          <div className="flex w-full max-w-[400px] flex-col items-center gap-3">
            <Button onClick={begin} size="lg">
              Get a sign-in code
            </Button>
            <Alert className="text-left" variant="info">
              <Icon icon={InformationCircleIcon} />
              <AlertDescription className="text-foreground">
                {DEVICE_CODE_HINT} first.{" "}
                <a
                  className="text-primary underline-offset-3 hover:underline"
                  href={CHATGPT_SECURITY_URL}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  Open settings
                </a>
              </AlertDescription>
            </Alert>
          </div>
        }
        harness={harness}
        title="Sign in with ChatGPT"
      >
        Use your ChatGPT plan. Handoff gets a one-time code; you enter it on
        OpenAI's sign-in page. Your password is never shared with Handoff.
      </Intro>
    );
  }

  const verificationUrl = attempt?.verificationUrl;
  const userCode = attempt?.userCode;
  return (
    <div className="flex flex-col gap-4">
      <ol className="flex flex-col gap-4">
        <li className="flex gap-3">
          <StepNumber n={1} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">Open the ChatGPT sign-in page</p>
            {verificationUrl ? (
              <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2">
                <Button asChild size="sm">
                  <a
                    href={verificationUrl}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    Open sign-in page
                    <Icon icon={LinkSquare02Icon} />
                  </a>
                </Button>
                <code className="text-fg-3 min-w-0 truncate font-mono text-xs">
                  {verificationUrl}
                </code>
              </div>
            ) : (
              <Skeleton className="mt-2 h-6.5 w-48" />
            )}
          </div>
        </li>
        <li className="flex gap-3">
          <StepNumber n={2} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">Enter this one-time code</p>
            <div className="bg-sunken mt-2 flex items-center gap-3 rounded-lg border py-2 pr-2 pl-3.5">
              {userCode ? (
                <output
                  aria-label="One-time code"
                  className="min-w-0 flex-1 font-mono text-2xl font-semibold tracking-[0.12em] tabular-nums"
                >
                  {userCode}
                </output>
              ) : (
                <Skeleton className="h-7 flex-1" />
              )}
              {userCode ? (
                <CopyButton label="Copy code" text={userCode} />
              ) : null}
            </div>
            <DeviceCodeHint className="mt-2" />
          </div>
        </li>
      </ol>
      <StatusRow
        expiresAt={attempt?.expiresAt ?? null}
        label={codexStatusLabel(attempt?.status)}
        onCancel={cancel}
      />
    </div>
  );
};
