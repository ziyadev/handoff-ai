import { cn } from "cn";
import type { ReactNode } from "react";
import type { PresenceState } from "#/components/thread/use-presence-transition.ts";

/** Exit fade + collapse; matches `duration-180` below. */
export const ROW_EXIT_MS = 180;

/**
 * Fades and grows a row in on mount, and fades and collapses it while
 * exiting, so rows coming and going never snap the layout. Reduced motion
 * shortens the transition globally (styles.css).
 */
export const PresenceRow = ({
  children,
  state,
}: {
  children: ReactNode;
  state: PresenceState;
}) => (
  <div
    className={cn(
      "ease-out-quint grid transition-[grid-template-rows,opacity] duration-180 starting:grid-rows-[0fr] starting:opacity-0",
      state === "exiting"
        ? "grid-rows-[0fr] opacity-0"
        : "grid-rows-[1fr] opacity-100"
    )}
    inert={state === "exiting"}
  >
    <div className="min-h-0 min-w-0 overflow-hidden">{children}</div>
  </div>
);
