import { Add01Icon, ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import type { RoleLastRun } from "#/components/agent-roles/role-card.tsx";
import {
  RoleCard,
  RoleCardSkeleton,
  RoleRow,
} from "#/components/agent-roles/role-card.tsx";
import { TeamAvatar } from "#/components/agent-roles/role-parts.tsx";
import { RoleSheet } from "#/components/agent-roles/role-sheet.tsx";
import { PageData } from "#/components/page-data.tsx";
import { SettingsPage } from "#/components/settings/settings-page.tsx";
import type { WorkingAgent } from "#/components/teammates/teammate-data.ts";
import { useWorkingNow } from "#/components/teammates/teammate-data.ts";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { prefetch } from "#/lib/route-data.ts";
import { searchParams, textParam } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";
import type { SessionSummary } from "#/lib/sessions.ts";
import { useWorkspaceSessions } from "#/lib/sessions.ts";
import { useNow } from "#/lib/signals.ts";
import {
  agentRolesQuery,
  orchestratorsQuery,
  useAgentRoles,
  useCanManageTeam,
  useOrchestrators,
} from "#/lib/team.ts";
import type { AgentRoleView, OrchestratorView } from "#/lib/team-types.ts";
import { NEW_ROLE_ID } from "#/lib/team-types.ts";
import { formatAgoAt } from "#/lib/threads.ts";
import { activeWorkspaceQuery } from "#/lib/workspace.ts";

const PAGE_QUERIES = [
  orchestratorsQuery,
  agentRolesQuery,
  activeWorkspaceQuery,
];

export const Route = createFileRoute("/_app/settings/agent-roles")({
  // `?role=<slug>` opens the role sheet (deep-linkable); `?role=new` creates
  // one, and `&owner=<orchestrator slug>` puts it on that orchestrator's team.
  validateSearch: searchParams({
    role: textParam,
    owner: textParam,
  }),
  // Preload so the page (and its edit controls) paint without a flash.
  loader: ({ context }) => prefetch(context.queryClient, ...PAGE_QUERIES),
  head: () => ({ meta: seo({ title: "Agent roles" }) }),
  component: AgentRolesPageRoute,
});

const SKELETON_GROUPS = [3, 2] as const;

const resolveRole = (
  roles: readonly AgentRoleView[],
  param: string | undefined
) => {
  if (!param) {
    return;
  }
  if (param === NEW_ROLE_ID) {
    return null;
  }
  return roles.find((role) => role.slug === param);
};

/** Latest run per role id, from the workspace's recent sessions. */
const lastRunByRole = (
  sessions: SessionSummary[],
  now: number
): Map<string, RoleLastRun> => {
  const latest = new Map<string, SessionSummary>();
  for (const session of sessions) {
    const seen = latest.get(session.roleId);
    if (!seen || session.updatedAt > seen.updatedAt) {
      latest.set(session.roleId, session);
    }
  }
  const runs = new Map<string, RoleLastRun>();
  for (const [roleId, session] of latest) {
    runs.set(roleId, {
      ago: formatAgoAt(session.updatedAt, now),
      threadKey: session.thread.key,
    });
  }
  return runs;
};

const TeamGroup = ({
  canManage,
  lastRuns,
  orchestrator,
  roles,
  offset,
  working,
}: {
  canManage: boolean;
  lastRuns: Map<string, RoleLastRun>;
  offset: number;
  orchestrator: OrchestratorView;
  roles: AgentRoleView[];
  working: ReadonlyMap<string, WorkingAgent[]>;
}) => {
  const headingId = `team-${orchestrator.slug}`;
  const workingCount = roles.filter((role) => working.has(role._id)).length;
  return (
    <section aria-labelledby={headingId} className="mb-7 last:mb-0">
      <div className="group mb-2.5 flex items-center gap-2">
        <TeamAvatar orchestrator={orchestrator} size={18} />
        <h2 className="text-sm font-semibold whitespace-nowrap" id={headingId}>
          {orchestrator.name}'s team
        </h2>
        <span className="text-fg-3 text-xs tabular-nums">{roles.length}</span>
        {workingCount > 0 ? (
          <span className="text-fg-2 inline-flex items-center gap-1.5 text-xs tabular-nums">
            <span
              aria-hidden="true"
              className="bg-st-progress size-1.5 rounded-full motion-safe:animate-pulse"
            />
            {workingCount} working
          </span>
        ) : null}
        {orchestrator.isLead ? (
          <span className="text-fg-3 truncate text-xs max-sm:hidden">
            · Lead, on every thread
          </span>
        ) : null}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {canManage ? (
            <Button
              asChild
              className="opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
              size="sm"
              variant="ghost"
            >
              <Link
                resetScroll={false}
                search={{ role: NEW_ROLE_ID, owner: orchestrator.slug }}
                to="/settings/agent-roles"
              >
                <Icon icon={Add01Icon} />
                Add role
              </Link>
            </Button>
          ) : null}
          <Button
            asChild
            className="opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
            size="sm"
            variant="ghost"
          >
            <Link
              params={{ orchestratorId: orchestrator.slug }}
              to="/orchestrators/$orchestratorId"
            >
              Open {orchestrator.name}
              <Icon icon={ArrowUpRight01Icon} />
            </Link>
          </Button>
        </span>
      </div>
      {roles.length > 0 && IS_DESKTOP ? (
        <ul className="divide-divider bg-card divide-y overflow-hidden rounded-lg border">
          {roles.map((role) => (
            <RoleRow
              key={role._id}
              lastRun={lastRuns.get(role._id)}
              role={role}
              working={working.get(role._id)}
            />
          ))}
        </ul>
      ) : null}
      {roles.length > 0 && !IS_DESKTOP ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(300px,100%),1fr))] gap-3">
          {roles.map((role, index) => (
            <RoleCard
              index={index + offset}
              key={role._id}
              lastRun={lastRuns.get(role._id)}
              role={role}
              working={working.get(role._id)}
            />
          ))}
        </div>
      ) : null}
      {roles.length === 0 ? (
        <p className="text-fg-3 rounded-xl border border-dashed px-3.5 py-3 text-sm">
          No roles on this team yet.
        </p>
      ) : null}
    </section>
  );
};

