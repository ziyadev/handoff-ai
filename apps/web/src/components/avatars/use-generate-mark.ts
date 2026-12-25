import { api } from "@handoff/backend/convex/_generated/api";
import type { StoredMarkSpec } from "@handoff/backend/convex/marks/stored";
import { useAction } from "convex/react";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { messageOf } from "#/lib/team.ts";

/**
 * The server answers within 75s (the composer steps in for a slow model);
 * past this the connection is gone, so the spinner stops.
 */
const DRAW_TIMEOUT_MS = 100_000;
const TOO_SLOW = "Drawing took too long. Try again, or pick one below.";

/** Rejects with TOO_SLOW after `ms`; `clear` cancels it. */
const giveUpAfter = (ms: number) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(TOO_SLOW)), ms);
  });
  return { expired, clear: () => clearTimeout(timer) };
};

export interface GeneratedMark {
  from: "composer" | "model";
  /** Counts tries, so each result starts its preview over. */
  key: number;
  spec: StoredMarkSpec;
}

/**
 * Draws marks for an agent, one at a time. Each try is told about the earlier
 * ones so it looks different. A cancelled try is ignored when it arrives.
 */
export const useGenerateMark = ({
  description,
  name,
}: {
  description: string;
  name: string;
}) => {
  const draw = useAction(api.agentMarks.generate);
  const [result, setResult] = useState<GeneratedMark | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const tries = useRef(0);
  const seen = useRef<StoredMarkSpec[]>([]);
  const request = useRef(0);

  const generate = useCallback(async () => {
    request.current += 1;
    const ours = request.current;
    const variant = tries.current;
    tries.current += 1;
    setIsDrawing(true);
    const limit = giveUpAfter(DRAW_TIMEOUT_MS);
    try {
      const drawn = await Promise.race([
        draw({ name, description, variant, avoid: seen.current }),
        limit.expired,
      ]);
      seen.current = [...seen.current, drawn.spec];
      if (request.current === ours) {
        setResult({ from: drawn.from, key: ours, spec: drawn.spec });
      }
    } catch (error) {
      if (request.current === ours) {
        const isTooSlow = error instanceof Error && error.message === TOO_SLOW;
        toast.error(
          isTooSlow
            ? TOO_SLOW
            : messageOf(error, "Couldn't draw a mark. Try again.")
        );
      }
    } finally {
      limit.clear();
      if (request.current === ours) {
        setIsDrawing(false);
      }
    }
  }, [description, draw, name]);

  const discard = useCallback(() => {
    request.current += 1;
    setIsDrawing(false);
    setResult(null);
  }, []);

  return { discard, generate, isDrawing, result };
};
