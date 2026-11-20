import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import {
  ArrowRightIcon,
  CheckIcon,
  CircleAlertIcon,
  CopyIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  LockIcon,
  SearchIcon,
} from "lucide-react";
import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { LogoTile } from "#/components/brand/logo.tsx";
import { HarnessTile } from "#/components/harnesses/harness-badges.tsx";
import {
  AuthMethodIcon,
  formatCountdown,
  formatRelative,
  Spinner,
} from "#/components/harnesses/harness-ui.tsx";
import { MockAuthWindow } from "#/components/harnesses/mock-auth-window.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import {
  closePopup,
  navigatePopup,
  openBlankPopup,
  openPopupAt,
} from "#/lib/auth-popup.ts";
import type {
  AuthorizationRequest,
  CliLoginSession,
  HarnessAccount,
  HarnessAuthMethod,
  HarnessDefinition,
  HarnessErrorCode,
} from "#/lib/harness-types.ts";
import { isHarnessError, isMockAuthorizationUrl } from "#/lib/harness-types.ts";
import { previewHarnessClient } from "#/lib/harnesses-mock.ts";

// Steps for the sign-in methods without a live backend (API key, OAuth popup,
// CLI link) plus the shared pieces. Claude and Codex sign in through
// live-login-steps.tsx.

/** How long a sign-in window or CLI code may stay pending. */
const AUTH_TIMEOUT_MS = 120_000;
const COPIED_RESET_MS = 2000;
const TICK_MS = 1000;
const POPUP_NAME = "handoff-harness-auth";

export interface StepFailure {
  code: HarnessErrorCode;
  /** A page that fixes the problem (e.g. vendor security settings). */
  help?: { href: string; label: string };
  message: string;
}

export const toFailure = (error: unknown): StepFailure =>
  isHarnessError(error)
    ? { code: error.code, message: error.message }
    : { code: "network", message: "Something went wrong. Try again." };

// ---- Method ------------------------------------------------------------------

export const MethodStep = ({
  methods,
  onChoose,
}: {
  methods: readonly HarnessAuthMethod[];
  onChoose: (method: HarnessAuthMethod) => void;
}) => {
  const choose = (method: HarnessAuthMethod) => () => onChoose(method);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-fg-2 mb-1 text-sm">
        How should Handoff authenticate? You can change this later.
      </p>
      {methods.map((method) => (
        <button
          className="group bg-background hover:border-border-strong hover:bg-surface-2 focus-visible:border-ring flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
          key={method.kind}
          onClick={choose(method)}
          type="button"
        >
          <span className="bg-surface-2 text-fg-2 grid size-8 shrink-0 place-items-center rounded-lg border">
            <AuthMethodIcon kind={method.kind} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span className="text-base font-medium">{method.label}</span>
              {method.recommended ? (
                <Badge variant="brand">Recommended</Badge>
              ) : null}
            </span>
            <span className="text-fg-2 block text-sm">
              {method.description}
            </span>
          </span>
          <ArrowRightIcon
            aria-hidden="true"
            className="text-fg-4 group-hover:text-fg-2 size-3.5 shrink-0 transition-transform group-hover:translate-x-0.5"
          />
        </button>
      ))}
    </div>
  );
};

// ---- API key -----------------------------------------------------------------

export const ApiKeyStep = ({
  harness,
  method,
  onAuthenticated,
}: {
  harness: HarnessDefinition;
  method: HarnessAuthMethod;
  onAuthenticated: (account: HarnessAccount) => void;
}) => {
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  const [key, setKey] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setKey(event.target.value);
    setError(null);
  }, []);
  const toggleReveal = useCallback(() => setRevealed((value) => !value), []);
  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!key.trim()) {
        setError("Paste a key to continue.");
        return;
      }
      setPending(true);
      setError(null);
      try {
        const account = await previewHarnessClient.validateApiKey(
          harness.id,
          key
        );
        onAuthenticated(account);
      } catch (caught) {
        setError(toFailure(caught).message);
        setPending(false);
      }
    },
    [harness.id, key, onAuthenticated]
  );

  const placeholder = method.keyPrefix ? `${method.keyPrefix}…` : "Paste key";
  return (
    <form className="flex flex-col gap-3.5" noValidate onSubmit={submit}>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <label className="text-sm font-medium" htmlFor={inputId}>
            {method.label}
          </label>
          {method.envVar ? (
            <code className="text-fg-3 font-mono text-[11px]">
              {method.envVar}
            </code>
          ) : null}
        </div>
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
            aria-label={revealed ? "Hide key" : "Show key"}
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
          <p className="text-fg-3 text-xs" id={hintId}>
            {method.description} Stored encrypted; Handoff only ever shows the
            last 4 characters.
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={pending} type="submit">
          {pending ? <Spinner /> : null}
          {pending ? "Validating…" : "Validate key"}
        </Button>
        {method.keyUrl ? (
          <Button asChild variant="ghost">
            <a href={method.keyUrl} rel="noopener noreferrer" target="_blank">
              Create a key
              <ExternalLinkIcon />
            </a>
          </Button>
        ) : null}
      </div>
    </form>
  );
};

