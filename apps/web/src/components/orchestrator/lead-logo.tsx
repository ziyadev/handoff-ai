import { cn } from "cn";
import type { Transition } from "motion/react";
import { motion } from "motion/react";
import { useCallback, useState } from "react";
import type { MarkState } from "#/components/avatars/agent-mark.tsx";
import { LeadAvatar } from "#/components/orchestrator/lead-mark.tsx";
import { prefersReducedMotion } from "#/lib/reduced-motion.ts";

// Handoff's logo where it is the one element on screen: the Home hero and
// the first reply's thinking row. Both carry one layoutId, so on the first
// message the hero's logo flies down and lands as the reply's avatar (a
// shared-element transition, motion's layoutId).

/** The one logo that flies from the Home hero into the first reply. */
export const LEAD_LOGO_LAYOUT_ID = "handoff-lead-logo";
/** Marks the logo, so the send transition fades in everything but it. */
export const LEAD_LOGO_ATTRIBUTE = "data-lead-logo";

/** About 450ms, settling with a soft spring (no visible overshoot). */
const FLIGHT: Transition = {
  layout: { type: "spring", duration: 0.45, bounce: 0.12 },
};
/** Above the composer, which glides down beside it (chat-flight.ts). */
const FLYING_Z = 62;

/**
 * Reduced motion (system or app setting) keeps the logo where it lands. Read
 * as it renders: a layoutId has no markup, so the server's answer can differ.
 */
const canFly = (): boolean =>
  typeof window !== "undefined" && !prefersReducedMotion();

interface LeadLogoProps {
  className?: string;
  /**
   * Takes part in the flight from the Home hero to the first reply. Read
   * once: a logo that lands keeps its part until it leaves.
   */
  flies?: boolean;
  /** Edge in px. */
  size: number;
  /** What the logo shows at rest; hovering it plays "working". */
  state?: MarkState;
}

/** Handoff's logo, alive: it works while hovered, and flies between slots. */
export const LeadLogo = ({
  className,
  flies = false,
  size,
  state = "idle",
}: LeadLogoProps) => {
  const [isHovered, setIsHovered] = useState(false);
  const [isFlying, setIsFlying] = useState(false);
  const [takesPart] = useState(flies);
  const layoutId = takesPart && canFly() ? LEAD_LOGO_LAYOUT_ID : undefined;
  const enter = useCallback(() => setIsHovered(true), []);
  const leave = useCallback(() => setIsHovered(false), []);
  const takeOff = useCallback(() => setIsFlying(true), []);
  const land = useCallback(() => setIsFlying(false), []);
  return (
    <motion.span
      {...{ [LEAD_LOGO_ATTRIBUTE]: "" }}
      className={cn("relative inline-grid shrink-0", className)}
      layoutId={layoutId}
      onLayoutAnimationComplete={land}
      onLayoutAnimationStart={takeOff}
      onPointerEnter={enter}
      onPointerLeave={leave}
      style={{ zIndex: isFlying ? FLYING_Z : undefined }}
      transition={FLIGHT}
    >
      <LeadAvatar size={size} state={isHovered ? "working" : state} />
    </motion.span>
  );
};
