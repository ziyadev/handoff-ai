import { RoleAvatar } from "#/components/agent-roles/role-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import type { AgentRole } from "#/lib/mock-agent-roles.ts";
import type { Orchestrator } from "#/lib/mock-orchestrators.ts";

const MAX_STACK = 4;

export const OrchestratorStatusBadge = ({
  status,
}: {
  status: Orchestrator["status"];
}) =>
  status === "online" ? (
    <Badge variant="green">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      Online
    </Badge>
  ) : (
    <Badge variant="amber">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      Paused
    </Badge>
  );

/** "Lead" tag next to the lead orchestrator's name. */
export const LeadBadge = () => <Badge variant="brand">Lead</Badge>;

/** DESIGN.md 5.11 avatar stack for a team of roles: max 4, then +N. */
export const RoleStack = ({
  roles,
  size = 20,
}: {
  roles: AgentRole[];
  size?: number;
}) => {
  if (roles.length === 0) {
    return <span className="text-fg-3 text-xs">No roles yet</span>;
  }
  const shown = roles.slice(0, MAX_STACK);
  const extra = roles.length - shown.length;
  return (
    <ul
      aria-label={`Team: ${roles.map((role) => role.name).join(", ")}`}
      className="inline-flex items-center [&>*+*]:-ml-[5px]"
      title={roles.map((role) => role.name).join(", ")}
    >
      {shown.map((role) => (
        <li className="ring-card rounded-md ring-[1.5px]" key={role.id}>
          <RoleAvatar role={role} size={size} />
        </li>
      ))}
      {extra > 0 ? (
        <li
          className="bg-surface-2 text-fg-2 ring-card text-2xs grid place-items-center rounded-md border font-semibold tabular-nums ring-[1.5px]"
          style={{ height: size, width: size }}
        >
          +{extra}
        </li>
      ) : null}
    </ul>
  );
};
