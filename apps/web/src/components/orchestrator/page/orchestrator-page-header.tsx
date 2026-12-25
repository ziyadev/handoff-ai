import { Edit02Icon, ViewIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import {
  LeadBadge,
  OrchestratorStatusBadge,
  RoleStack,
} from "#/components/orchestrator/orchestrator-parts.tsx";
import { useTeamRoles } from "#/components/orchestrator/page/orchestrator-team.tsx";
import { useWorkingNow } from "#/components/teammates/teammate-data.ts";
import {
  ChatWithButton,
  HandOffButton,
  WorkingBadge,
} from "#/components/teammates/teammate-header.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { OrchestratorDetail } from "#/lib/team-types.ts";
import { orchestratorModelsQuery } from "#/lib/threads.ts";

// The orchestrator page header (a project page header): avatar, name and
// badges, team stack and actions on the first row, a one-line meta row, then
// the view tabs (passed in). It sits outside the tab body, so switching tabs
// never moves it.

const HEADER = "max-nav:px-4 flex flex-col gap-3 px-6 pt-5";

/** The orchestrator's model as the catalog names it. */
const useModelLabel = (modelId: string) => {
  const { data: models } = useQuery(orchestratorModelsQuery);
  return models?.find((model) => model.id === modelId)?.label ?? modelId;
};

const Dot = () => (
  <span aria-hidden="true" className="text-fg-4">
    ·
  </span>
);

const MetaRow = ({
  modelLabel,
  orchestrator,
}: {
  modelLabel: string;
  orchestrator: OrchestratorDetail;
}) => {
  const roles = `${orchestrator.roleCount} ${orchestrator.roleCount === 1 ? "role" : "roles"}`;
  return (
    <p className="text-fg-3 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
      {orchestrator.isLead ? (
        <span>Lead orchestrator</span>
      ) : (
        <>
          <span>Specialist orchestrator</span>
          <Dot />
          <span>
            Reports to{" "}
            <Link
              className="text-fg-2 hover:text-foreground font-medium underline-offset-3 hover:underline"
              params={{ orchestratorId: "handoff" }}
              to="/orchestrators/$orchestratorId"
            >
              Handoff
            </Link>
          </span>
        </>
      )}
      <Dot />
      <span>{modelLabel}</span>
      <Dot />
      <span className="tabular-nums">{roles}</span>
    </p>
  );
};

interface OrchestratorPageHeaderProps {
  canManage: boolean;
  onEdit: () => void;
  orchestrator: OrchestratorDetail;
  /** The view tabs, last in the header. */
  tabs: ReactNode;
}

export const OrchestratorPageHeader = ({
  canManage,
  onEdit,
  orchestrator,
  tabs,
}: OrchestratorPageHeaderProps) => {
  const { byOrchestrator } = useWorkingNow();
  const modelLabel = useModelLabel(orchestrator.modelId);
  const team = useTeamRoles(orchestrator);
  return (
    <header className={HEADER}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <OrchestratorAvatar
          icon={orchestrator.icon}
          isLead={orchestrator.isLead}
          mark={orchestrator.mark}
          name={orchestrator.name}
          size={36}
        />
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-xl leading-[1.3] font-semibold tracking-[-0.018em]">
            {orchestrator.name}
          </h1>
          <span className="flex shrink-0 items-center gap-1.5">
            {orchestrator.isLead ? <LeadBadge /> : <Badge>Specialist</Badge>}
            <OrchestratorStatusBadge status={orchestrator.status} />
            <WorkingBadge agents={byOrchestrator.get(orchestrator._id)} />
          </span>
        </div>
        <div className="ml-auto flex items-center gap-1.5 max-sm:w-full">
          {team.length > 0 ? (
            <span className="mr-1 inline-flex max-sm:hidden">
              <RoleStack roles={team} size={20} />
            </span>
          ) : null}
          <ChatWithButton
            kind="orchestrator"
            name={orchestrator.name}
            slug={orchestrator.slug}
          />
          <HandOffButton
            label={`Hand work to ${orchestrator.name} from Home`}
          />
          <Button onClick={onEdit} variant="secondary">
            <Icon icon={canManage ? Edit02Icon : ViewIcon} />
            {canManage ? "Edit" : "View settings"}
          </Button>
        </div>
      </div>
      <MetaRow modelLabel={modelLabel} orchestrator={orchestrator} />
      {tabs}
    </header>
  );
};

/** The header's placeholder while the orchestrator loads. */
export const OrchestratorPageHeaderSkeleton = ({
  tabs,
}: {
  tabs: ReactNode;
}) => (
  <div aria-hidden="true" className={HEADER}>
    <div className="flex items-center gap-3">
      <Skeleton className="size-9 rounded-xl" />
      <Skeleton className="rounded-pill h-5 w-48" />
    </div>
    <Skeleton className="rounded-pill h-3 w-80 max-w-full" />
    {tabs}
  </div>
);
