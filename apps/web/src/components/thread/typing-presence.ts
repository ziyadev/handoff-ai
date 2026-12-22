import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useQuery } from "@tanstack/react-query";
import { useMutation } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { colorFor } from "#/lib/person-color.ts";
import type { HumanParticipant } from "#/lib/thread-types.ts";

// Typing presence (convex/threadPresence.ts): the composer reports keystrokes
// at most once per TYPING_REPORT_MS; others see who typed in the last
// TYPING_FRESH_MS, re-checked every second.

const TYPING_REPORT_MS = 2000;
const TYPING_FRESH_MS = 5000;
const TICK_MS = 1000;

/**
 * A throttled "I'm typing" reporter for the composer's keystrokes. `onSent`
 * resets the throttle: sending clears the typing state on the server, so the
 * first keystroke of the next draft reports at once (it may hold the turn the
 * sent message is about to start).
 */
export const useTypingReporter = (threadId: Id<"threads"> | undefined) => {
  const report = useMutation(api.threadPresence.typing);
  const lastSent = useRef(0);
  const onSent = useCallback(() => {
    lastSent.current = 0;
  }, []);
  const onTyping = useCallback(() => {
    const now = Date.now();
    if (!threadId || now - lastSent.current < TYPING_REPORT_MS) {
      return;
    }
    lastSent.current = now;
    report({ threadId }).catch(() => {
      // Presence is best-effort; the next keystroke tries again.
      lastSent.current = 0;
    });
  }, [report, threadId]);
  return { onSent, onTyping };
};

export interface Typer {
  lastTypedAt: number;
  person: HumanParticipant;
}

/** Other members typing in the thread now (never the viewer). */
export const useTypers = (threadId: Id<"threads"> | undefined): Typer[] => {
  const { data } = useQuery(
    convexQuery(api.threadPresence.typingIn, threadId ? { threadId } : "skip")
  );
  const [now, setNow] = useState(() => Date.now());
  const active = (data?.length ?? 0) > 0;
  useEffect(() => {
    if (!active) {
      return;
    }
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, [active]);
  return (data ?? [])
    .filter((row) => now - row.lastTypedAt < TYPING_FRESH_MS)
    .map((row) => ({
      lastTypedAt: row.lastTypedAt,
      person: {
        kind: "human",
        id: `user:${row.userId}`,
        name: row.name,
        handle: row.name,
        image: row.image,
        color: colorFor(row.userId),
      },
    }));
};
