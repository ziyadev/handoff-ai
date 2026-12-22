import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import {
  AlertCircleIcon,
  ComputerPhoneSyncIcon,
  Copy01Icon,
  LinkSquare02Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { useMutation } from "convex/react";
import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { StepFailure } from "#/components/harnesses/connect-steps.tsx";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { ClaudePasteStep } from "#/components/harnesses/live-login-steps.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import { getHarnessDefinitionFromCatalog } from "#/lib/harness-catalog.ts";
import { harnessConnectionsQuery } from "#/lib/harnesses.ts";
import type {
  RemoteControlTarget,
  RemoteControlView,
} from "#/lib/remote-control.ts";
import {
  BUSY_REASON,
  CLAUDE_CODE_HARNESS_ID,
  canOfferRemoteControl,
  convexErrorCode,
  endReasonLabel,
  isRemoteLive,
} from "#/lib/remote-control.ts";
import { asSessionId } from "#/lib/sessions.ts";
import { threadErrorMessage } from "#/lib/threads.ts";
import { useCan } from "#/lib/workspace.ts";

// "Continue in Claude": open a worker's Claude Code conversation in Claude
// (Remote Control) under the workspace's claude.ai login, which only the
// member who connected it can use (it opens in their account). This file holds
// the start flow (with the sign-in dialog), the header/row button and the
// session sheet's panel.

const LOGIN_REQUIRED = "REMOTE_CONTROL_LOGIN_REQUIRED";
const QR_SIZE = 128;
const COPIED_MS = 1800;

export const claudeConnectionQuery = convexQuery(
  api.harnesses.claudeConnection,
  {}
);

/** Why the sign-in dialog opened, in one line. */
const signInReason = (
  connection: { needsReconnect: boolean; needsUpgrade: boolean } | undefined
): string => {
  if (connection?.needsReconnect) {
    return "The workspace's Claude sign-in expired. Sign in again to continue in Claude; every run in this workspace uses this account.";
  }
  if (connection?.needsUpgrade) {
    return "Reconnect once with a claude.ai account to enable Continue in Claude; every run in this workspace uses this account.";
  }
  return "Continue in Claude needs a claude.ai account (Pro, Max, Team or Enterprise). It becomes the account every run in this workspace uses.";
};

const FORBIDDEN = "forbidden";

interface ClaudeLogin {
  connected: boolean;
  connectedByViewer: boolean;
}

/**
 * Why the viewer can't continue in Claude, known up front: the session
 * opens in the claude.ai account of whoever connected Claude, so only they
 * can; with nothing connected only an admin can sign in. Null: go ahead
 * (the backend still has the last word).
 */
const blockedReasonOf = (input: {
  canManage: boolean;
  connectorName: string | undefined;
  login: ClaudeLogin | undefined;
}): string | null => {
  const { canManage, connectorName, login } = input;
  if (!login) {
    return null;
  }
  if (login.connected && !login.connectedByViewer) {
    return connectorName
      ? `Only ${connectorName}, who connected Claude, can continue this in Claude.`
      : "Only the person who connected Claude can continue this in Claude.";
  }
  if (!(login.connected || canManage)) {
    return "Claude Agent isn't connected for this workspace. Ask an admin to connect it in Settings > Connections.";
  }
  return null;
};

/** The name of whoever connected the workspace's Claude, when known. */
const useClaudeConnectorName = (): string | undefined => {
  const { data: rows } = useQuery(harnessConnectionsQuery);
  return rows?.find(
    (row) =>
      row.harnessId === CLAUDE_CODE_HARNESS_ID && row.status !== "disconnected"
  )?.connectedBy?.name;
};

// ---- Sign-in dialog ----------------------------------------------------------

const LoginFailure = ({
  failure,
  onRetry,
}: {
  failure: StepFailure;
  onRetry: () => void;
}) => (
  <div className="flex flex-col items-start gap-3">
    <p className="text-red flex items-start gap-1.5 text-sm" role="alert">
      <Icon
        aria-hidden="true"
        className="mt-0.5 size-3.5 shrink-0"
        icon={AlertCircleIcon}
      />
      {failure.message}
    </p>
    <Button onClick={onRetry} size="sm" variant="secondary">
      Try again
    </Button>
  </div>
);

interface LoginDialogProps {
  onConnected: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /** One line on why the sign-in is needed. */
  reason: string;
}

/** The normal Claude sign-in, opened with a line on why it is needed. */
export const RemoteControlLoginDialog = ({
  onConnected,
  onOpenChange,
  reason,
  open,
}: LoginDialogProps) => {
  const harness = getHarnessDefinitionFromCatalog(CLAUDE_CODE_HARNESS_ID);
  const [failure, setFailure] = useState<StepFailure | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setFailure(null);
    setAttempt((value) => value + 1);
  }, []);
  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (!next) {
        setFailure(null);
      }
      onOpenChange(next);
    },
    [onOpenChange]
  );
  if (!harness) {
    return null;
  }
  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Sign in with Claude</DialogTitle>
          <DialogDescription>{reason}</DialogDescription>
        </DialogHeader>
        <div className="overflow-y-auto">
          {failure ? (
            <LoginFailure failure={failure} onRetry={retry} />
          ) : (
            <ClaudePasteStep
              harness={harness}
              key={attempt}
              onConnected={onConnected}
              onFailed={setFailure}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

// ---- Start flow --------------------------------------------------------------

/**
 * Starts Remote Control for a session. Without a Remote Control login (known
 * up front, or reported by the backend) it opens the sign-in dialog and
 * starts once that succeeds. Render `dialog` somewhere outside any menu.
 */
export const useContinueInClaude = (sessionId: string | undefined) => {
  const { data: login } = useQuery(claudeConnectionQuery);
  const canManage = useCan("harness:manage");
  const connectorName = useClaudeConnectorName();
  const blockedReason = blockedReasonOf({ canManage, connectorName, login });
  const startMutation = useMutation(api.sessions.startRemoteControl);
  const [pending, setPending] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const run = useCallback(async () => {
    if (!sessionId) {
      return;
    }
    setPending(true);
    try {
      await startMutation({ sessionId: asSessionId(sessionId) });
    } catch (error) {
      const code = convexErrorCode(error);
      if (code === LOGIN_REQUIRED && canManage) {
        setSigningIn(true);
      } else if (code === LOGIN_REQUIRED) {
        toast.error(
          "Claude needs to be signed in again. Ask an admin to reconnect it in Settings > Connections."
        );
      } else if (code === FORBIDDEN) {
        // "Only <Name>, who connected Claude, can continue this in Claude."
        toast.error(
          threadErrorMessage(
            error,
            "Only the person who connected Claude can continue this in Claude."
          )
        );
      } else {
        toast.error(
          threadErrorMessage(error, "Couldn't continue in Claude. Try again.")
        );
      }
    } finally {
      setPending(false);
    }
  }, [canManage, sessionId, startMutation]);

  const start = useCallback(async () => {
    if (blockedReason) {
      toast(blockedReason);
      return;
    }
    if (login && !login.remoteControlReady) {
      setSigningIn(true);
      return;
    }
    await run();
  }, [blockedReason, login, run]);

  const onConnected = useCallback(() => {
    setSigningIn(false);
    toast("Signed in. Opening the session in Claude…");
    run();
  }, [run]);

  const dialog = (
    <RemoteControlLoginDialog
      onConnected={onConnected}
      onOpenChange={setSigningIn}
      open={signingIn}
      reason={signInReason(login)}
    />
  );
  return { blockedReason, dialog, pending, start };
};

// ---- Button ------------------------------------------------------------------

interface ContinueButtonProps {
  /** Name for the accessible label ("Fixer"). */
  name: string;
  sessionId: string | undefined;
  target: RemoteControlTarget;
}

/** Icon button: open this worker's session in Claude. Hidden when not offered. */
export const ContinueInClaudeButton = ({
  name,
  sessionId,
  target,
}: ContinueButtonProps) => {
  const { blockedReason, dialog, pending, start } =
    useContinueInClaude(sessionId);
  if (
    !(sessionId && canOfferRemoteControl(target)) ||
    isRemoteLive(target.remoteControl)
  ) {
    return null;
  }
  const busy = target.running;
  let tip = "Continue in Claude (Remote Control)";
  if (blockedReason) {
    tip = blockedReason;
  } else if (busy) {
    tip = BUSY_REASON;
  }
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          {/* A disabled button swallows hover; the span keeps the tooltip. */}
          <span className="inline-flex">
            <Button
              aria-label={`Continue ${name} in Claude`}
              disabled={busy || pending || blockedReason !== null}
              onClick={start}
              size="icon-xs"
              variant="ghost"
            >
              {pending ? <Spinner /> : <Icon icon={ComputerPhoneSyncIcon} />}
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-[260px]">{tip}</TooltipContent>
      </Tooltip>
      {dialog}
    </>
  );
};

/** Small "Remote" badge for a worker row while Remote Control is active. */
export const RemoteBadge = ({
  remote,
}: {
  remote: RemoteControlView | undefined;
}) => {
  if (!isRemoteLive(remote)) {
    return null;
  }
  return (
    <Badge variant="violet">
      <Icon aria-hidden="true" icon={ComputerPhoneSyncIcon} />
      Remote
    </Badge>
  );
};

// ---- Panel -------------------------------------------------------------------

const useCopied = () => {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      toast.error("Couldn't copy the link.");
      return;
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  }, []);
  return { copied, copy };
};

