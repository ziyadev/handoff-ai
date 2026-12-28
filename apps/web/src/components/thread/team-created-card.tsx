import { ArrowRight01Icon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { PeekLink } from "#/components/team/peek/peek-link.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { TeamCard } from "#/lib/thread-types.ts";

// The result of an approved role proposal: the team and the agents it now
// has, so a person sees what got built. Each agent opens its peek; "Open
// team" opens the team's. DESIGN.md: a bordered card, no shadow.

const FOCUS_RING = "outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]";

const headingOf = (team: TeamCard): string => {
  const count = team.agents.length;
  if (team.isNew) {
    return `${team.name} team created`;
  }
  return count === 1
    ? `${team.agents[0]?.name ?? "1 agent"} joined the ${team.name} team`
    : `${count} agents joined the ${team.name} team`;
};

export const TeamCreatedCard = ({ team }: { team: TeamCard }) => (
  <section
    aria-label={headingOf(team)}
    className="border-border bg-card flex flex-col gap-2.5 rounded-lg border p-3"
  >
    <header className="flex items-center gap-2">
      <Icon
        aria-hidden="true"
        className="text-fg-3 size-4 shrink-0"
        icon={UserGroupIcon}
      />
      <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">
        {headingOf(team)}
      </h3>
      <PeekLink
        className={`text-fg-2 hover:text-foreground inline-flex shrink-0 items-center gap-1 rounded-sm text-xs font-medium transition-colors ${FOCUS_RING}`}
        peek={{ kind: "team", slug: team.slug }}
      >
        Open team
        <Icon aria-hidden="true" className="size-3" icon={ArrowRight01Icon} />
      </PeekLink>
    </header>
    <ul aria-label="Agents" className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
      {team.agents.map((agent) => (
        <li key={agent.slug}>
          <PeekLink
            className={`border-border hover:bg-accent flex min-w-0 items-start gap-2.5 rounded-md border px-2.5 py-2 transition-colors ${FOCUS_RING}`}
            peek={{ kind: "role", slug: agent.slug }}
          >
            <RoleAvatar role={{ name: agent.name }} size="md" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">
                {agent.name}
              </span>
              {agent.purpose ? (
                <span className="text-fg-2 line-clamp-2 block text-xs leading-[1.5]">
                  {agent.purpose}
                </span>
              ) : null}
            </span>
          </PeekLink>
        </li>
      ))}
    </ul>
  </section>
);
