import type { ReactNode } from "react";
import { RoleStack } from "#/components/orchestrator/orchestrator-parts.tsx";
import { useTeamRoles } from "#/components/orchestrator/page/orchestrator-team.tsx";
import {
  TeamActions,
  TeamHeader,
} from "#/components/team/profile/team-profile.tsx";
import { useWorkingNow } from "#/components/teammates/teammate-data.ts";
import { HandOffButton } from "#/components/teammates/teammate-header.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { OrchestratorDetail } from "#/lib/team-types.ts";

// A team page's header: the team's avatar and name (both change in place),
// what kind of team it is and whether it is working, its agents and the
// actions, then the view tabs (passed in). It sits outside the tab body, so
// switching tabs never moves it.

const HEADER = "max-nav:px-4 flex flex-col gap-3 px-6 pt-5";

interface OrchestratorPageHeaderProps {
  canManage: boolean;
  orchestrator: OrchestratorDetail;
  /** The view tabs, last in the header. */
  tabs: ReactNode;
}

export const OrchestratorPageHeader = ({
  canManage,
  orchestrator,
  tabs,
}: OrchestratorPageHeaderProps) => {
  const { agents } = useWorkingNow();
  const team = useTeamRoles(orchestrator);
  const working = agents.filter(
    (agent) => agent.orchestratorId === orchestrator._id
  );
  return (
    <header className={HEADER}>
      <TeamHeader
        actions={
          <>
            {team.length > 0 ? (
              <span className="mr-1 inline-flex max-sm:hidden">
                <RoleStack roles={team} size={20} />
              </span>
            ) : null}
            <TeamActions team={orchestrator} />
            <HandOffButton
              label={`Hand work to ${orchestrator.name} from Home`}
            />
          </>
        }
        canManage={canManage}
        team={orchestrator}
        variant="page"
        working={working}
      />
      {tabs}
    </header>
  );
};

/** The header's placeholder while the team loads. */
export const OrchestratorPageHeaderSkeleton = ({
  tabs,
}: {
  tabs: ReactNode;
}) => (
  <div aria-hidden="true" className={HEADER}>
    <div className="flex items-center gap-3">
      <Skeleton className="size-10 rounded-xl" />
      <div className="flex flex-col gap-2">
        <Skeleton className="rounded-pill h-6 w-48" />
        <Skeleton className="rounded-pill h-3 w-64 max-w-full" />
      </div>
    </div>
    {tabs}
  </div>
);
