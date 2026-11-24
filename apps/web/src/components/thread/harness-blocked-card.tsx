import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { PlugSocketIcon, ReloadIcon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useMutation } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { HarnessBlockCode } from "#/lib/harness-blocks.ts";
import {
  blockTitle,
  countdownLabel,
  useTickUntil,
} from "#/lib/harness-blocks.ts";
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

const RETRY_FALLBACK = "Couldn't restart this run. Try again.";

const eyebrow: Record<HarnessBlockCode, string> = {
  needs_connection: "Waiting for a connection",
  needs_reconnect: "Waiting for a reconnect",
  usage_limit: "Waiting for the usage limit",
};

/** The line under the title: what happened and who can fix it. */
const bodyText = (input: {
  canManage: boolean;
  code: HarnessBlockCode;
  error: string;
  harness: string;
  resetsAt: number | undefined;
  waiting: boolean;
}): string => {
  const { canManage, code, error, harness, resetsAt, waiting } = input;
  if (code === "usage_limit") {
    if (resetsAt === undefined) {
      return "Try again later.";
    }
    return waiting
      ? "The run can continue once the limit resets."
      : "The limit has reset. Retry to pick the run up where it stopped.";
  }
  if (!canManage) {
    const verb = code === "needs_reconnect" ? "reconnect" : "connect";
    return `Ask an admin to ${verb} ${harness} in Settings > Harnesses, then retry.`;
  }
  if (code === "needs_connection") {
    return `Connect ${harness} so this run can start. Every run in this workspace uses that one connection.`;
  }
  return error || `Reconnect ${harness}, then retry.`;
};

/**
 * Timeline card for a run blocked by its harness connection: not connected,
 * the login was rejected, or the usage limit was hit. Admins get a link to
 * the harness's settings sheet; anyone who can hand off work can Retry
 * (`sessions.resume`). After a usage limit with a known reset time, Retry
 * unlocks when it passes (live countdown).
 */
export const HarnessBlockedCard = ({ run }: { run: BlockedRun }) => {
  const canManage = useCan("harness:manage");
  const canRetry = useCan("thread:handoff");
  const resume = useMutation(api.sessions.resume);
  const [busy, setBusy] = useState(false);
  const harness = harnessName(run.harnessId);
  const resetsAt = run.code === "usage_limit" ? run.limitResetsAt : undefined;
  const now = useTickUntil(resetsAt);
  const waiting = resetsAt !== undefined && now < resetsAt;
  const limited = run.code === "usage_limit";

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
  const title = blockTitle({ code: run.code, harness, now, resetsAt });
  const body = bodyText({
    canManage,
    code: run.code,
    error: run.error,
    harness,
    resetsAt,
    waiting,
  });
  // Connection problems lead with the settings link; a limit leads with Retry.
  const settingsVariant = limited ? "ghost" : "default";
  const retryVariant = limited ? "default" : "secondary";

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
      <p className="text-fg-3 text-2xs mb-1 font-semibold tracking-[0.06em] uppercase">
        {eyebrow[run.code]}
      </p>
      <h3 className="text-base font-semibold" id={titleId}>
        {title}
      </h3>
      <p className="text-fg-2 mt-0.5 text-sm leading-[1.55]">{body}</p>
      {canManage || canRetry ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {canManage ? (
            <Button asChild size="sm" variant={settingsVariant}>
              <Link
                search={{ harness: run.harnessId }}
                to="/settings/harnesses"
              >
                <Icon icon={PlugSocketIcon} />
                Open harness settings
              </Link>
            </Button>
          ) : null}
          {canRetry ? (
            <Button
              disabled={busy || waiting}
              onClick={retry}
              size="sm"
              variant={retryVariant}
            >
              {busy ? <Spinner /> : <Icon icon={ReloadIcon} />}
              Retry
            </Button>
          ) : null}
          {waiting && canRetry ? (
            <span
              aria-live="off"
              className="text-fg-3 text-xs tabular-nums"
              title="Retry unlocks when the usage limit resets"
            >
              Retry in {countdownLabel(resetsAt - now)}
            </span>
          ) : null}
        </div>
      ) : null}
    </section>
  );
};
