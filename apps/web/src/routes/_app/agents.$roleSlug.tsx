import { BotIcon, Edit02Icon, ViewIcon } from "@hugeicons/core-free-icons";
import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useCallback, useState } from "react";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import {
  harnessName,
  modelName,
  PermissionBadge,
  TeamAvatar,
} from "#/components/agent-roles/role-parts.tsx";
import { RoleSheet } from "#/components/agent-roles/role-sheet.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { HarnessPill } from "#/components/entity-avatars.tsx";
import { PageData } from "#/components/page-data.tsx";
import { TargetSkills } from "#/components/skills/target-skills.tsx";
import { RoleActivity } from "#/components/teammates/role-activity.tsx";
import { useWorkingNow } from "#/components/teammates/teammate-data.ts";
import {
  ChatWithButton,
  HandOffButton,
  TeammateHeader,
  WorkingBadge,
} from "#/components/teammates/teammate-header.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { prefetch, usePageTitle } from "#/lib/route-data.ts";
import { seo } from "#/lib/seo.ts";
import {
  agentRolesQuery,
  orchestratorsQuery,
  useAgentRoles,
  useCanManageTeam,
  useOrchestrators,
} from "#/lib/team.ts";
import type { AgentRoleView, OrchestratorView } from "#/lib/team-types.ts";
import { activeWorkspaceQuery } from "#/lib/workspace.ts";

// An agent role's teammate page (docs/plans/multica-learnings.md 1.3): what
// it is working on now, what it finished, and how it does over 7 / 30 days.
// "Edit role" opens the same role sheet as /settings/agent-roles?role=<slug>.
const PAGE_QUERIES = [
  agentRolesQuery,
  orchestratorsQuery,
  activeWorkspaceQuery,
];

export const Route = createFileRoute("/_app/agents/$roleSlug")({
  loader: ({ context: { queryClient }, params }) => {
    prefetch(queryClient, ...PAGE_QUERIES);
    const roles = queryClient.getQueryData<AgentRoleView[]>(
      agentRolesQuery.queryKey
    );
    return {
      name: roles?.find((role) => role.slug === params.roleSlug)?.name ?? null,
    };
  },
  head: ({ loaderData }) => ({
    meta: seo({ title: loaderData?.name ?? "Agent role" }),
  }),
  component: RoleTeammateRoute,
});

/** DESIGN.md 4.1 `.page` without the plain-title header. */
const Page = ({ children }: { children: ReactNode }) => (
  <div className="animate-rise-in max-nav:px-4 max-nav:pt-5 max-nav:pb-24 mx-auto max-w-[1240px] px-6 pt-7 pb-18">
    {children}
  </div>
);

const PageSkeleton = () => (
  <Page>
    <div aria-busy="true" className="mb-5 flex items-start gap-3">
      <span className="sr-only">Loading agent role</span>
      <Skeleton className="size-9 rounded-xl" />
      <div className="flex flex-1 flex-col gap-2">
        <Skeleton className="rounded-pill h-5 w-48" />
        <Skeleton className="rounded-pill h-3 w-80 max-w-full" />
      </div>
    </div>
    <div className="wide:grid-cols-[minmax(0,1fr)_320px] grid grid-cols-1 items-start gap-4">
      <div className="flex flex-col gap-4">
        <Skeleton className="h-[140px] rounded-xl" />
        <Skeleton className="h-[220px] rounded-xl" />
      </div>
      <Skeleton className="h-[260px] rounded-xl" />
    </div>
  </Page>
);

const TeamLink = ({
  orchestrator,
}: {
  orchestrator: OrchestratorView | undefined;
}) => {
  if (!orchestrator) {
    return <span>Agent role</span>;
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      Agent role on
      <Link
        className="text-fg-2 hover:text-foreground inline-flex items-center gap-1 font-medium underline-offset-3 hover:underline"
        params={{ orchestratorId: orchestrator.slug }}
        to="/orchestrators/$orchestratorId"
      >
        <TeamAvatar orchestrator={orchestrator} size={16} />
        {orchestrator.name}'s team
      </Link>
    </span>
  );
};

const RoleTeammate = ({
  role,
  orchestrators,
}: {
  orchestrators: readonly OrchestratorView[];
  role: AgentRoleView;
}) => {
  const canManage = useCanManageTeam();
  const { byRole } = useWorkingNow();
  const working = byRole.get(role._id);
  const [editing, setEditing] = useState(false);
  const openEditor = useCallback(() => setEditing(true), []);
  const closeEditor = useCallback(() => setEditing(false), []);
  const owner = orchestrators.find((item) => item._id === role.orchestratorId);

  return (
    <Page>
      <TeammateHeader
        actions={
          <>
            <ChatWithButton kind="role" name={role.name} slug={role.slug} />
            <HandOffButton
              label={`Hand off work; ${owner?.name ?? "the lead"} delegates to ${role.name}`}
            />
            <Button onClick={openEditor} variant="secondary">
              {canManage ? (
                <Icon icon={Edit02Icon} />
              ) : (
                <Icon icon={ViewIcon} />
              )}
              {canManage ? "Edit role" : "View settings"}
            </Button>
          </>
        }
        avatar={<RoleAvatar role={role} size={36} />}
        badges={
          <>
            <PermissionBadge permission={role.permission} />
            <WorkingBadge agents={working} />
          </>
        }
        meta={[
          <TeamLink key="team" orchestrator={owner} />,
          <HarnessPill key="harness" name={harnessName(role.harnessId)} />,
          modelName(role.harnessId, role.modelId),
        ]}
        name={role.name}
        subtitle={role.purpose || undefined}
      />
      <RoleActivity roleId={role._id} working={working} />
      <TargetSkills target={{ kind: "role", id: role._id }} />
      <RoleSheet
        canManage={canManage}
        defaultOwnerId={role.orchestratorId}
        onClose={closeEditor}
        orchestrators={orchestrators}
        role={editing ? role : undefined}
      />
    </Page>
  );
};

function RoleTeammateRoute() {
  return (
    <PageData fallback={<PageSkeleton />} queries={PAGE_QUERIES}>
      <RoleTeammatePage />
    </PageData>
  );
}

function RoleTeammatePage() {
  const { roleSlug } = Route.useParams();
  const { roles } = useAgentRoles();
  const { orchestrators, isPending: teamPending } = useOrchestrators();
  const role = roles.find((item) => item.slug === roleSlug);
  usePageTitle(role?.name);

  if (role === undefined && teamPending) {
    return <PageSkeleton />;
  }
  if (!role) {
    return (
      <EmptyState
        description="It may have been archived, or the link is from another workspace."
        icon={BotIcon}
        title="Agent role not found"
      >
        <Button asChild size="sm" variant="secondary">
          <Link to="/settings/agent-roles">Back to agent roles</Link>
        </Button>
      </EmptyState>
    );
  }
  return (
    // Keyed so another role's page never shows this one's kept data.
    <RoleTeammate key={role._id} orchestrators={orchestrators} role={role} />
  );
}