// ---- OAuth / GitHub App --------------------------------------------------------

export const HandshakeArt = ({
  harness,
  waiting,
}: {
  harness: HarnessDefinition;
  waiting: boolean;
}) => (
  <div aria-hidden="true" className="flex items-center justify-center gap-3">
    <LogoTile size={40} />
    <span className="flex gap-1">
      {[0, 1, 2].map((dot) => (
        <span
          className={cn(
            "bg-fg-4 size-1.5 rounded-full",
            waiting && "animate-pulse"
          )}
          key={dot}
          style={{ animationDelay: `${dot * 180}ms` }}
        />
      ))}
    </span>
    <span className="relative">
      {waiting ? (
        <span className="border-brand-line absolute -inset-1.5 animate-ping rounded-2xl border [animation-duration:1.8s]" />
      ) : null}
      <HarnessTile icon={harness.icon} size={40} />
    </span>
  </div>
);

export const useCountdown = (deadline: number | null) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadline === null) {
      return;
    }
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [deadline]);
  return deadline === null ? 0 : deadline - now;
};

export const AuthorizeStep = ({
  harness,
  method,
  loginHint,
  onAuthenticated,
  onFailed,
}: {
  harness: HarnessDefinition;
  loginHint?: string;
  method: HarnessAuthMethod & { kind: "oauth" | "github" };
  onAuthenticated: (account: HarnessAccount) => void;
  onFailed: (failure: StepFailure) => void;
}) => {
  const provider = method.provider ?? harness.vendor;
  const [request, setRequest] = useState<AuthorizationRequest | null>(null);
  const [opening, setOpening] = useState(false);
  const [windowOpen, setWindowOpen] = useState(false);
  const [deadline, setDeadline] = useState<number | null>(null);
  const controller = useRef<AbortController | null>(null);
  const timedOut = useRef(false);
  const remaining = useCountdown(deadline);

  // Abort quietly when the step unmounts (sheet closed, back pressed).
  useEffect(
    () => () => {
      const active = controller.current;
      controller.current = null;
      active?.abort();
    },
    []
  );

  // Opens the popup synchronously in the click (popup blockers only allow
  // windows opened by a user gesture), then points it at the vendor once the
  // URL is known. The simulated client draws its window in-app instead.
  const start = useCallback(async () => {
    const popup = previewHarnessClient.simulatesSignInWindow
      ? null
      : openBlankPopup(POPUP_NAME);
    setOpening(true);
    const abort = new AbortController();
    controller.current = abort;
    timedOut.current = false;
    try {
      let next: AuthorizationRequest;
      try {
        next = await previewHarnessClient.authorize(harness.id, method.kind, {
          loginHint,
        });
      } catch (caught) {
        closePopup(popup);
        throw caught;
      }
      const inApp = isMockAuthorizationUrl(next.url);
      if (inApp) {
        closePopup(popup);
      }
      setRequest(next);
      setWindowOpen(inApp || navigatePopup(popup, next.url));
      setDeadline(Date.now() + AUTH_TIMEOUT_MS);
      setOpening(false);
      const timer = setTimeout(() => {
        timedOut.current = true;
        abort.abort();
      }, AUTH_TIMEOUT_MS);
      try {
        const account = await previewHarnessClient.waitForAuthorization(
          next,
          abort.signal
        );
        onAuthenticated(account);
      } finally {
        clearTimeout(timer);
      }
    } catch (caught) {
      if (controller.current !== abort) {
        return;
      }
      if (timedOut.current) {
        onFailed({
          code: "timeout",
          message: `${provider} didn't respond within 2 minutes.`,
        });
        return;
      }
      onFailed(toFailure(caught));
    }
  }, [harness.id, method.kind, loginHint, provider, onAuthenticated, onFailed]);

  const cancel = useCallback(() => controller.current?.abort(), []);
  const closeWindow = useCallback(() => setWindowOpen(false), []);
  const reopenWindow = useCallback(() => {
    if (request && !isMockAuthorizationUrl(request.url)) {
      openPopupAt(POPUP_NAME, request.url);
    }
    setWindowOpen(true);
  }, [request]);

  if (!request) {
    return (
      <div className="flex flex-col items-center gap-4 py-4 text-center">
        <HandshakeArt harness={harness} waiting={false} />
        <div>
          <p className="text-md font-semibold tracking-[-0.01em]">
            {method.label}
          </p>
          <p className="text-fg-2 mx-auto mt-1 max-w-[340px] text-sm">
            {method.description} A {provider} window opens to finish signing in.
          </p>
        </div>
        <Button disabled={opening} onClick={start} size="lg">
          {opening ? <Spinner /> : <AuthMethodIcon kind={method.kind} />}
          Continue with {provider}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-4 py-4 text-center">
      <HandshakeArt harness={harness} waiting />
      <div aria-live="polite" role="status">
        <p className="text-md font-semibold tracking-[-0.01em]">
          Waiting for authorization…
        </p>
        <p className="text-fg-2 mx-auto mt-1 max-w-[340px] text-sm">
          Approve access in the {provider} window. This updates on its own.
        </p>
      </div>
      <p className="text-fg-3 text-xs tabular-nums">
        Expires in {formatCountdown(remaining)}
      </p>
      <div className="flex gap-2">
        <Button onClick={cancel} variant="secondary">
          Cancel
        </Button>
        {windowOpen ? null : (
          <Button onClick={reopenWindow} variant="ghost">
            Reopen window
            <ExternalLinkIcon />
          </Button>
        )}
      </div>
      {windowOpen && isMockAuthorizationUrl(request.url) ? (
        <MockAuthWindow
          harness={harness}
          kind={method.kind}
          loginHint={loginHint}
          onClose={closeWindow}
          provider={provider}
          request={request}
        />
      ) : null}
    </div>
  );
};

// ---- CLI ---------------------------------------------------------------------

export const CopyButton = ({
  text,
  label = "Copy command",
}: {
  label?: string;
  text: string;
}) => {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = setTimeout(() => setCopied(false), COPIED_RESET_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }, [text]);
  return (
    <Button
      aria-label={copied ? "Copied" : label}
      className="shrink-0"
      onClick={copy}
      size="sm"
      variant="secondary"
    >
      {copied ? <CheckIcon className="text-green" /> : <CopyIcon />}
      <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
    </Button>
  );
};

