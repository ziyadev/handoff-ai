import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import type { BoardCard } from "#/components/threads/board/board-model.ts";

// The assignee slot of a board card (DESIGN.md 5.7 Handoff extension): the
// lead orchestrator, then the workers on the thread as role tiles (each
// role's own icon and colour), overlapping, max 3 then +N.

const AVATAR_PX = 20;
const MAX_WORKERS = 3;
const LEAD_ICON = "logo";

type CardAgent = BoardCard["agents"][number];

/** A worker's role tile: the role's stored look, else derived from its name. */
export const CardWorkerAvatar = ({ agent }: { agent: CardAgent }) => (
  <RoleAvatar
    badge={false}
    className="shadow-[0_0_0_1.5px_var(--card)]"
    role={{
      color: agent.roleColor,
      harnessId: agent.harnessId,
      icon: agent.roleIcon,
      name: agent.name,
      slug: agent.roleSlug,
    }}
    size={AVATAR_PX}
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
  return (
    <span
      className="ml-auto inline-flex shrink-0 items-center [&>*+*]:-ml-[5px]"
      title={label}
    >
      <span className="sr-only">{label}</span>
      {card.lead ? (
        <OrchestratorAvatar
          className="shadow-[0_0_0_1.5px_var(--card)]"
          icon={card.lead.icon}
          isLead={card.lead.icon === LEAD_ICON}
          size={AVATAR_PX}
        />
      ) : null}
      {shown.map((agent) => (
        <CardWorkerAvatar agent={agent} key={agent.key} />
      ))}
      {extra > 0 ? (
        <span
          aria-hidden="true"
          className="bg-surface-3 text-fg-2 text-2xs grid size-5 place-items-center rounded-md font-semibold tabular-nums shadow-[0_0_0_1.5px_var(--card)]"
        >
          +{extra}
        </span>
      ) : null}
    </span>
  );
};
