import { Pulse01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { ThreadKey } from "#/components/home/card-parts.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import type { WorkingAgent } from "#/components/teammates/teammate-data.ts";
import { plural } from "#/components/teammates/teammate-data.ts";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { markStateOf } from "#/lib/agent-marks.ts";
import { agentRolesQuery, orchestratorsQuery } from "#/lib/team.ts";
import type { AgentRoleView, OrchestratorView } from "#/lib/team-types.ts";
import type { LiveState } from "#/lib/thread-types.ts";
import type { LiveRow } from "#/lib/threads.ts";
import { threadParam, workspaceLiveQuery } from "#/lib/threads.ts";

// "Working now" popover (DESIGN.md 5.12 popover, 8.6 run activity list):
// every agent working right now, with its live step and thread. Opened from
// the sidebar's Working now entry; it is not a per-agent sidebar list.

const MAX_ROWS = 12;
const EMPTY_LIVE: LiveRow[] = [];
const EMPTY_ORCHESTRATORS: OrchestratorView[] = [];
const EMPTY_ROLES: AgentRoleView[] = [];

const AgentGlyph = ({
  agent,
  live,
  orchestrators,
  roles,
}: {
  agent: WorkingAgent;
  live: LiveState | undefined;
  orchestrators: ReadonlyMap<string, OrchestratorView>;
  roles: ReadonlyMap<string, AgentRoleView>;
}) => {
  const state = markStateOf({
    activity: agent.activity,
    live,
    status: "working",
  });
  const role = agent.roleId ? roles.get(agent.roleId) : undefined;
  if (agent.kind === "worker" && role) {
    return <RoleAvatar role={role} size={20} state={state} />;
  }
  const orchestrator = orchestrators.get(agent.orchestratorId);
  return (
    <OrchestratorAvatar
      icon={orchestrator?.icon}
      isLead={orchestrator?.isLead}
      mark={orchestrator?.mark}
      name={agent.name}
      size={20}
      state={state}
    />
  );
};

export const WorkingNowList = ({
  agents,
  threadCount,
  onNavigate,
}: {
  agents: readonly WorkingAgent[];
  onNavigate: () => void;
  threadCount: number;
}) => {
  const { data: liveRows = EMPTY_LIVE } = useQuery(workspaceLiveQuery);
  const { data: orchestratorList = EMPTY_ORCHESTRATORS } =
    useQuery(orchestratorsQuery);
  const { data: roleList = EMPTY_ROLES } = useQuery(agentRolesQuery);
  const orchestrators = useMemo(
    () => new Map(orchestratorList.map((item) => [item._id, item])),
    [orchestratorList]
  );
  const roles = useMemo(
    () => new Map(roleList.map((item) => [item._id, item])),
    [roleList]
  );
  const live = useMemo(
    () =>
      new Map(
        liveRows.map((row) => [`${row.threadId}:${row.agentKey}`, row.live])
      ),
    [liveRows]
  );
  const shown = agents.slice(0, MAX_ROWS);
  const hidden = agents.length - shown.length;

  return (
    <div className="flex flex-col">
      <div className="flex items-baseline gap-2 px-2 pt-2 pb-1.5">
        <h2 className="text-base font-semibold">Working now</h2>
        <span className="text-fg-3 text-xs tabular-nums">
          {plural(agents.length, "agent")} · {plural(threadCount, "thread")}
        </span>
      </div>
      {agents.length === 0 ? (
        <div className="flex flex-col items-center gap-1.5 px-4 py-6 text-center">
          <Icon
            aria-hidden="true"
            className="text-fg-4 size-[24px]"
            icon={Pulse01Icon}
          />
          <p className="text-md font-semibold">Everyone is idle</p>
          <p className="text-fg-2 max-w-[240px] text-sm">
            Agents show up here while they work on a thread.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col">
          {shown.map((agent) => {
            const step = live.get(`${agent.threadId}:${agent.agentKey}`);
            return (
              <li key={`${agent.threadId}:${agent.agentKey}`}>
                <ThreadLink
                  className="hover:bg-surface-2 focus-visible:bg-surface-2 flex items-start gap-[9px] rounded-md px-2 py-1.5 outline-none"
                  onClick={onNavigate}
                  threadId={threadParam(agent.threadKey)}
                >
                  <span className="mt-px shrink-0">
                    <AgentGlyph
                      agent={agent}
                      live={step}
                      orchestrators={orchestrators}
                      roles={roles}
                    />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="flex min-w-0 items-center gap-1.5 text-sm">
                      <span className="truncate font-medium">{agent.name}</span>
                      <span className="text-fg-3 min-w-0 truncate">
                        {step?.label ?? agent.activity ?? "Working"}
                      </span>
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <ThreadKey value={agent.threadKey} />
                      <span className="text-fg-2 min-w-0 truncate text-xs">
                        {agent.threadTitle}
                      </span>
                    </span>
                  </span>
                </ThreadLink>
              </li>
            );
          })}
        </ul>
      )}
      <div className="border-divider -mx-1 mt-1 flex items-center gap-1 border-t px-1 pt-1">
        {hidden > 0 ? (
          <span className="text-fg-3 px-2 text-xs tabular-nums">
            +{hidden} more
          </span>
        ) : null}
        <Link
          className="text-fg-2 hover:bg-surface-2 hover:text-foreground ml-auto flex h-7.5 items-center rounded-md px-2 text-sm"
          onClick={onNavigate}
          to="/settings/orchestrators"
        >
          Orchestrators
        </Link>
        <Link
          className="text-fg-2 hover:bg-surface-2 hover:text-foreground flex h-7.5 items-center rounded-md px-2 text-sm"
          onClick={onNavigate}
          to="/settings/agent-roles"
        >
          Agent roles
        </Link>
      </div>
    </div>
  );
};
