import { cn } from "cn";
import { lazy, Suspense, useSyncExternalStore } from "react";
import type { OrbState } from "thinking-orbs";
import { useTheme } from "#/lib/theme.ts";
import type { LiveState } from "#/lib/thread-types.ts";

// Only drawn while an agent works; the slot below holds its place meanwhile.
const ThinkingOrb = lazy(() =>
  import("thinking-orbs").then((module) => ({ default: module.ThinkingOrb }))
);

/** The orb's hand-tuned inline size (CSS px). */
const ORB_SIZE = 20;
/** Its unstyled slot matches the 24px avatar it stands in for. */
const SLOT_SIZE = 24;
/** The canvas draws on a cleared (transparent) surface; keep it that way. */
const ORB_STYLE = { background: "transparent" } as const;

/** Live labels for steps that look something up (orchestratorLive.ts). */
const SEARCH_LABEL =
  /^(?:Reading the thread|Checking the thread|Looking up|Using )/u;
/** The step label once the model has been quiet a while. */
const IDLE_LABEL = /^Waiting on the model/u;

export type AgentOrbMode = OrbState | "paused";

/** What the orb shows for an orchestrator's live step. */
export const orbModeFor = (live: LiveState): AgentOrbMode => {
  if (live.draft || live.phase === "writing") {
    return "composing";
  }
  if (IDLE_LABEL.test(live.label)) {
    return "paused";
  }
  if (SEARCH_LABEL.test(live.label)) {
    return "searching";
  }
  return "working";
};

/** One steady word for each mode, read next to the orb and by screen readers. */
export const ORB_MODE_LABELS: Record<AgentOrbMode, string> = {
  composing: "Writing",
  paused: "Waiting on the model",
  searching: "Looking things up",
  working: "Thinking",
  solving: "Thinking",
  listening: "Thinking",
  connecting: "Thinking",
  weaving: "Thinking",
  breathing: "Thinking",
  shaping: "Thinking",
};

// The app's own "Reduce motion" setting (data-motion on <html>); the orb
// already follows the OS setting itself.
const subscribeToMotion = (onChange: () => void) => {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributeFilter: ["data-motion"],
    attributes: true,
  });
  return () => observer.disconnect();
};
const appReducesMotion = () =>
  document.documentElement.dataset.motion === "reduce";
const serverReducesMotion = () => false;

/**
 * An orchestrator's thinking orb, floating on its own (no tile, border or
 * background) in an unstyled avatar-sized slot, so it takes the avatar's
 * place without moving anything. Theme comes from
 * the app's light/dark mode; it holds still when idle or when the app asks
 * for reduced motion.
 */
export const AgentOrb = ({
  className,
  mode,
  name,
}: {
  className?: string;
  mode: AgentOrbMode;
  /** The agent's name, for the orb's label. */
  name: string;
}) => {
  const { theme } = useTheme();
  const reduce = useSyncExternalStore(
    subscribeToMotion,
    appReducesMotion,
    serverReducesMotion
  );
  const paused = mode === "paused";
  return (
    <span
      className={cn("inline-grid shrink-0 place-items-center", className)}
      style={{ height: SLOT_SIZE, width: SLOT_SIZE }}
    >
      <Suspense>
        <ThinkingOrb
          aria-label={`${name}: ${ORB_MODE_LABELS[mode].toLowerCase()}`}
          paused={paused || reduce}
          size={ORB_SIZE}
          state={paused ? "working" : mode}
          style={ORB_STYLE}
          theme={theme}
        />
      </Suspense>
    </span>
  );
};
