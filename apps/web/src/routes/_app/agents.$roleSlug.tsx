import { BotIcon, SentIcon } from "@hugeicons/core-free-icons";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useCallback } from "react";
import { toast } from "sonner";
import { EmptyState } from "#/components/empty-state.tsx";
import { PageData } from "#/components/page-data.tsx";
import { ConfirmAction } from "#/components/settings/confirm-action.tsx";
import {
  RoleActions,
  RoleHeader,
  RoleSections,
} from "#/components/team/profile/role-profile.tsx";
import {
  RoleActivity,
  useRoleWork,
} from "#/components/teammates/role-activity.tsx";
import type { WorkingAgent } from "#/components/teammates/teammate-data.ts";
import { useWorkingNow } from "#/components/teammates/teammate-data.ts";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { prefetch, usePageTitle } from "#/lib/route-data.ts";
import { seo } from "#/lib/seo.ts";
import {
  agentRolesQuery,
  orchestratorsQuery,
  toastTeamError,
  useAgentRoles,
  useArchiveAgentRole,
  useCanManageTeam,
  useOrchestrators,
} from "#/lib/team.ts";
import type { AgentRoleView, OrchestratorView } from "#/lib/team-types.ts";
import { activeWorkspaceQuery, useCan } from "#/lib/workspace.ts";

// An agent's profile page: the same sections as its peek, at full width,
// with its work (Now, Recent, how it does) beside them. Every field edits in
// place and saves itself; there is no Edit mode.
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
    meta: seo({ title: loaderData?.name ?? "Agent" }),
  }),
  component: RoleProfileRoute,
});

/** DESIGN.md 4.1 `.page` without the plain-title header. */
const Page = ({ children }: { children: ReactNode }) => (
  <div className="animate-rise-in max-nav:px-4 max-nav:pt-5 max-nav:pb-24 mx-auto max-w-[1240px] px-6 pt-7 pb-18">
    {children}
  </div>
);

const PageSkeleton = () => (
  <Page>
    <div aria-busy="true" className="mb-6 flex items-start gap-3">
      <span className="sr-only">Loading agent</span>
      <Skeleton className="size-10 rounded-xl" />
      <div className="flex flex-1 flex-col gap-2">
        <Skeleton className="rounded-pill h-6 w-48" />
        <Skeleton className="rounded-pill h-3 w-40 max-w-full" />
      </div>
    </div>
    <div className="wide:grid-cols-[minmax(0,1fr)_360px] grid grid-cols-1 items-start gap-8">
      <div className="flex flex-col gap-4">
        <Skeleton className="rounded-pill h-4 w-3/4" />
        <Skeleton className="h-[220px] rounded-xl" />
      </div>
      <Skeleton className="h-[260px] rounded-xl" />
    </div>
  </Page>
);

/** P2-3: an agent that has never worked says so and offers the first task. */
const FirstTask = ({
  role,
  working,
}: {
  role: AgentRoleView;
  working: readonly WorkingAgent[] | undefined;
}) => {
  const canCreate = useCan("thread:create");
  const { nowItems, recentItems, state } = useRoleWork(
    role._id,
    working,
    false
  );
  const fresh =
    state === "ready" && nowItems.length === 0 && recentItems.length === 0;
  if (!(fresh && canCreate)) {
    return null;
  }
  return (
    <div className="bg-brand-soft border-brand-line mb-4 flex flex-col gap-2.5 rounded-xl border px-4 py-3.5">
      <p className="text-base font-medium">
        {role.name} hasn't worked yet. Give it something:
      </p>
      <div>
        <Button asChild size="sm">
          <Link search={{ compose: 1, role: role.slug }} to="/dashboard">
            <Icon icon={SentIcon} />
            Give {role.name} a task
          </Link>
        </Button>
      </div>
    </div>
  );
};

const ArchiveAgent = ({ role }: { role: AgentRoleView }) => {
  const archive = useArchiveAgentRole();
  const navigate = useNavigate();
  const confirm = useCallback(async () => {
    try {
      await archive({ id: role._id });
    } catch (error) {
      toastTeamError(error, "Couldn't archive the agent. Try again.");
      return false;
    }
    toast.success(`Archived ${role.name}`);
    await navigate({ to: "/teams" });
    return true;
  }, [archive, navigate, role._id, role.name]);
  return (
    <div className="border-divider mt-10 flex flex-wrap items-center gap-3 border-t pt-5">
      <p className="text-fg-3 min-w-0 flex-1 text-sm">
        Archiving takes {role.name} off its team. Its past work stays.
      </p>
      <ConfirmAction
        confirmLabel="Archive agent"
        description={`${role.name} stops getting work from its team lead. Rules that started it no longer pick an agent.`}
        onConfirm={confirm}
        title={`Archive ${role.name}?`}
        triggerLabel="Archive agent"
      />
    </div>
  );
};

const RoleProfile = ({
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
    <Page>
      <div className="mb-6">
        <RoleHeader
          actions={<RoleActions role={role} />}
          canManage={canManage}
          role={role}
          team={team}
          variant="page"
          working={working}
        />
      </div>
      <div className="wide:grid-cols-[minmax(0,1fr)_360px] grid grid-cols-1 items-start gap-x-10 gap-y-6">
        <div className="min-w-0">
          <RoleSections canManage={canManage} role={role} teams={teams} />
          {canManage ? <ArchiveAgent role={role} /> : null}
        </div>
        <aside aria-label={`${role.name}'s work`} className="min-w-0">
          <FirstTask role={role} working={working} />
          <RoleActivity layout="stack" roleId={role._id} working={working} />
        </aside>
      </div>
    </Page>
  );
};

function RoleProfileRoute() {
  return (
    <PageData fallback={<PageSkeleton />} queries={PAGE_QUERIES}>
      <RoleProfilePage />
    </PageData>
  );
}

function RoleProfilePage() {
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
        title="Agent not found"
      >
        <Button asChild size="sm" variant="secondary">
          <Link to="/teams">See the team</Link>
        </Button>
      </EmptyState>
    );
  }
  return (
    // Keyed so another agent's page never shows this one's kept data.
    <RoleProfile key={role._id} role={role} teams={orchestrators} />
  );
}
