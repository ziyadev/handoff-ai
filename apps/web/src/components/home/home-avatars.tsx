import { cn } from "cn";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import {
  agentStateLabel,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import type { HomeAgent, HomeHuman } from "#/lib/mock-home.ts";
import { LEAD_ID, orchestrators } from "#/lib/mock-orchestrators.ts";
import type { AgentParticipant, AgentState } from "#/lib/mock-thread.ts";
import { isViewerId, useViewer } from "#/lib/viewer.ts";

const stateDot: Record<AgentState, string> = {
  working: "bg-st-progress animate-pulse",
  "needs-you": "bg-brand",
  done: "bg-green",
  error: "bg-red",
  paused: "bg-gray",
};

/** A harness-less Home agent is an orchestrator; match a specialist by name, else the lead. */
const orchestratorIdFor = (name: string) =>
  orchestrators.find((item) => !item.isLead && item.name === name)?.id ??
  LEAD_ID;

// ParticipantAvatar draws the orchestrator tile and harness glyphs; Home only
// knows a name, a harness and a state, so fill the rest with blanks.
const asParticipant = (agent: HomeAgent): AgentParticipant => ({
  kind: agent.harness ? "worker" : "orchestrator",
  id: agent.name.toLowerCase(),
  orchestratorId: agent.harness ? LEAD_ID : orchestratorIdFor(agent.name),
  handle: agent.name.toLowerCase(),
  name: agent.name,
  harness: agent.harness,
  status: agent.state,
  model: "",
  role: "",
  lastActive: "",
  cost: 0,
});

interface AgentFaceProps {
  agent: HomeAgent;
  size?: number;
  withDot?: boolean;
}

/** Agent tile (DESIGN.md 5.11) with an optional state dot at bottom-right. */
export const AgentFace = ({
  agent,
  size = 20,
  withDot = false,
}: AgentFaceProps) => (
  <span className="relative inline-flex shrink-0">
    <ParticipantAvatar participant={asParticipant(agent)} size={size} />
    {withDot ? (
      <span
        aria-hidden="true"
        className={cn(
          "ring-card absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-2",
          stateDot[agent.state]
        )}
      />
    ) : null}
  </span>
);

const MAX_HUMANS = 3;

interface ParticipantStackProps {
  agents: HomeAgent[];
  humans: HomeHuman[];
}

/** Mixed stack, humans first (DESIGN.md 5.11), agents carry state dots. */
export const ParticipantStack = ({ agents, humans }: ParticipantStackProps) => {
  const viewer = useViewer();
  const people = humans.map((human) =>
    isViewerId(human.id)
      ? { ...human, name: viewer.name, image: viewer.image }
      : { ...human, image: null }
  );
  const label = [
    ...people.map((human) => human.name),
    ...agents.map((agent) => `${agent.name} (${agentStateLabel[agent.state]})`),
  ].join(", ");

  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="sr-only">{label}</span>
      <span aria-hidden="true" className="inline-flex [&>*+*]:-ml-[5px]">
        {people.slice(0, MAX_HUMANS).map((human) => (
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
          <AgentFace agent={agent} key={agent.name} withDot />
        ))}
      </span>
    </span>
  );
};
