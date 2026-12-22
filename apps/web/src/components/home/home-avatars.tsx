import { cn } from "cn";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import {
  agentStateLabel,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import type { HomeHuman } from "#/lib/home-cards.ts";
import type { AgentParticipant, AgentState } from "#/lib/thread-types.ts";

const stateDot: Record<AgentState, string> = {
  working: "bg-st-progress animate-pulse",
  "needs-you": "bg-brand",
  done: "bg-green",
  error: "bg-red",
  paused: "bg-gray",
};

interface AgentFaceProps {
  agent: AgentParticipant;
  size?: number;
  withDot?: boolean;
}

/** An agent's face with an optional state dot at bottom-right. */
export const AgentFace = ({
  agent,
  size = 20,
  withDot = false,
}: AgentFaceProps) => (
  <span className="relative inline-flex shrink-0">
    <ParticipantAvatar
      className="[--face-ring:var(--card)]"
      participant={agent}
      showState
      size={size}
    />
    {withDot ? (
      <span
        aria-hidden="true"
        className={cn(
          "ring-card absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-2",
          stateDot[agent.status]
        )}
      />
    ) : null}
  </span>
);

const MAX_HUMANS = 3;

interface ParticipantStackProps {
  agents: AgentParticipant[];
  humans: HomeHuman[];
}

/** Mixed stack, humans first (DESIGN.md 5.11), agents carry state dots. */
export const ParticipantStack = ({ agents, humans }: ParticipantStackProps) => {
  const label = [
    ...humans.map((human) => human.name),
    ...agents.map(
      (agent) => `${agent.name} (${agentStateLabel[agent.status]})`
    ),
  ].join(", ");

  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="sr-only">{label}</span>
      <span aria-hidden="true" className="inline-flex [&>*+*]:-ml-[5px]">
        {humans.slice(0, MAX_HUMANS).map((human) => (
          <UserAvatar
            className="shadow-[0_0_0_1.5px_var(--card)]"
            color={human.color}
            image={human.image}
            key={human.id}
            name={human.name}
            size={20}
          />
        ))}
      </span>
      <span aria-hidden="true" className="inline-flex gap-1">
        {agents.map((agent) => (
          <AgentFace agent={agent} key={agent.id} withDot />
        ))}
      </span>
    </span>
  );
};
