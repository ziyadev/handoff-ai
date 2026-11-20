import type { LucideIcon } from "lucide-react";
import { EyeIcon, GitPullRequestIcon, PencilIcon } from "lucide-react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { AgentAvatar } from "#/components/entity-avatars.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import type {
  AgentRole,
  PermissionLevel,
  RoleIntegration,
} from "#/lib/mock-agent-roles.ts";
import { integrationInfo, permissionInfo } from "#/lib/mock-agent-roles.ts";
import type { HarnessName } from "#/lib/mock-data.ts";
import { getModelsForHarness, harnessIdFromName } from "#/lib/models.ts";

export const modelsFor = (harness: HarnessName) =>
  getModelsForHarness(harnessIdFromName(harness));

export const modelName = (harness: HarnessName, modelId: string) =>
  modelsFor(harness).find((model) => model.id === modelId)?.name ?? modelId;

export const RoleAvatar = ({
  role,
  size = 36,
}: {
  role: Pick<AgentRole, "harness">;
  size?: number;
}) => (
  <AgentAvatar
    className={size >= 36 ? "rounded-xl" : undefined}
    harness={role.harness}
    size={size}
  />
);

const permissionIcon: Record<PermissionLevel, LucideIcon> = {
  "read-only": EyeIcon,
  "edit-code": PencilIcon,
  "open-prs": GitPullRequestIcon,
};

export const PermissionBadge = ({
  permission,
}: {
  permission: PermissionLevel;
}) => {
  const Icon = permissionIcon[permission];
  return (
    <Badge>
      <Icon aria-hidden="true" />
      {permissionInfo[permission].label}
    </Badge>
  );
};

export const PermissionIcon = ({
  permission,
  className,
}: {
  className?: string;
  permission: PermissionLevel;
}) => {
  const Icon = permissionIcon[permission];
  return <Icon aria-hidden="true" className={className} />;
};

/** Row of 14px integration logos with an accessible list label. */
export const IntegrationList = ({
  integrations,
}: {
  integrations: RoleIntegration[];
}) => (
  <ul
    aria-label="Tools allowed"
    className="flex items-center gap-1"
    title={integrations.map((key) => integrationInfo[key].label).join(", ")}
  >
    {integrations.map((key) => (
      <li
        className="bg-background rounded-pill grid size-5 place-items-center border"
        key={key}
      >
        <IntegrationIcon
          label={integrationInfo[key].label}
          name={key}
          size={12}
        />
      </li>
    ))}
  </ul>
);
