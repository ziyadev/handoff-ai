import { cn } from "cn";
import type { MarkState } from "#/components/avatars/agent-mark.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import type { AgentParticipant, LiveState } from "#/lib/thread-types.ts";

/** Matches the 24px avatar it stands in for, so nothing moves. */
const SLOT_SIZE = 24;

/** Live labels for steps that look something up (orchestratorLive.ts). */
const SEARCH_LABEL =
  /^(?:Reading the thread|Checking the thread|Looking up|Using )/u;
/** The step label once the model has been quiet a while. */
const IDLE_LABEL = /^Waiting on the model/u;

export type AgentOrbMode = "composing" | "paused" | "searching" | "working";

/** What the mark shows for an orchestrator's live step. */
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

/** One steady word for each mode, read next to the mark and by screen readers. */
export const ORB_MODE_LABELS: Record<AgentOrbMode, string> = {
  composing: "Writing",
  paused: "Waiting on the model",
  searching: "Looking things up",
  working: "Thinking",
};

const markState: Record<AgentOrbMode, MarkState> = {
  composing: "working",
  paused: "waiting",
  searching: "working",
  working: "thinking",
};

/**
 * An orchestrator mid-turn: its own mark, alive, in the avatar's place. The
 * orange part does the job while the agent does.
 */
export const AgentOrb = ({
  agent,
  className,
  mode,
}: {
  agent: Pick<AgentParticipant, "icon" | "isLead" | "name" | "slug">;
  className?: string;
  mode: AgentOrbMode;
}) => (
  <span
    aria-label={`${agent.name}: ${ORB_MODE_LABELS[mode].toLowerCase()}`}
    className={cn("inline-grid shrink-0", className)}
    role="img"
  >
    <OrchestratorAvatar
      icon={agent.icon}
      isLead={agent.isLead}
      name={agent.name}
      size={SLOT_SIZE}
      slug={agent.slug ?? agent.name}
      state={markState[mode]}
    />
  </span>
);
