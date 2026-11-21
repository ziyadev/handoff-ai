import type { ContainerSize } from "@handoff/backend/convex/containerSizes";
import {
  CONTAINER_SIZE_SPECS,
  DEFAULT_CONTAINER_SIZE,
} from "@handoff/backend/convex/containerSizes";
import type { LucideIcon } from "lucide-react";
import { CpuIcon, EyeIcon, GitPullRequestIcon, PencilIcon } from "lucide-react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { getHarness, getModelsForHarness } from "#/lib/models.ts";
import type { OrchestratorView, RolePermission } from "#/lib/team-types.ts";
import { integrationLabel, permissionInfo } from "#/lib/team-types.ts";

/** Display name of a harness id ("claude-code" -> "Claude Code"). */
export const harnessName = (harnessId: string): string =>
  getHarness(harnessId)?.name ?? harnessId;

export const modelsFor = (harnessId: string) => getModelsForHarness(harnessId);

export const modelName = (harnessId: string, modelId: string) =>
  modelsFor(harnessId).find((model) => model.id === modelId)?.name ?? modelId;

/** Avatar of the orchestrator a team belongs to (lead = app logo). */
export const TeamAvatar = ({
  orchestrator,
  size = 18,
}: {
  orchestrator: Pick<OrchestratorView, "icon" | "isLead">;
  size?: number;
}) => (
  <OrchestratorAvatar
    icon={orchestrator.icon}
    isLead={orchestrator.isLead}
    size={size}
  />
);

const permissionIcon: Record<RolePermission, LucideIcon> = {
  "read-only": EyeIcon,
  "edit-code": PencilIcon,
  "open-prs": GitPullRequestIcon,
};

export const PermissionBadge = ({
  permission,
}: {
  permission: RolePermission;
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
  permission: RolePermission;
}) => {
  const Icon = permissionIcon[permission];
  return <Icon aria-hidden="true" className={className} />;
};

/** Row of 14px integration logos with an accessible list label. */
export const IntegrationList = ({
  integrationIds,
}: {
  integrationIds: readonly string[];
}) => (
  <ul
    aria-label="Tools allowed"
    className="flex items-center gap-1"
    title={integrationIds.map(integrationLabel).join(", ")}
  >
    {integrationIds.map((key) => (
      <li
        className="bg-background rounded-pill grid size-5 place-items-center border"
        key={key}
      >
        <IntegrationIcon label={integrationLabel(key)} name={key} size={12} />
      </li>
    ))}
  </ul>
);

/** Compact machine size chip: "Standard 3 · 2 vCPU · 8 GB". */
export const MachineChip = ({ size }: { size?: ContainerSize }) => {
  const spec = CONTAINER_SIZE_SPECS[size ?? DEFAULT_CONTAINER_SIZE];
  return (
    <Badge title={spec.hint}>
      <CpuIcon aria-hidden="true" />
      <span className="sr-only">Machine: </span>
      {spec.label} · {spec.vcpu} · {spec.memory}
    </Badge>
  );
};
