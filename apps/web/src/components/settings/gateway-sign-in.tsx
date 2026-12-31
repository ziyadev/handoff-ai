import { api } from "@handoff/backend/convex/_generated/api";
import {
  CheckmarkCircle02Icon,
  LinkSquare02Icon,
} from "@hugeicons/core-free-icons";
import { useAction } from "convex/react";
import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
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

// The local runtime's sign-ins (desktop app), shared by Settings > AI
// accounts, onboarding and the Agents catalog. The browser can't reach
// the runtime, so every call goes through Convex actions (api.llmGateway.*),
// which call it with the service secret.

export type GatewayStatus = typeof api.llmGateway.status._returnType;
export type GatewayProvider = GatewayStatus["providers"][number];
export type LoginView = typeof api.llmGateway.login._returnType;
export type ProviderId =
  | "anthropic"
  | "openai-codex"
  | "github-copilot"
  | "google-antigravity"
  | "google-gemini-cli"
  | "openai"
  | "openrouter";

const POLL_MS = 2000;

/** Opens the sign-in page; the desktop shell sends it to the system browser. */
export const openExternal = (url: string) => {
  window.open(url, "_blank", "noopener,noreferrer");
};

export interface Gateway {
  loading: boolean;
  /** Reads the status again; resolves to it (null: it failed). */
  refresh: () => Promise<GatewayStatus | null>;
  status: GatewayStatus | null;
}

/** While the page is open, the sign-ins are read again this often. */
const STATUS_EVERY_MS = 10_000;
/** A read that failed is tried again this soon. */
const STATUS_RETRY_MS = 2000;

/**
 * The runtime's sign-ins, as they are now: read on mount, on `refresh`,
 * every STATUS_EVERY_MS while the window is in view, and again as soon as
 * it comes back into view. A sign-in or sign-out made anywhere (another
 * window, a CLI, a failed renewal) shows without a reload, and a read that
 * failed is retried instead of leaving the rows on "Checking…". Only the
 * newest read counts: an older answer that lands late can't bring back a
 * sign-in that is gone.
 */
export const useGatewayStatus = (): Gateway => {
  const load = useAction(api.llmGateway.status);
  const [status, setStatus] = useState<GatewayStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const latest = useRef(0);
  const failing = useRef(false);
  /** Counts failed reads in a row: each re-arms a quick retry. */
  const [failures, setFailures] = useState(0);
  const read = useCallback(
    async (quiet: boolean) => {
      latest.current += 1;
      const call = latest.current;
      if (!quiet) {
        setLoading(true);
      }
      try {
        const next = await load({});
        if (call === latest.current) {
          failing.current = false;
          setFailures(0);
          setStatus(next);
        }
        return next;
      } catch (error) {
        // One toast per run of failures; the retry keeps trying quietly.
        if (call === latest.current && !(quiet && failing.current)) {
          toast.error(errorMessage(error, "Couldn't read the sign-in status."));
        }
        if (call === latest.current) {
          failing.current = true;
          setFailures((count) => count + 1);
        }
        return null;
      } finally {
        if (call === latest.current) {
          setLoading(false);
        }
      }
    },
    [load]
  );
  const refresh = useCallback(() => read(false), [read]);
  useEffect(() => {
    read(false).catch(() => undefined);
  }, [read]);
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === "visible") {
        read(true).catch(() => undefined);
      }
    };
    const timer = window.setInterval(again, STATUS_EVERY_MS);
    const soon =
      failures > 0 ? window.setTimeout(again, STATUS_RETRY_MS) : undefined;
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(soon);
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("focus", again);
    };
  }, [failures, read]);
  return { status, loading, refresh };
};

export const StatusBadge = ({
  provider,
}: {
  provider: GatewayProvider | undefined;
}) => {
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

/** Polls a pending sign-in (or install) until it is done or failed. */
export const useLoginPoll = (
  login: LoginView | null,
  setLogin: (view: LoginView | null) => void,
  handlers: {
    onDone: (view: LoginView) => void;
    onError: (message: string | undefined) => void;
  },
  /** The provider signing in: its agents are checked again once done. */
  provider?: ProviderId
) => {
  const poll = useAction(api.llmGateway.loginStatus);
  const loginId = login?.status === "pending" ? login.loginId : undefined;
  // The latest handlers, without restarting the timer when they change.
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    if (!loginId) {
      return;
    }
    const timer = setInterval(() => {
      poll(provider ? { loginId, provider } : { loginId })
        .then((view) => {
          if (view.status === "pending") {
            setLogin(view);
            return;
          }
          setLogin(null);
          if (view.status === "done") {
            latest.current.onDone(view);
          } else {
            latest.current.onError(view.message);
          }
        })
        .catch((error: unknown) => {
          setLogin(null);
          latest.current.onError(errorMessage(error, "Sign-in failed."));
        });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [loginId, poll, provider, setLogin]);
};

/**
 * One AI account's sign-in with pi-ai's OAuth (Claude, ChatGPT, Copilot):
 * opens the provider's page in the browser and polls until it's done. The
 * same sign-in serves agents and Handoff.
 */
export const useAccountSignIn = (
  provider: ProviderId,
  onChanged: () => void
) => {
  const startLogin = useAction(api.llmGateway.login);
  const [login, setLogin] = useState<LoginView | null>(null);
  const [starting, setStarting] = useState(false);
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
    provider
  );
  const signIn = useCallback(async () => {
    setStarting(true);
    try {
      const view = await startLogin({ provider });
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
  }, [provider, onChanged, startLogin]);
  const cancel = useCallback(() => setLogin(null), []);
  return { cancel, login, signIn, starting };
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

/** A sign-in in progress: what to do in the browser, and Cancel. */
export const LoginPanel = ({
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

/** Sign out, behind a confirmation when it signs out more than this row. */
export const SignOutButton = ({
  disabled,
  label = "Sign out",
  onSignOut,
  title,
  warning,
}: {
  disabled: boolean;
  label?: string;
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
        {label}
      </Button>
    );
  }
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button disabled={disabled} size="sm" variant="secondary">
          {label}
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
