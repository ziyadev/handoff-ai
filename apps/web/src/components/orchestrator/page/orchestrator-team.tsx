import { Add01Icon, Settings01Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useMemo } from "react";
import type { RoleLastRun } from "#/components/agent-roles/role-card.tsx";
import { RoleCard } from "#/components/agent-roles/role-card.tsx";
import { TeamNotes } from "#/components/orchestrator/page/team-notes.tsx";
import { useWorkingNow } from "#/components/teammates/teammate-data.ts";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { SessionSummary } from "#/lib/sessions.ts";
import { useWorkspaceSessions } from "#/lib/sessions.ts";
import { useNow } from "#/lib/signals.ts";
import { useAgentRoles, useOrchestrators } from "#/lib/team.ts";
import type { AgentRoleView, OrchestratorView } from "#/lib/team-types.ts";
import { NEW_ROLE_ID } from "#/lib/team-types.ts";
import { formatAgoAt } from "#/lib/threads.ts";

// The orchestrator page's Team tab: the roles it hands work to, as the same
// cards the Agent roles settings page shows.

const GRID =
  "grid grid-cols-[repeat(auto-fill,minmax(min(300px,100%),1fr))] gap-3";

/** Its roles; the lead also keeps roles whose team is gone (as on Agent roles). */
const teamOf = (
  orchestrator: Pick<OrchestratorView, "_id" | "isLead">,
  orchestrators: readonly OrchestratorView[],
  roles: readonly AgentRoleView[]
) => {
  const known = new Set(orchestrators.map((item) => item._id));
  return roles.filter(
    (role) =>
      role.orchestratorId === orchestrator._id ||
      (orchestrator.isLead && !known.has(role.orchestratorId))
  );
};

/** The orchestrator's team (roles are preloaded by the page's loader). */
export const useTeamRoles = (
  orchestrator: Pick<OrchestratorView, "_id" | "isLead">
) => {
  const { orchestrators } = useOrchestrators();
  const { roles } = useAgentRoles();
  return useMemo(
    () => teamOf(orchestrator, orchestrators, roles),
    [orchestrator, orchestrators, roles]
  );
};

/** Latest run per role id, from the workspace's recent sessions. */
const lastRunByRole = (
  sessions: readonly SessionSummary[],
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

interface OrchestratorTeamProps {
  canManage: boolean;
  orchestrator: Pick<OrchestratorView, "_id" | "isLead" | "name" | "slug">;
}

export const OrchestratorTeam = ({
  canManage,
  orchestrator,
}: OrchestratorTeamProps) => {
  const roles = useTeamRoles(orchestrator);
  const { sessions } = useWorkspaceSessions();
  const { byRole } = useWorkingNow();
  const now = useNow();
  const lastRuns = useMemo(() => lastRunByRole(sessions, now), [sessions, now]);

  let body: ReactNode;
  if (roles.length === 0) {
    body = (
      <p className="text-fg-3 rounded-xl border border-dashed px-3.5 py-3 text-sm">
        No roles on this team yet.
      </p>
    );
  } else {
    body = (
      <div className={GRID}>
        {roles.map((role, index) => (
          <RoleCard
            index={index}
            key={role._id}
            lastRun={lastRuns.get(role._id)}
            role={role}
            working={byRole.get(role._id)}
          />
        ))}
      </div>
    );
  }

  return (
    <section aria-label={`${orchestrator.name}'s team`}>
      <div className="mb-3 flex items-center justify-end gap-1">
        {canManage ? (
          <Button asChild size="sm" variant="ghost">
            <Link
              search={{ role: NEW_ROLE_ID, owner: orchestrator.slug }}
              to="/settings/agent-roles"
            >
              <Icon icon={Add01Icon} />
              Add role
            </Link>
          </Button>
        ) : null}
        <Button asChild size="sm" variant="ghost">
          <Link to="/settings/agent-roles">
            <Icon icon={Settings01Icon} />
            Manage roles
          </Link>
        </Button>
      </div>
      {body}
      {canManage ? <TeamNotes orchestrator={orchestrator} /> : null}
    </section>
  );
};
