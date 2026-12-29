import { Add01Icon, MessageMultiple01Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import type { AgentStatus } from "#/components/team/agent-card.tsx";
import {
  AGENT_GRID,
  AgentCard,
  usePeekOnSpace,
} from "#/components/team/agent-card.tsx";
import { PeekLink } from "#/components/team/peek/peek-link.tsx";
import { hueStyle, teamHue } from "#/components/team/team-hue.ts";
import { NewAgentButton } from "#/components/team-create/new-agent-button.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { PeekTarget } from "#/lib/peek.ts";
import { samePeek } from "#/lib/peek.ts";
import type { AgentRoleView, OrchestratorView } from "#/lib/team-types.ts";
import { useCan } from "#/lib/workspace.ts";

// One team on the Team page: a header for its lead (avatar on its team
// colour, name, what it owns in one line, live status, Chat and Add agent)
// over a grid of its agents' cards (1 to 4 across, by the section's width). The header peeks the team; a card peeks the agent.

/** The first line of what a team owns. */
const ownsLine = (team: OrchestratorView): string => {
  const first = team.charter.trim().split("\n")[0]?.trim() ?? "";
  if (first) {
    return first;
  }
  return team.isLead
    ? "Takes every task first and hands parts to the right team."
    : "Say what this team takes care of.";
};

export const TeamSection = ({
  canManage,
  peek,
  roles,
  skillCounts,
  statuses,
  team,
  workingCount,
}: {
  canManage: boolean;
  peek: PeekTarget | null;
  roles: readonly AgentRoleView[];
  skillCounts: ReadonlyMap<string, number>;
  statuses: ReadonlyMap<string, AgentStatus>;
  team: OrchestratorView;
  /** Its own lead or agents working right now. */
  workingCount: number;
}) => {
  const canCreate = useCan("thread:create");
  const target: PeekTarget = { kind: "team", slug: team.slug };
  const onKeyDown = usePeekOnSpace(target);
  const headingId = `team-${team.slug}`;
  const peeked = samePeek(peek, target);
  const hue = teamHue(team);
  return (
    <section
      aria-labelledby={headingId}
      className="@container mb-10 last:mb-0"
      style={hueStyle(hue)}
    >
      <div
        className={cn(
          "group/team hover:bg-surface-2 relative -mx-2.5 mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-2.5 py-2 transition-colors",
          peeked && "bg-surface-2"
        )}
      >
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--c)_15%,var(--background))]">
          <OrchestratorAvatar
            icon={team.icon}
            isLead={team.isLead}
            mark={team.mark}
            name={team.name}
            size={30}
            state={workingCount > 0 ? "working" : undefined}
          />
        </span>
        <div className="min-w-0 flex-1 basis-[240px]">
          <h2
            className="text-md flex flex-wrap items-center gap-2 font-semibold tracking-[-0.01em]"
            id={headingId}
          >
            <PeekLink
              className="outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:shadow-[0_0_0_2px_var(--ring)]"
              onKeyDown={onKeyDown}
              peek={target}
            >
              {team.name}
            </PeekLink>
            {team.isLead ? (
              <span className="text-fg-3 text-sm font-normal">
                · runs every task
              </span>
            ) : null}
            {team.status === "paused" ? (
              <Badge variant="amber">Paused</Badge>
            ) : null}
            <span className="text-fg-3 text-xs font-normal tabular-nums">
              {roles.length === 1 ? "1 agent" : `${roles.length} agents`}
            </span>
            {workingCount > 0 ? (
              <span className="text-fg-2 inline-flex items-center gap-1.5 text-xs font-normal">
                <span
                  aria-hidden="true"
                  className="bg-st-progress size-1.5 rounded-full motion-safe:animate-pulse"
                />
                {workingCount} working
              </span>
            ) : null}
          </h2>
          <p className="text-fg-2 truncate text-sm">{ownsLine(team)}</p>
        </div>
        <div className="relative z-[1] flex items-center gap-1">
          {canCreate ? (
            <Button asChild size="sm" variant="ghost">
              <Link
                search={{ with: `orchestrator:${team.slug}` }}
                to="/dashboard"
              >
                <Icon icon={MessageMultiple01Icon} />
                Chat
              </Link>
            </Button>
          ) : null}
          {canManage ? (
            <NewAgentButton size="sm" teamSlug={team.slug} variant="ghost">
              <Icon icon={Add01Icon} />
              Add agent
            </NewAgentButton>
          ) : null}
        </div>
      </div>
      {roles.length === 0 ? (
        <p className="text-fg-3 rounded-xl border border-dashed px-3.5 py-3 text-sm">
          No agents yet: {team.name} does the work itself until you add one.
        </p>
      ) : (
        <ul className={AGENT_GRID}>
          {roles.map((role) => (
            <AgentCard
              hue={hue}
              key={role._id}
              peeked={samePeek(peek, { kind: "role", slug: role.slug })}
              role={role}
              skillCount={skillCounts.get(role._id) ?? 0}
              status={
                statuses.get(role._id) ?? {
                  working: false,
                  line: "Never used yet",
                }
              }
              teamName={team.name}
            />
          ))}
        </ul>
      )}
    </section>
  );
};
