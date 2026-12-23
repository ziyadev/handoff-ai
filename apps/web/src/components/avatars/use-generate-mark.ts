import { api } from "@handoff/backend/convex/_generated/api";
import type { StoredMarkSpec } from "@handoff/backend/convex/marks/stored";
import { useAction } from "convex/react";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { messageOf } from "#/lib/team.ts";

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
    try {
      const drawn = await draw({
        name,
        description,
        variant,
        avoid: seen.current,
      });
      seen.current = [...seen.current, drawn.spec];
      if (request.current === ours) {
        setResult({ from: drawn.from, key: ours, spec: drawn.spec });
      }
    } catch (error) {
      if (request.current === ours) {
        toast.error(messageOf(error, "Couldn't draw a mark. Try again."));
      }
    } finally {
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
