import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, PlusIcon } from "lucide-react";
import {
  modelName,
  PermissionBadge,
  RoleAvatar,
} from "#/components/agent-roles/role-parts.tsx";
import type { AgentRole } from "#/lib/mock-agent-roles.ts";
import { NEW_ROLE_ID } from "#/lib/mock-agent-roles.ts";

const RoleRow = ({ role }: { role: AgentRole }) => (
  <li className="border-divider border-t first:border-t-0">
    <Link
      className="group hover:bg-surface-2 focus-visible:bg-surface-2 flex items-center gap-3 px-3.5 py-2.5 transition-colors outline-none"
      search={{ role: role.id }}
      to="/agents"
    >
      <RoleAvatar role={role} size={28} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{role.name}</p>
        <p className="text-fg-2 truncate text-xs">
          {role.purpose}
          <span className="text-fg-3">
            {" "}
            · {modelName(role.harness, role.modelId)}
          </span>
        </p>
      </div>
      <span className="max-sm:hidden">
        <PermissionBadge permission={role.permission} />
      </span>
      <ChevronRightIcon
        aria-hidden="true"
        className="text-fg-4 group-hover:text-fg-2 size-3.5"
      />
    </Link>
  </li>
);

/** A specialist's own worker roles, each opening in /agents. */
export const TeamSettings = ({
  orchestratorId,
  roles,
}: {
  orchestratorId: string;
  roles: AgentRole[];
}) => (
  <div className="overflow-hidden rounded-xl border">
    {roles.length === 0 ? (
      <p className="text-fg-3 px-3.5 py-3 text-sm">
        No roles yet. Add one so this orchestrator has workers to delegate to.
      </p>
    ) : (
      <ul aria-label="Team roles">
        {roles.map((role) => (
          <RoleRow key={role.id} role={role} />
        ))}
      </ul>
    )}
    <Link
      className="border-divider text-fg-3 hover:bg-surface-2 hover:text-foreground focus-visible:bg-surface-2 flex h-[34px] w-full items-center gap-1.5 border-t px-3.5 text-sm transition-colors outline-none"
      search={{ role: NEW_ROLE_ID, owner: orchestratorId }}
      to="/agents"
    >
      <PlusIcon aria-hidden="true" className="size-3.5" />
      Add role
    </Link>
  </div>
);