/** Only the connected user can end the remote session; others see why not. */
const EndButton = ({
  ending,
  mine,
  onEnd,
  owner,
}: {
  ending: boolean;
  mine: boolean;
  onEnd: () => void;
  owner: string;
}) => {
  const button = (
    <Button
      disabled={ending || !mine}
      onClick={onEnd}
      size="sm"
      variant="ghost"
    >
      {ending ? <Spinner /> : null}
      End remote session
    </Button>
  );
  if (mine) {
    return button;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">{button}</span>
      </TooltipTrigger>
      <TooltipContent>{owner} is connected from Claude</TooltipContent>
    </Tooltip>
  );
};

const ActivePanel = ({
  agent,
  onEnd,
  ending,
  mine,
  owner,
  url,
}: {
  agent: string;
  ending: boolean;
  mine: boolean;
  onEnd: () => void;
  owner: string;
  url: string | undefined;
}) => {
  const { copied, copy } = useCopied();
  const copyLink = useCallback(() => {
    if (url) {
      copy(url);
    }
  }, [copy, url]);
  return (
    <div className="flex items-start gap-4 max-sm:flex-col">
      {url ? (
        <div className="shrink-0 rounded-lg border bg-white p-2">
          <QRCodeSVG
            aria-label={`QR code to open ${agent}'s session in Claude`}
            bgColor="#ffffff"
            fgColor="#000000"
            role="img"
            size={QR_SIZE}
            title="Scan to open in Claude"
            value={url}
          />
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <p className="text-fg-2 text-sm">
          {agent} is open in Claude. Scan the code with your phone, or open it
          here. On mobile this opens the Claude app.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {url ? (
            <Button asChild>
              <a href={url} rel="noopener noreferrer" target="_blank">
                Open in Claude
                <Icon icon={LinkSquare02Icon} />
              </a>
            </Button>
          ) : null}
          <Button onClick={copyLink} variant="secondary">
            {copied ? <Icon icon={Tick02Icon} /> : <Icon icon={Copy01Icon} />}
            {copied ? "Copied" : "Copy link"}
          </Button>
          <EndButton ending={ending} mine={mine} onEnd={onEnd} owner={owner} />
        </div>
      </div>
    </div>
  );
};

const PanelBody = ({
  agent,
  ending,
  mine,
  onEnd,
  owner,
  onRetry,
  remote,
  retrying,
}: {
  agent: string;
  ending: boolean;
  mine: boolean;
  onEnd: () => void;
  onRetry: () => void;
  owner: string;
  remote: RemoteControlView;
  retrying: boolean;
}) => {
  if (remote.status === "starting") {
    return (
      <p
        aria-live="polite"
        className="text-fg-2 flex items-center gap-2 text-sm"
        role="status"
      >
        <Spinner />
        Connecting to Claude…
      </p>
    );
  }
  if (remote.status === "ending") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p
          aria-live="polite"
          className="text-fg-2 flex min-w-0 flex-1 items-center gap-2 text-sm [overflow-wrap:anywhere]"
          role="status"
        >
          <Spinner />
          {remote.error ?? "Ending the remote session…"}
        </p>
        <EndButton ending={ending} mine={mine} onEnd={onEnd} owner={owner} />
      </div>
    );
  }
  if (remote.status === "active") {
    return (
      <ActivePanel
        agent={agent}
        ending={ending}
        mine={mine}
        onEnd={onEnd}
        owner={owner}
        url={remote.url}
      />
    );
  }
  if (remote.status === "error") {
    return (
      <div className="flex flex-wrap items-start gap-2">
        <p className="text-red flex min-w-0 flex-1 items-start gap-1.5 text-sm [overflow-wrap:anywhere]">
          <Icon
            aria-hidden="true"
            className="mt-0.5 size-3.5 shrink-0"
            icon={AlertCircleIcon}
          />
          {remote.error ?? "Couldn't connect to Claude."}
        </p>
        <Button
          disabled={retrying}
          onClick={onRetry}
          size="sm"
          variant="secondary"
        >
          {retrying ? <Spinner /> : null}
          Retry
        </Button>
      </div>
    );
  }
  return (
    <p className="text-fg-3 text-sm">
      {endReasonLabel(remote.endReason)}. Hand back when you're done so {agent}{" "}
      picks up from here.
    </p>
  );
};

