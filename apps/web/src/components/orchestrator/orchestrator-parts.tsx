import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { RoleLookSource } from "#/lib/role-look.ts";
import type { AgentRoleView, OrchestratorStatus } from "#/lib/team-types.ts";
import { orchestratorStatusLabel } from "#/lib/team-types.ts";

const MAX_STACK = 4;

export const OrchestratorStatusBadge = ({
  status,
}: {
  status: OrchestratorStatus;
}) => (
  <Badge variant={status === "online" ? "green" : "amber"}>
    <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
    {orchestratorStatusLabel[status]}
  </Badge>
);

/** "Lead" tag next to the lead orchestrator's name. */
export const LeadBadge = () => <Badge variant="brand">Lead</Badge>;

/** A role's avatar in team lists (`RoleAvatar` at list sizes). */
export const TeamRoleAvatar = ({
  badge,
  role,
  size = 20,
}: {
  badge?: boolean;
  role: RoleLookSource & { harnessId?: string };
  size?: number;
}) => <RoleAvatar badge={badge} role={role} size={size} />;

/** DESIGN.md 5.11 avatar stack for a team of roles: max 4, then +N. */
export const RoleStack = ({
  roles,
  size = 20,
}: {
  roles: AgentRoleView[];
  size?: number;
}) => {
  if (roles.length === 0) {
    return <span className="text-fg-3 text-xs">No roles yet</span>;
  }
  const shown = roles.slice(0, MAX_STACK);
  const extra = roles.length - shown.length;
  const names = roles.map((role) => role.name).join(", ");
  return (
    <ul
      aria-label={`Team: ${names}`}
      className="inline-flex items-center [&>*+*]:-ml-[5px]"
      title={names}
    >
      {shown.map((role) => (
        <li className="ring-card rounded-[28%] ring-[1.5px]" key={role._id}>
          <TeamRoleAvatar badge={false} role={role} size={size} />
        </li>
      ))}
      {extra > 0 ? (
        <li
          className="bg-surface-2 text-fg-2 ring-card text-2xs grid place-items-center rounded-[28%] border font-semibold tabular-nums ring-[1.5px]"
          style={{ height: size, width: size }}
        >
          +{extra}
        </li>
      ) : null}
    </ul>
  );
};

/** Placeholder rows for a bordered list while it loads. */
export const ListSkeleton = ({ rows = 3 }: { rows?: number }) => (
  <div aria-hidden="true" className="overflow-hidden rounded-xl border">
    {Array.from({ length: rows }, (_, index) => (
      <div
        className="border-divider flex items-center gap-3 border-t px-3.5 py-3 first:border-t-0"
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
        key={index}
      >
        <Skeleton className="size-7 rounded-md" />
        <div className="flex flex-1 flex-col gap-1.5">
          <Skeleton className="rounded-pill h-3 w-2/5" />
          <Skeleton className="rounded-pill h-2.5 w-3/5" />
        </div>
      </div>
    ))}
  </div>
);