const TeamsSkeleton = () => (
  <div aria-busy="true">
    <span className="sr-only">Loading agent roles</span>
    {SKELETON_GROUPS.map((count, group) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
      <div className="mb-7" key={group}>
        <div className="mb-2.5 flex h-7 items-center gap-2">
          <Skeleton className="size-[20px] rounded-md" />
          <Skeleton className="rounded-pill h-3.5 w-32" />
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(300px,100%),1fr))] gap-3">
          {Array.from({ length: count }, (_, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
            <RoleCardSkeleton key={index} />
          ))}
        </div>
      </div>
    ))}
  </div>
);

/** Lead first, then specialists; roles whose team is gone show on the lead's. */
const groupByTeam = (
  orchestrators: readonly OrchestratorView[],
  roles: readonly AgentRoleView[]
) => {
  const known = new Set(orchestrators.map((item) => item._id));
  let offset = 0;
  return orchestrators.map((orchestrator) => {
    const team = roles.filter(
      (role) =>
        role.orchestratorId === orchestrator._id ||
        (orchestrator.isLead && !known.has(role.orchestratorId))
    );
    const group = { orchestrator, roles: team, offset };
    offset += team.length;
    return group;
  });
};

function AgentRolesPageRoute() {
  return (
    <PageData queries={PAGE_QUERIES}>
      <AgentRolesPage />
    </PageData>
  );
}

function AgentRolesPage() {
  const { role: roleParam, owner } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { orchestrators, isPending: orchestratorsPending } = useOrchestrators();
  const { roles, isPending: rolesPending } = useAgentRoles();
  const canManage = useCanManageTeam();
  const { sessions } = useWorkspaceSessions();
  const { byRole } = useWorkingNow();
  const now = useNow();
  const lastRuns = useMemo(() => lastRunByRole(sessions, now), [sessions, now]);
  const isPending = orchestratorsPending || rolesPending;
  const selected = resolveRole(roles, roleParam);
  // A new role needs `agent:manage`; others only get the read-only sheet.
  const sheetRole = selected === null && !canManage ? undefined : selected;

  const closeSheet = useCallback(
    () => navigate({ search: {}, resetScroll: false }),
    [navigate]
  );
  const newRole = useCallback(
    () => navigate({ search: { role: NEW_ROLE_ID }, resetScroll: false }),
    [navigate]
  );

  const lead = orchestrators.find((item) => item.isLead);
  const ownerId =
    orchestrators.find((item) => item.slug === owner)?._id ?? lead?._id;

  return (
    <SettingsPage
      actions={
        canManage ? (
          <Button disabled={isPending} onClick={newRole}>
            <Icon icon={Add01Icon} />
            New role
          </Button>
        ) : null
      }
      description="Reusable worker templates each orchestrator hands work to."
      title="Agent roles"
      wide
    >
      {isPending ? (
        <TeamsSkeleton />
      ) : (
        groupByTeam(orchestrators, roles).map((group) => (
          <TeamGroup
            canManage={canManage}
            key={group.orchestrator._id}
            lastRuns={lastRuns}
            offset={group.offset}
            orchestrator={group.orchestrator}
            roles={group.roles}
            working={byRole}
          />
        ))
      )}
      <RoleSheet
        canManage={canManage}
        defaultOwnerId={ownerId}
        onClose={closeSheet}
        orchestrators={orchestrators}
        role={isPending ? undefined : sheetRole}
      />
    </SettingsPage>
  );
}
