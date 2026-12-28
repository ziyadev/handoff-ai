import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { PlugSocketIcon, ReloadIcon } from "@hugeicons/core-free-icons";
import { Link, useParams } from "@tanstack/react-router";
import { cn } from "cn";
import { useMutation } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  GOOGLE_SIGN_IN_PLACE,
  HOST_SIGN_IN_COMMANDS,
  IS_DESKTOP,
} from "#/lib/desktop.ts";
import type { HarnessBlockCode } from "#/lib/harness-blocks.ts";
import {
  blockTitle,
  countdownLabel,
  useTickUntil,
} from "#/lib/harness-blocks.ts";
import { useSetupStatus } from "#/lib/setup.ts";
import { harnessName, threadErrorMessage } from "#/lib/threads.ts";
import { useCan } from "#/lib/workspace.ts";

/** A worker run stopped by the workspace's harness connection. */
export interface BlockedRun {
  code: HarnessBlockCode;
  /** The session's own sentence (what happened, what to do). */
  error: string;
  harnessId: string;
  /** `usage_limit`: when the plan's limit resets (ms), when known. */
  limitResetsAt?: number;
  sessionId: Id<"sessions">;
}

const NONE: readonly string[] = [];
const RETRY_FALLBACK = "Couldn't restart this run. Try again.";

const GOOGLE_HARNESSES = new Set(["antigravity", "gemini-cli"]);

/** Desktop: sign in once in a terminal; Handoff notices it by itself. */
const desktopSignInText = (
  harnessId: string,
  code: HarnessBlockCode
): string => {
  if (GOOGLE_HARNESSES.has(harnessId)) {
    return code === "needs_reconnect"
      ? "Google asked to sign in again. Reconnect Google here and the run continues. There's no code to paste in the chat."
      : `Install it and sign in with Google in ${GOOGLE_SIGN_IN_PLACE}, then continue here.`;
  }
  const command = HOST_SIGN_IN_COMMANDS[harnessId];
  return command
    ? `Sign in once in a terminal on this computer with \`${command}\`, then continue here.`
    : "Sign in to Claude Code, Codex or GitHub Copilot in a terminal on this computer, then continue here.";
};

/** The line under the title: what happened and who can fix it. */
const bodyText = (input: {
  /** A run could start now. */
  canContinue: boolean;
  canManage: boolean;
  code: HarnessBlockCode;
  harnessId: string;
  resetsAt: number | undefined;
  waiting: boolean;
}): string => {
  const { canContinue, canManage, code, resetsAt, waiting } = input;
  if (code === "usage_limit") {
    if (resetsAt === undefined) {
      return "Try again later.";
    }
    return waiting
      ? "The run can continue once the limit resets."
      : "The limit has reset. Continue to pick the run up where it stopped.";
  }
  if (canContinue) {
    return "An AI agent is connected now. Continue to start this run.";
  }
  if (IS_DESKTOP) {
    return desktopSignInText(input.harnessId, code);
  }
  const verb = code === "needs_reconnect" ? "Reconnect" : "Connect";
  return canManage
    ? `${verb} it once and every agent in this workspace can use it.`
    : `Ask an admin to ${verb.toLowerCase()} it, then continue here.`;
};

/** Whether Continue can work: something is connected that may take the run. */
const couldRunNow = (run: BlockedRun, connected: readonly string[]): boolean =>
  run.code === "usage_limit" ||
  connected.includes(run.harnessId) ||
  // A run that never started moves to another connected agent.
  (run.code === "needs_connection" && connected.length > 0);

const connectVerb = (code: HarnessBlockCode): string => {
  if (IS_DESKTOP && code !== "needs_reconnect") {
    return "Set up";
  }
  return code === "needs_reconnect" ? "Reconnect" : "Connect";
};

/** What the Connect button names: Google's one sign-in, or the harness. */
const connectLabel = (run: BlockedRun): string => {
  const what =
    run.code === "needs_reconnect" && GOOGLE_HARNESSES.has(run.harnessId)
      ? "Google"
      : harnessName(run.harnessId);
  return `${connectVerb(run.code)} ${what}`;
};

