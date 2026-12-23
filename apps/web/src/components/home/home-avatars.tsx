import { UserAvatar } from "#/components/entity-avatars.tsx";
import {
  agentStateLabel,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import type { HomeHuman } from "#/lib/home-cards.ts";
import type { AgentParticipant } from "#/lib/thread-types.ts";

const MAX_HUMANS = 3;

interface ParticipantStackProps {
  agents: AgentParticipant[];
  humans: HomeHuman[];
}

/** Mixed stack, humans first (DESIGN.md 5.11), agents show their state. */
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
          <ParticipantAvatar
            key={agent.id}
            participant={agent}
            showState
            size={20}
          />
        ))}
      </span>
    </span>
  );
};
