import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { PlayIcon, PlugSocketIcon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { harnessName, threadErrorMessage } from "#/lib/threads.ts";
import { useCan } from "#/lib/workspace.ts";

/** A worker run that couldn't start for want of a harness connection. */
export interface BlockedRun {
  /** The session's own sentence: who has no connection, and what to do. */
  error: string;
  harnessId: string;
  sessionId: Id<"sessions">;
}

const CLAUDE_CODE_NAME = "Claude Code";
const RUN_FALLBACK = "Couldn't start this run on your connection.";

/**
 * Timeline card for a `needs_connection` session (docs/plans/team-launch.md
 * 1.4): Connect Claude (Settings > Harnesses), or Run on my connection, which
 * restarts the run on the viewer's own connection.
 */
export const ConnectionNeededCard = ({ run }: { run: BlockedRun }) => {
  const canDrive = useCan("thread:handoff");
  const restart = useMutation(api.sessions.runOnMyConnection);
  const [busy, setBusy] = useState(false);
  const harness = harnessName(run.harnessId);
  const connectLabel = `Connect ${harness === CLAUDE_CODE_NAME ? "Claude" : harness}`;
  const runOnMine = useCallback(async () => {
    setBusy(true);
    try {
      await restart({ sessionId: run.sessionId });
    } catch (error) {
      toast.error(threadErrorMessage(error, RUN_FALLBACK));
    } finally {
      setBusy(false);
    }
  }, [restart, run.sessionId]);
  const titleId = `connection-needed-${run.sessionId}`;
  return (
    <section
      aria-labelledby={titleId}
      className="border-brand-line rounded-xl border bg-[color-mix(in_srgb,var(--brand)_3.5%,transparent)] px-3.5 py-3"
    >
      <p className="text-fg-3 text-2xs mb-1 font-semibold tracking-[0.06em] uppercase">
        Waiting for a connection
      </p>
      <h3 className="text-base font-semibold" id={titleId}>
        {harness} isn't connected for this run
      </h3>
      <p className="text-fg-2 mt-0.5 text-sm leading-[1.55]">{run.error}</p>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <Button asChild size="sm">
          <Link to="/harnesses">
            <Icon icon={PlugSocketIcon} />
            {connectLabel}
          </Link>
        </Button>
        {canDrive ? (
          <Button
            disabled={busy}
            onClick={runOnMine}
            size="sm"
            variant="secondary"
          >
            <Icon icon={PlayIcon} />
            Run on my connection
          </Button>
        ) : null}
      </div>
    </section>
  );
};