/**
 * Opens the agent's connect steps. With `continues`, the run goes along: it
 * continues once the agent is connected (use-continue-run.ts).
 */
const ConnectButton = ({
  continues,
  run,
}: {
  continues: boolean;
  run: BlockedRun;
}) => {
  const { threadId } = useParams({ strict: false });
  return (
    <Button asChild size="sm">
      <Link
        search={{
          connect: true,
          harness: run.harnessId,
          ...(continues ? { run: run.sessionId, thread: threadId } : {}),
        }}
        to="/settings/connections"
      >
        <Icon icon={PlugSocketIcon} />
        {connectLabel(run)}
      </Link>
    </Button>
  );
};

/** The card's title: Google's one sign-in, or the harness's block. */
const cardTitle = (
  run: BlockedRun,
  now: number,
  resetsAt: number | undefined
): string =>
  run.code === "needs_reconnect" && GOOGLE_HARNESSES.has(run.harnessId)
    ? "Google sign-in needed"
    : blockTitle({
        code: run.code,
        harness: harnessName(run.harnessId),
        now,
        resetsAt,
      });

/**
 * Timeline card for a run its coding agent's connection stopped: not
 * connected, the login was rejected, or the plan's usage limit was hit. It
 * offers the one step that helps now: Connect until something is connected,
 * then Continue (`sessions.resume`). After a usage limit with a known reset
 * time, Continue unlocks when it passes (live countdown).
 */
export const HarnessBlockedCard = ({ run }: { run: BlockedRun }) => {
  const canManage = useCan("harness:manage");
  const canRetry = useCan("thread:handoff");
  const connected: readonly string[] =
    useSetupStatus()?.harness.connected ?? NONE;
  const resume = useMutation(api.sessions.resume);
  const [busy, setBusy] = useState(false);
  const resetsAt = run.code === "usage_limit" ? run.limitResetsAt : undefined;
  const now = useTickUntil(resetsAt);
  const waiting = resetsAt !== undefined && now < resetsAt;
  const limited = run.code === "usage_limit";
  const canContinue = couldRunNow(run, connected);

  const retry = useCallback(async () => {
    setBusy(true);
    try {
      await resume({ sessionId: run.sessionId });
    } catch (error) {
      toast.error(threadErrorMessage(error, RETRY_FALLBACK));
    } finally {
      setBusy(false);
    }
  }, [resume, run.sessionId]);

  const titleId = `harness-blocked-${run.sessionId}`;
  const title = cardTitle(run, now, resetsAt);
  const body = bodyText({
    canContinue,
    canManage,
    code: run.code,
    harnessId: run.harnessId,
    resetsAt,
    waiting,
  });
  // Desktop: anyone at this computer can sign in there.
  const showConnect = (canManage || IS_DESKTOP) && !canContinue;
  const showContinue = canRetry && canContinue;

  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        "rounded-xl border px-3.5 py-3",
        limited
          ? "border-[color-mix(in_srgb,var(--amber)_30%,transparent)] bg-[color-mix(in_srgb,var(--amber)_5%,transparent)]"
          : "border-brand-line bg-[color-mix(in_srgb,var(--brand)_3.5%,transparent)]"
      )}
    >
      <h3 className="text-base font-semibold" id={titleId}>
        {title}
      </h3>
      <p className="text-fg-2 mt-0.5 text-sm leading-[1.55]">{body}</p>
      {showConnect || showContinue ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {showContinue ? (
            <Button disabled={busy || waiting} onClick={retry} size="sm">
              {busy ? <Spinner /> : <Icon icon={ReloadIcon} />}
              Continue
            </Button>
          ) : null}
          {showConnect ? (
            <ConnectButton continues={canRetry} run={run} />
          ) : null}
          {waiting && showContinue ? (
            <span
              aria-live="off"
              className="text-fg-3 text-xs tabular-nums"
              title="Continue unlocks when the usage limit resets"
            >
              Ready in {countdownLabel(resetsAt - now)}
            </span>
          ) : null}
        </div>
      ) : null}
    </section>
  );
};