export const CliStep = ({
  harness,
  onAuthenticated,
  onFailed,
}: {
  harness: HarnessDefinition;
  onAuthenticated: (account: HarnessAccount) => void;
  onFailed: (failure: StepFailure) => void;
}) => {
  const [session, setSession] = useState<CliLoginSession | null>(null);
  const controller = useRef<AbortController | null>(null);
  const remaining = useCountdown(session?.expiresAt ?? null);
  const done = useRef({ onAuthenticated, onFailed });
  done.current = { onAuthenticated, onFailed };

  useEffect(() => {
    const abort = new AbortController();
    controller.current = abort;
    let active = true;
    const run = async () => {
      try {
        const next = await previewHarnessClient.startCliLogin(harness.id);
        if (!active) {
          return;
        }
        setSession(next);
        const account = await previewHarnessClient.waitForCli(
          next,
          abort.signal
        );
        if (active) {
          done.current.onAuthenticated(account);
        }
      } catch (caught) {
        if (active) {
          done.current.onFailed(toFailure(caught));
        }
      }
    };
    run();
    return () => {
      active = false;
      abort.abort();
    };
  }, [harness.id]);

  // Cancelling keeps the effect "active", so the rejection reaches onFailed.
  const cancel = useCallback(() => controller.current?.abort(), []);

  return (
    <div className="flex flex-col gap-4">
      <ol className="flex flex-col gap-3.5">
        <li className="flex gap-3">
          <span className="bg-surface-2 text-fg-2 grid size-5 shrink-0 place-items-center rounded-full border text-[11px] font-semibold">
            1
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">
              On the machine where {harness.name} is signed in, run:
            </p>
            <div className="bg-sunken mt-2 flex items-center gap-2 rounded-lg border py-1.5 pr-1.5 pl-3">
              {session ? (
                <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap">
                  {session.command}
                </code>
              ) : (
                <Skeleton className="h-4 flex-1" />
              )}
              {session ? <CopyButton text={session.command} /> : null}
            </div>
          </div>
        </li>
        <li className="flex gap-3">
          <span className="bg-surface-2 text-fg-2 grid size-5 shrink-0 place-items-center rounded-full border text-[11px] font-semibold">
            2
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">
              Check the CLI shows the same code
            </p>
            <p className="mt-1.5 font-mono text-lg tracking-[0.12em]">
              {session?.code ?? "····-····"}
            </p>
          </div>
        </li>
      </ol>
      <div
        aria-live="polite"
        className="bg-surface-2 flex items-center gap-3 rounded-lg px-3 py-2.5"
        role="status"
      >
        <span className="bg-surface-3 relative h-1 w-14 shrink-0 overflow-hidden rounded-full">
          <span className="bg-primary absolute inset-y-0 left-0 w-1/3 animate-[cli-scan_1.4s_ease-in-out_infinite] rounded-full motion-reduce:animate-none" />
        </span>
        <span className="flex-1 text-sm">Waiting for CLI…</span>
        {session ? (
          <span className="text-fg-3 text-xs tabular-nums">
            {formatCountdown(remaining)}
          </span>
        ) : null}
        <Button onClick={cancel} size="sm" variant="ghost">
          Cancel
        </Button>
      </div>
    </div>
  );
};

