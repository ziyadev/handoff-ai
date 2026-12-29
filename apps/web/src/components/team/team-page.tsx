import { Add01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type { ChangeEvent } from "react";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from "react";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import type { AgentStatus } from "#/components/team/agent-card.tsx";
import {
  AGENT_GRID,
  AgentCardSkeleton,
  agentStatus,
} from "#/components/team/agent-card.tsx";
import { OrgChart } from "#/components/team/org-chart.tsx";
import { TeamSection } from "#/components/team/team-section.tsx";
import { useWorkingNow } from "#/components/teammates/teammate-data.ts";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { LimitAlerts } from "#/components/usage/usage-meter.tsx";
import { parsePeek } from "#/lib/peek.ts";
import type { SessionSummary } from "#/lib/sessions.ts";
import { useWorkspaceSessions } from "#/lib/sessions.ts";
import { useNow } from "#/lib/signals.ts";
import { installedSkillsQuery } from "#/lib/skills.ts";
import {
  useAgentRoles,
  useCanManageTeam,
  useOrchestrators,
} from "#/lib/team.ts";
import { openNewAgent, openNewTeam } from "#/lib/team-create.ts";
import type { AgentRoleView, OrchestratorView } from "#/lib/team-types.ts";
import { formatAgoAt } from "#/lib/threads.ts";
import { useUsageOverview } from "#/lib/usage.ts";

// The Team page (/teams): every team and its agents at a glance. Lead first
// ("Handoff · runs every task"), then each team as a header over cards. One
// click on a card peeks the agent (?peek=role:<slug>); the page stays put
// behind it, so you can go card to card. Creating starts here too.

export type TeamPageDialog = "agent" | "team";

/** When each agent last worked, from the workspace's recent sessions. */
const lastWorkedByRole = (
  sessions: readonly SessionSummary[],
  now: number
): Map<string, string> => {
  const latest = new Map<string, number>();
  for (const session of sessions) {
    const seen = latest.get(session.roleId) ?? 0;
    if (session.updatedAt > seen) {
      latest.set(session.roleId, session.updatedAt);
    }
  }
  const ago = new Map<string, string>();
  for (const [roleId, at] of latest) {
    ago.set(roleId, formatAgoAt(at, now));
  }
  return ago;
};

/** Roles whose team is gone show on the lead's, like the backend routes them. */
const groupByTeam = (
  teams: readonly OrchestratorView[],
  roles: readonly AgentRoleView[]
) => {
  const known = new Set(teams.map((team) => team._id));
  return teams.map((team) => ({
    team,
    roles: roles.filter(
      (role) =>
        role.orchestratorId === team._id ||
        (team.isLead && !known.has(role.orchestratorId))
    ),
  }));
};

const matches = (query: string, ...texts: string[]) =>
  texts.some((text) => text.toLowerCase().includes(query));

/** A login near or past its plan's limit shows above the agents. */
const TeamLimitAlerts = () => {
  const { overview, now } = useUsageOverview();
  return overview ? (
    <LimitAlerts className="mb-5" logins={overview.logins} now={now} />
  ) : null;
};

const TeamSkeleton = () => (
  <div aria-busy="true">
    <span className="sr-only">Loading the team</span>
    {[3, 2].map((count) => (
      <div className="@container mb-10" key={count}>
        <div className="mb-3 flex items-center gap-3">
          <Skeleton className="size-8 rounded-lg" />
          <div className="flex flex-col gap-1.5">
            <Skeleton className="rounded-pill h-3.5 w-36" />
            <Skeleton className="rounded-pill h-3 w-64" />
          </div>
        </div>
        <ul className={AGENT_GRID}>
          {Array.from({ length: count }, (_, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
            <AgentCardSkeleton key={index} />
          ))}
        </ul>
      </div>
    ))}
  </div>
);

export const TeamPage = ({
  dialog,
  dialogTeam,
}: {
  dialog: TeamPageDialog | undefined;
  /** `?team=<slug>`: the team "New agent" starts on. */
  dialogTeam: string | undefined;
}) => {
  const navigate = useNavigate();
  const peek = parsePeek(
    useSearch({
      strict: false,
      select: (search: Record<string, unknown>) => search.peek,
    })
  );
  const { orchestrators, isPending: teamsPending } = useOrchestrators();
  const { roles, isPending: rolesPending } = useAgentRoles();
  const canManage = useCanManageTeam();
  const { agents, byRole } = useWorkingNow();
  const { sessions } = useWorkspaceSessions();
  const { data: installed } = useQuery(installedSkillsQuery);
  const now = useNow();
  const [filter, setFilter] = useState("");
  const [workingOnly, setWorkingOnly] = useState(false);
  const query = useDeferredValue(filter.trim().toLowerCase());

  const lastWorked = useMemo(
    () => lastWorkedByRole(sessions, now),
    [sessions, now]
  );
  const skillCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const skill of installed ?? []) {
      for (const target of skill.targets) {
        if (target.kind === "role") {
          counts.set(target.id, (counts.get(target.id) ?? 0) + 1);
        }
      }
    }
    return counts;
  }, [installed]);
  const statuses = useMemo(() => {
    const map = new Map<string, AgentStatus>();
    for (const role of roles) {
      map.set(
        role._id,
        agentStatus(byRole.get(role._id), lastWorked.get(role._id))
      );
    }
    return map;
  }, [byRole, lastWorked, roles]);
  const workingByTeam = useMemo(() => {
    const counts = new Map<string, number>();
    for (const agent of agents) {
      counts.set(
        agent.orchestratorId,
        (counts.get(agent.orchestratorId) ?? 0) + 1
      );
    }
    return counts;
  }, [agents]);

  const groups = useMemo(
    () =>
      groupByTeam(orchestrators, roles).flatMap((group) => {
        const teamHit =
          query !== "" && matches(query, group.team.name, group.team.charter);
        const shown = group.roles.filter(
          (role) =>
            (!workingOnly || statuses.get(role._id)?.working === true) &&
            (query === "" ||
              teamHit ||
              matches(query, role.name, role.purpose, role.instructions))
        );
        const filtering = query !== "" || workingOnly;
        const teamWorking = (workingByTeam.get(group.team._id) ?? 0) > 0;
        const keepEmpty =
          !filtering || (workingOnly && teamWorking && query === "") || teamHit;
        if (shown.length === 0 && !keepEmpty) {
          return [];
        }
        return [{ ...group, roles: shown }];
      }),
    [orchestrators, query, roles, statuses, workingByTeam, workingOnly]
  );

  // `?new=team` / `?new=agent[&team=<slug>]` (old Settings links, bookmarks)
  // open the app-wide create dialogs (<TeamCreateHost>), then leave the URL.
  useEffect(() => {
    if (!dialog) {
      return;
    }
    if (dialog === "team") {
      openNewTeam();
    } else {
      openNewAgent(dialogTeam);
    }
    navigate({
      to: ".",
      search: ((prev: Record<string, unknown>) => ({
        ...prev,
        new: undefined,
        team: undefined,
      })) as never,
      replace: true,
      resetScroll: false,
    }).catch(() => undefined);
  }, [dialog, dialogTeam, navigate]);
  const newTeam = useCallback(() => openNewTeam(), []);
  const newAgent = useCallback(() => openNewAgent(), []);
  const typeFilter = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setFilter(event.target.value),
    []
  );
  const clearFilters = useCallback(() => {
    setFilter("");
    setWorkingOnly(false);
  }, []);

  const pending = teamsPending || rolesPending;
  const workingCount = new Set(
    agents.filter((agent) => agent.kind === "worker").map((a) => a.roleId)
  ).size;
  const subtitle = pending
    ? "Your AI teams and the agents on them."
    : `${orchestrators.length === 1 ? "1 team" : `${orchestrators.length} teams`} · ${roles.length === 1 ? "1 agent" : `${roles.length} agents`}${workingCount > 0 ? ` · ${workingCount} working now` : ""}`;

  let body = <TeamSkeleton />;
  if (!pending && groups.length === 0) {
    body = (
      <EmptyState
        description={
          workingOnly
            ? "Nobody is working right now."
            : `No agent or team matches “${filter.trim()}”.`
        }
        icon={Search01Icon}
        title="Nothing here"
      >
        <Button onClick={clearFilters} size="sm" variant="secondary">
          Clear filters
        </Button>
      </EmptyState>
    );
  } else if (!pending) {
    body = (
      <div>
        {query === "" && !workingOnly ? <OrgChart peek={peek} /> : null}
        {groups.map((group) => (
          <TeamSection
            canManage={canManage}
            key={group.team._id}
            peek={peek}
            roles={group.roles}
            skillCounts={skillCounts}
            statuses={statuses}
            team={group.team}
            workingCount={workingByTeam.get(group.team._id) ?? 0}
          />
        ))}
      </div>
    );
  }

  return (
    <AppPage
      actions={
        canManage ? (
          <>
            <Button onClick={newAgent} variant="secondary">
              <Icon icon={Add01Icon} />
              New agent
            </Button>
            <Button onClick={newTeam}>
              <Icon icon={Add01Icon} />
              New team
            </Button>
          </>
        ) : null
      }
      subtitle={subtitle}
      title="Team"
    >
      <TeamLimitAlerts />
      <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="relative w-[min(320px,100%)]">
          <Icon
            aria-hidden="true"
            className="text-fg-3 pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
            icon={Search01Icon}
          />
          <Input
            aria-label="Filter agents and teams"
            className="pl-8"
            onChange={typeFilter}
            placeholder="Filter agents and teams"
            type="search"
            value={filter}
          />
        </div>
        <div className="flex items-center gap-2">
          <Switch
            checked={workingOnly}
            id="team-working-now"
            onCheckedChange={setWorkingOnly}
          />
          <label
            className="text-fg-2 cursor-pointer text-sm"
            htmlFor="team-working-now"
          >
            Working now
          </label>
        </div>
        <p className="text-fg-3 ml-auto hidden text-xs md:block">
          Click an agent to see and change it here.
        </p>
      </div>
      {body}
    </AppPage>
  );
};
