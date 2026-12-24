import type { MarkId } from "@handoff/backend/convex/marks/stored";
import { libraryMark } from "@handoff/backend/convex/marks/stored";
import { cn } from "cn";
import type { MarkState } from "#/components/avatars/agent-mark.tsx";
import { AgentMark } from "#/components/avatars/agent-mark.tsx";

/** Drawn as a large mark whatever its box is, so the brush keeps its slits. */
const DRAWN_PX = 200;

interface CharacterProps {
  className?: string;
  id: MarkId;
  label?: string;
  state?: MarkState;
}

/** A painted character that fills the width of its box. */
export const Character = ({
  className,
  id,
  label,
  state = "idle",
}: CharacterProps) => (
  <AgentMark
    className={cn("aspect-square h-auto w-full", className)}
    label={label}
    size={DRAWN_PX}
    spec={libraryMark(id)}
    state={state}
  />
);