// ---- Repositories --------------------------------------------------------------

export type RepoSelection = "all" | readonly string[];

export const ReposStep = ({
  harness,
  initial,
  onContinue,
}: {
  harness: HarnessDefinition;
  initial?: RepoSelection;
  onContinue: (selection: RepoSelection) => void;
}) => {
  const { data: repos, isPending } = useQuery({
    queryKey: ["harness-repositories", harness.id],
    queryFn: () => previewHarnessClient.listRepositories(harness.id),
  });
  const [mode, setMode] = useState<"all" | "selected">(
    initial && initial !== "all" ? "selected" : "all"
  );
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(initial && initial !== "all" ? initial : [])
  );
  const [filter, setFilter] = useState("");

  const onMode = useCallback((value: string) => {
    if (value === "all" || value === "selected") {
      setMode(value);
    }
  }, []);
  const onFilter = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setFilter(event.target.value),
    []
  );
  const toggle = (fullName: string) => (checked: boolean | "indeterminate") =>
    setSelected((current) => {
      const next = new Set(current);
      if (checked === true) {
        next.add(fullName);
      } else {
        next.delete(fullName);
      }
      return next;
    });
  const submit = useCallback(
    () => onContinue(mode === "all" ? "all" : [...selected]),
    [mode, selected, onContinue]
  );

  const visible = (repos ?? []).filter((repo) =>
    repo.fullName.toLowerCase().includes(filter.trim().toLowerCase())
  );
  const blocked = mode === "selected" && selected.size === 0;

  return (
    <div className="flex flex-col gap-3.5">
      <p className="text-fg-2 text-sm">
        Which GitHub repositories may {harness.name} clone and open pull
        requests in?
      </p>
      <ToggleGroup
        aria-label="Repository access"
        onValueChange={onMode}
        type="single"
        value={mode}
      >
        <ToggleGroupItem value="all">All repositories</ToggleGroupItem>
        <ToggleGroupItem value="selected">
          Only select repositories
        </ToggleGroupItem>
      </ToggleGroup>
      {mode === "selected" ? (
        <div className="animate-rise-in overflow-hidden rounded-xl border">
          <div className="border-divider relative border-b p-2">
            <SearchIcon
              aria-hidden="true"
              className="text-fg-4 absolute top-1/2 left-4 size-3.5 -translate-y-1/2"
            />
            <Input
              aria-label="Filter repositories"
              className="h-7 border-0 pl-[30px] shadow-none focus-visible:shadow-none"
              onChange={onFilter}
              placeholder="Filter repositories"
              value={filter}
            />
          </div>
          <ul aria-busy={isPending} className="max-h-[248px] overflow-y-auto">
            {isPending
              ? [0, 1, 2, 3].map((row) => (
                  <li
                    className="border-divider flex h-10 items-center gap-2.5 border-t px-3.5 first:border-t-0"
                    key={row}
                  >
                    <Skeleton className="size-4" />
                    <Skeleton className="h-3.5 w-40" />
                  </li>
                ))
              : visible.map((repo) => (
                  <li
                    className="border-divider border-t first:border-t-0"
                    key={repo.fullName}
                  >
                    <label className="hover:bg-surface-2 flex min-h-10 cursor-pointer items-center gap-2.5 px-3.5">
                      <Checkbox
                        checked={selected.has(repo.fullName)}
                        onCheckedChange={toggle(repo.fullName)}
                      />
                      <span className="min-w-0 flex-1 truncate text-sm">
                        {repo.fullName}
                      </span>
                      {repo.isPrivate ? (
                        <LockIcon
                          aria-label="Private"
                          className="text-fg-4 size-3"
                        />
                      ) : null}
                      <span className="text-fg-3 w-14 text-right text-xs">
                        {formatRelative(repo.updatedAt)}
                      </span>
                    </label>
                  </li>
                ))}
            {!isPending && visible.length === 0 ? (
              <li className="text-fg-3 px-3.5 py-4 text-center text-sm">
                No repositories match “{filter}”.
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}
      <div className="flex items-center gap-2">
        <Button disabled={blocked} onClick={submit}>
          Continue
        </Button>
        <span className="text-fg-3 text-xs">
          {mode === "selected"
            ? `${selected.size} selected`
            : "Includes repositories added later"}
        </span>
      </div>
    </div>
  );
};
