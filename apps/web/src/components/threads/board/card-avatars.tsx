import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import type { BoardCard } from "#/components/threads/board/board-model.ts";
import { markStateOf } from "#/lib/agent-marks.ts";

// The assignee slot of a board card (DESIGN.md 5.7 Handoff extension): the
// lead orchestrator, then the workers on the thread as their roles'
// marks, each showing what its agent is doing, max 3 then +N.

const AVATAR_PX = 20;
const MAX_WORKERS = 3;
const LEAD_ICON = "logo";

type CardAgent = BoardCard["agents"][number];

/** A worker's mark: the role's stored one, else derived from its name. */
export const CardWorkerAvatar = ({ agent }: { agent: CardAgent }) => (
  <RoleAvatar
    role={{
      icon: agent.roleIcon,
      mark: agent.roleMark,
      name: agent.name,
    }}
    size={AVATAR_PX}
    state={markStateOf(agent)}
  />
);

export const CardAvatars = ({ card }: { card: BoardCard }) => {
  const workers = card.agents.filter((agent) => agent.kind === "worker");
  const shown = workers.slice(0, MAX_WORKERS);
  const extra = workers.length - shown.length;
  const names = [
    card.lead ? `${card.lead.name} (lead)` : null,
    ...workers.map((agent) => agent.name),
  ].filter((name): name is string => name !== null);
  if (names.length === 0) {
    return null;
  }
  const label = names.join(", ");
  const lead = card.agents.find(
    (agent) => agent.kind === "orchestrator" && agent.name === card.lead?.name
  );
  // A lead rests as "done" before its first turn too; there it is just idle.
  const isWaitingToStart = card.status === "backlog" || card.status === "todo";
  const leadState = lead ? markStateOf(lead) : "idle";
  return (
    <span
      className="ml-auto inline-flex shrink-0 items-center gap-1"
      title={label}
    >
      <span className="sr-only">{label}</span>
      {card.lead ? (
        <OrchestratorAvatar
          icon={card.lead.icon}
          isLead={card.lead.icon === LEAD_ICON}
          name={card.lead.name}
          size={AVATAR_PX}
          slug={card.lead.slug}
          state={isWaitingToStart && leadState === "done" ? "idle" : leadState}
        />
      ) : null}
      {shown.map((agent) => (
        <CardWorkerAvatar agent={agent} key={agent.key} />
      ))}
      {extra > 0 ? (
        <span
          aria-hidden="true"
          className="bg-surface-3 text-fg-2 text-2xs grid size-5 place-items-center rounded-md font-semibold tabular-nums"
        >
          +{extra}
        </span>
      ) : null}
    </span>
  );
};
