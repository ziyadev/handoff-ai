import { BotIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { EmptyState } from "#/components/empty-state.tsx";
import { ProfileSection } from "#/components/team/profile/profile-section.tsx";
import {
  RoleActions,
  RoleHeader,
  RoleSections,
} from "#/components/team/profile/role-profile.tsx";
import {
  TeamActions,
  TeamHeader,
  TeamSections,
} from "#/components/team/profile/team-profile.tsx";
import {
  NowRows,
  RecentRows,
} from "#/components/team/profile/work-summary.tsx";
import { useRoleWork } from "#/components/teammates/role-activity.tsx";
import type { WorkingAgent } from "#/components/teammates/teammate-data.ts";
import { useWorkingNow } from "#/components/teammates/teammate-data.ts";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { PeekTarget } from "#/lib/peek.ts";
import {
  agentRolesQuery,
  useAgentRoles,
  useCanManageTeam,
  useOrchestrators,
} from "#/lib/team.ts";
import type { AgentRoleView, OrchestratorView } from "#/lib/team-types.ts";
import { threadParam } from "#/lib/threads.ts";

// What the peek shows (agent-peek-host.tsx): an agent's or a team's profile
// in one column, every field editable in place, plus what it is doing now.

const RECENT_IN_PEEK = 3;

export const PeekSkeleton = () => (
  <div aria-busy="true" className="flex flex-col gap-4">
    <span className="sr-only">Loading</span>
    <div className="flex items-center gap-3">
      <Skeleton className="size-9 rounded-xl" />
      <div className="flex flex-1 flex-col gap-2">
        <Skeleton className="rounded-pill h-5 w-40" />
        <Skeleton className="rounded-pill h-3 w-24" />
      </div>
    </div>
    <Skeleton className="rounded-pill h-3.5 w-4/5" />
    <Skeleton className="h-32 rounded-lg" />
  </div>
);

const Missing = ({ kind }: { kind: PeekTarget["kind"] }) => (
  <EmptyState
    description="It may have been archived, or the link is from another workspace."
    icon={BotIcon}
    title={kind === "role" ? "Agent not found" : "Team not found"}
  >
    <Button asChild size="sm" variant="secondary">
      <Link to="/teams">See the team</Link>
    </Button>
  </EmptyState>
);

const RolePeekWork = ({
  role,
  working,
}: {
  role: AgentRoleView;
  working: readonly WorkingAgent[] | undefined;
}) => {
  const { now, nowItems, recentItems, state } = useRoleWork(
    role._id,
    working,
    false
  );
  return (
    <>
      <ProfileSection title="Now">
        <NowRows
          idleText="Idle. It starts when its team lead gives it work."
          items={nowItems}
          now={now}
          state={state}
        />
      </ProfileSection>
      <ProfileSection
        actions={
          recentItems.length > RECENT_IN_PEEK ? (
            <Button asChild size="sm" variant="ghost">
              <Link params={{ roleSlug: role.slug }} to="/agents/$roleSlug">
                See all
              </Link>
            </Button>
          ) : null
        }
        title="Recent"
      >
        <RecentRows
          items={recentItems}
          limit={RECENT_IN_PEEK}
          now={now}
          state={state}
        />
      </ProfileSection>
    </>
  );
};

const RolePeek = ({
  role,
  teams,
}: {
  role: AgentRoleView;
  teams: readonly OrchestratorView[];
}) => {
  const canManage = useCanManageTeam();
  const { byRole } = useWorkingNow();
  const working = byRole.get(role._id);
  const team = teams.find((item) => item._id === role.orchestratorId);
  return (
    <div className="flex flex-col gap-5">
      <RoleHeader
        canManage={canManage}
        role={role}
        team={team}
        variant="peek"
        working={working}
      />
      <div className="flex flex-wrap gap-1.5">
        <RoleActions role={role} size="sm" />
      </div>
      <RoleSections
        canManage={canManage}
        role={role}
        teams={teams}
        work={<RolePeekWork role={role} working={working} />}
      />
    </div>
  );
};

/** Who on the team is working right now, and on what. */
const TeamNow = ({ agents }: { agents: readonly WorkingAgent[] }) => (
  <ProfileSection title="Now">
    {agents.length === 0 ? (
      <p className="text-fg-3 text-sm">Nobody on this team is working now.</p>
    ) : (
      <ul className="flex flex-col">
        {agents.map((agent) => (
          <li key={`${agent.threadId}:${agent.agentKey}`}>
            <ThreadLink
              className="hover:bg-surface-2 -mx-2 flex min-h-10 flex-col justify-center rounded-md px-2 py-1.5 transition-colors outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
              threadId={threadParam(agent.threadKey)}
            >
              <span className="truncate text-base font-[450]">
                {agent.threadTitle}
              </span>
              <span className="text-fg-2 truncate text-sm">
                {agent.name}
                {agent.activity ? ` · ${agent.activity}` : ""}
              </span>
            </ThreadLink>
          </li>
        ))}
      </ul>
    )}
  </ProfileSection>
);

const TeamPeek = ({
  roles,
  team,
}: {
  roles: readonly AgentRoleView[];
  team: OrchestratorView;
}) => {
  const canManage = useCanManageTeam();
  const { agents, byOrchestrator, byRole } = useWorkingNow();
  const own = agents.filter((agent) => agent.orchestratorId === team._id);
  return (
    <div className="flex flex-col gap-5">
      <TeamHeader
        canManage={canManage}
        team={team}
        variant="peek"
        working={byOrchestrator.get(team._id)}
      />
      <div className="flex flex-wrap gap-1.5">
        <TeamActions size="sm" team={team} />
      </div>
      <TeamSections
        byRole={byRole}
        canManage={canManage}
        roles={roles}
        team={team}
        work={<TeamNow agents={own} />}
      />
    </div>
  );
};

/** The body of the peek for one target. */
export const PeekBody = ({ target }: { target: PeekTarget }) => {
  const { roles } = useAgentRoles();
  const rolesPending = useQuery(agentRolesQuery).data === undefined;
  const { orchestrators, isPending: teamsPending } = useOrchestrators();
  if (target.kind === "role") {
    const role = roles.find((item) => item.slug === target.slug);
    if (role) {
      return <RolePeek key={role._id} role={role} teams={orchestrators} />;
    }
    return rolesPending ? <PeekSkeleton /> : <Missing kind="role" />;
  }
  const team = orchestrators.find((item) => item.slug === target.slug);
  if (team) {
    return <TeamPeek key={team._id} roles={roles} team={team} />;
  }
  return teamsPending ? <PeekSkeleton /> : <Missing kind="team" />;
};
