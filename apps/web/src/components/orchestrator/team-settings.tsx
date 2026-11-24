import { Add01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { PermissionBadge } from "#/components/agent-roles/role-parts.tsx";
import { TeamRoleAvatar } from "#/components/orchestrator/orchestrator-parts.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { getModelsForHarness } from "#/lib/models.ts";
import type { AgentRoleView } from "#/lib/team-types.ts";
import { NEW_ROLE_ID } from "#/lib/team-types.ts";

const modelName = (role: AgentRoleView) =>
  getModelsForHarness(role.harnessId).find((model) => model.id === role.modelId)
    ?.name ?? role.modelId;

const RoleRow = ({ role }: { role: AgentRoleView }) => (
  <li className="border-divider border-t first:border-t-0">
    <Link
      className="group hover:bg-surface-2 focus-visible:bg-surface-2 flex items-center gap-3 px-3.5 py-2.5 transition-colors outline-none hover:[--pip-ring:var(--surface-2)] focus-visible:[--pip-ring:var(--surface-2)]"
      search={{ role: role.slug }}
      to="/settings/agent-roles"
    >
      <TeamRoleAvatar role={role} size={28} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{role.name}</p>
        <p className="text-fg-2 truncate text-xs">
          {role.purpose || "No purpose yet"}
          <span className="text-fg-3"> · {modelName(role)}</span>
        </p>
      </div>
      <span className="max-sm:hidden">
        <PermissionBadge permission={role.permission} />
      </span>
      <Icon
        aria-hidden="true"
        className="text-fg-4 group-hover:text-fg-2 size-3.5"
        icon={ArrowRight01Icon}
      />
    </Link>
  </li>
);

/** An orchestrator's own worker roles, each opening on the agent roles page. */
export const TeamSettings = ({
  orchestratorSlug,
  roles,
  canManage,
}: {
  canManage: boolean;
  orchestratorSlug: string;
  roles: AgentRoleView[];
}) => (
  <div className="overflow-hidden rounded-xl border">
    {roles.length === 0 ? (
      <p className="text-fg-3 px-3.5 py-3 text-sm">
        No roles yet. Add one so this orchestrator has workers to delegate to.
      </p>
    ) : (
      <ul aria-label="Team roles">
        {roles.map((role) => (
          <RoleRow key={role._id} role={role} />
        ))}
      </ul>
    )}
    {canManage ? (
      <Link
        className="border-divider text-fg-3 hover:bg-surface-2 hover:text-foreground focus-visible:bg-surface-2 flex h-[34px] w-full items-center gap-1.5 border-t px-3.5 text-sm transition-colors outline-none"
        search={{ role: NEW_ROLE_ID, owner: orchestratorSlug }}
        to="/settings/agent-roles"
      >
        <Icon aria-hidden="true" className="size-3.5" icon={Add01Icon} />
        Add role
      </Link>
    ) : null}
  </div>
);
