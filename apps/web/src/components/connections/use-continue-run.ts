import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { useCallback, useRef } from "react";
import { toast } from "sonner";
import { threadErrorMessage } from "#/lib/threads.ts";
import { useCan } from "#/lib/workspace.ts";

/** The stopped run someone came from (`?run=<session>&thread=<key>`). */
export interface StoppedRun {
  sessionId: string | undefined;
  thread: string | undefined;
}

const CONTINUE_FALLBACK = "Couldn't continue the run. Try again.";

/**
 * For someone who opened the connect steps from a stopped run: once the agent
 * is connected, continues that run and goes back to its thread. Undefined
 * without such a run, or when this person may not restart it.
 */
export const useContinueRun = ({
  sessionId,
  thread,
}: StoppedRun): (() => void) | undefined => {
  const canRestart = useCan("thread:handoff");
  const resume = useMutation(api.sessions.resume);
  const navigate = useNavigate();
  const started = useRef<string>(undefined);
  const run = useCallback(async () => {
    if (!sessionId || started.current === sessionId) {
      return;
    }
    started.current = sessionId;
    try {
      await resume({ sessionId: sessionId as Id<"sessions"> });
      toast.success("Connected. The run continues.");
    } catch (error) {
      // The thread's card still offers Continue.
      toast.error(threadErrorMessage(error, CONTINUE_FALLBACK));
    }
    if (thread) {
      await navigate({
        params: { threadId: thread },
        to: "/threads/$threadId",
      });
    }
  }, [navigate, resume, sessionId, thread]);
  const onConnected = useCallback(() => {
    run().catch(() => undefined);
  }, [run]);
  return sessionId && canRestart ? onConnected : undefined;
};
