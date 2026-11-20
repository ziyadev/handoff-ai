import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowUpRightIcon, PlusIcon } from "lucide-react";
import { useCallback } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { RoleCard } from "#/components/agent-roles/role-card.tsx";
import { RoleSheet } from "#/components/agent-roles/role-sheet.tsx";
import { AppPage } from "#/components/app-page.tsx";
import { LogoTile } from "#/components/brand/logo.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { formatUsd } from "#/components/thread/thread-parts.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { AgentRole } from "#/lib/mock-agent-roles.ts";
import { NEW_ROLE_ID } from "#/lib/mock-agent-roles.ts";
import {
  saveRole,
  useAgentRoles,
  useOrchestrators,
} from "#/lib/mock-orchestrator-store.ts";
import type { Orchestrator } from "#/lib/mock-orchestrators.ts";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/agents")({
  // `?role=<id>` opens the role sheet (deep-linkable); `?role=new` creates
  // one, and `&owner=<orchestrator id>` puts it on that orchestrator's team.
  validateSearch: z.object({
    role: z.string().optional(),
    owner: z.string().optional(),
  }),
  head: () => ({ meta: seo({ title: "Agent roles" }) }),
  component: AgentRolesPage,
});

const PERCENT = 100;

const weekSummary = (roles: AgentRole[]) => {
  const sessions = roles.reduce(
    (sum, role) => sum + role.stats.sessionsThisWeek,
    0
  );
  const spend = roles.reduce(
    (sum, role) => sum + role.stats.sessionsThisWeek * role.stats.avgCost,
    0
  );
  const succeeded = roles.reduce(
    (sum, role) =>
      sum + (role.stats.sessionsThisWeek * role.stats.successRate) / PERCENT,
    0
  );
  const rate = sessions > 0 ? Math.round((succeeded / sessions) * PERCENT) : 0;
  return { sessions, spend, rate };
};

const resolveRole = (roles: AgentRole[], param: string | undefined) => {
  if (!param) {
    return;
  }
  if (param === NEW_ROLE_ID) {
    return null;
  }
  return roles.find((role) => role.id === param);
};

const OrchestratorNote = ({ roles }: { roles: AgentRole[] }) => {
  const { sessions, spend, rate } = weekSummary(roles);
  return (
    <div className="bg-sunken mb-7 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-3.5 py-3">
      <div className="flex min-w-0 flex-1 basis-[280px] items-center gap-2.5">
        <LogoTile size={26} />
        <p className="text-fg-2 min-w-0 text-sm">
          Every{" "}
          <Link
            className="text-foreground font-medium underline-offset-3 hover:underline"
            to="/orchestrators"
          >
            orchestrator
          </Link>{" "}
          has its own team. It picks one of its roles each time it delegates,
          and the role decides the worker's harness, model, tools and
          guardrails.
        </p>
      </div>
      <dl className="text-fg-3 flex gap-4 text-xs">
        <div>
          <dt>Sessions this week</dt>
          <dd className="text-foreground text-base font-semibold tabular-nums">
            {sessions}
          </dd>
        </div>
        <div>
          <dt>Success rate</dt>
          <dd className="text-foreground text-base font-semibold tabular-nums">
            {rate}%
          </dd>
        </div>
        <div>
          <dt>Spend</dt>
          <dd className="text-foreground text-base font-semibold tabular-nums">
            {formatUsd(spend)}
          </dd>
        </div>
      </dl>
    </div>
  );
};

const TeamGroup = ({
  orchestrator,
  roles,
  offset,
}: {
  offset: number;
  orchestrator: Orchestrator;
  roles: AgentRole[];
}) => {
  const headingId = `team-${orchestrator.id}`;
  return (
    <section aria-labelledby={headingId} className="mb-7 last:mb-0">
      <div className="group mb-2.5 flex items-center gap-2">
        <OrchestratorAvatar orchestratorId={orchestrator.id} size={18} />
        <h2 className="text-sm font-semibold" id={headingId}>
          {orchestrator.name}'s team
        </h2>
        <span className="text-fg-3 text-xs tabular-nums">{roles.length}</span>
        {orchestrator.isLead ? (
          <span className="text-fg-3 text-xs max-sm:hidden">
            · Lead, on every thread
          </span>
        ) : null}
        <span className="ml-auto flex items-center gap-1">
          <Button
            asChild
            className="opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
            size="sm"
            variant="ghost"
          >
            <Link
              resetScroll={false}
              search={{ role: NEW_ROLE_ID, owner: orchestrator.id }}
              to="/agents"
            >
              <PlusIcon />
              Add role
            </Link>
          </Button>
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
              <ArrowUpRightIcon />
            </Link>
          </Button>
        </span>
      </div>
      {roles.length > 0 ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(300px,100%),1fr))] gap-3">
          {roles.map((role, index) => (
            <RoleCard index={index + offset} key={role.id} role={role} />
          ))}
        </div>
      ) : (
        <p className="text-fg-3 rounded-xl border border-dashed px-3.5 py-3 text-sm">
          No roles on this team yet.
        </p>
      )}
    </section>
  );
};

function AgentRolesPage() {
  const { role: roleParam, owner } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const roles = useAgentRoles();
  const orchestrators = useOrchestrators();
  const selected = resolveRole(roles, roleParam);

  const closeSheet = useCallback(
    () => navigate({ search: {}, resetScroll: false }),
    [navigate]
  );
  const newRole = useCallback(
    () => navigate({ search: { role: NEW_ROLE_ID }, resetScroll: false }),
    [navigate]
  );
  const onSave = useCallback(
    (next: AgentRole) => {
      saveRole(next);
      toast.success(
        selected === null ? `Created ${next.name}` : `Saved ${next.name}`
      );
      closeSheet();
    },
    [closeSheet, selected]
  );

  // Lead first, then specialists in their own order; roles whose
  // orchestrator is gone fall back to the lead's team.
  const known = new Set(orchestrators.map((item) => item.id));
  const lead = orchestrators.find((item) => item.isLead);
  const teamOf = (orchestrator: Orchestrator) =>
    roles.filter(
      (role) =>
        role.orchestratorId === orchestrator.id ||
        (orchestrator.isLead && !known.has(role.orchestratorId))
    );
  const groups = orchestrators.map((orchestrator) => ({
    orchestrator,
    roles: teamOf(orchestrator),
  }));
  const offsets = groups.map((_, index) =>
    groups.slice(0, index).reduce((sum, group) => sum + group.roles.length, 0)
  );

  return (
    <AppPage
      actions={
        <Button onClick={newRole}>
          <PlusIcon />
          New role
        </Button>
      }
      subtitle="Reusable worker templates each orchestrator hands work to."
      title="Agent roles"
    >
      <OrchestratorNote roles={roles} />
      {groups.map((group, index) => (
        <TeamGroup
          key={group.orchestrator.id}
          offset={offsets[index] ?? 0}
          orchestrator={group.orchestrator}
          roles={group.roles}
        />
      ))}
      <RoleSheet
        defaultOwner={owner ?? lead?.id}
        onClose={closeSheet}
        onSave={onSave}
        role={selected}
      />
    </AppPage>
  );
}