interface PanelProps {
  agent: string;
  className?: string;
  /** The viewer is the connected user. */
  mine: boolean;
  /** First name of the connected user. */
  owner: string;
  remote: RemoteControlView;
  sessionId: string;
}

/** The session sheet's Remote Control state: connecting, link and QR, error, ended. */
export const RemoteControlPanel = ({
  agent,
  className,
  mine,
  owner,
  remote,
  sessionId,
}: PanelProps) => {
  const stopMutation = useMutation(api.sessions.stopRemoteControl);
  const { dialog, pending: retrying, start } = useContinueInClaude(sessionId);
  const [ending, setEnding] = useState(false);
  const end = useCallback(async () => {
    setEnding(true);
    try {
      await stopMutation({ sessionId: asSessionId(sessionId) });
    } catch (error) {
      toast.error(
        threadErrorMessage(error, "Couldn't end the remote session.")
      );
    } finally {
      setEnding(false);
    }
  }, [sessionId, stopMutation]);
  return (
    <section
      aria-label="Remote Control"
      className={cn(
        "bg-surface-2/50 shrink-0 border-b px-6 py-3 max-sm:px-4",
        className
      )}
    >
      <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold">
        <Icon
          aria-hidden="true"
          className="size-3.5"
          icon={ComputerPhoneSyncIcon}
        />
        Continue in Claude
      </h3>
      <PanelBody
        agent={agent}
        ending={ending}
        mine={mine}
        onEnd={end}
        onRetry={start}
        owner={owner}
        remote={remote}
        retrying={retrying}
      />
      {dialog}
    </section>
  );
};
