import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { PlusIcon } from "lucide-react";
import { LogoTile } from "#/components/brand/logo.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import {
  LeadBadge,
  OrchestratorStatusBadge,
  RoleStack,
} from "#/components/orchestrator/orchestrator-parts.tsx";
import type { AgentRole } from "#/lib/mock-agent-roles.ts";
import { autonomyInfo } from "#/lib/mock-orchestrator.ts";
import type { Orchestrator } from "#/lib/mock-orchestrators.ts";
import { weekStat } from "#/lib/mock-orchestrators.ts";

const MAX_SCOPE = 3;
const MAX_STAGGER = 8;
const STAGGER_MS = 30;

const CARD =
  "group bg-card animate-rise-in rounded-xl border transition-[border-color,box-shadow,transform] duration-200 outline-none hover:border-border-strong hover:-translate-y-0.5 hover:shadow-[0_4px_12px_-6px_rgba(0,0,0,.1)] focus-visible:border-ring focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]";

const teamOf = (orchestrator: Orchestrator, roles: AgentRole[]) =>
  roles.filter((role) => role.orchestratorId === orchestrator.id);

/** Pinned, full-width card for the lead orchestrator. */
export const LeadCard = ({
  lead,
  roles,
  specialists,
}: {
  lead: Orchestrator;
  roles: AgentRole[];
  specialists: Orchestrator[];
}) => {
  const delegates = specialists.filter((item) =>
    lead.delegatesTo?.includes(item.id)
  );
  return (
    <Link
      className={cn(CARD, "flex flex-col gap-3.5 p-3.5")}
      params={{ orchestratorId: lead.slug }}
      to="/orchestrators/$orchestratorId"
    >
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-[300px] items-center gap-3">
          <LogoTile size={36} />
          <div className="min-w-0">
            <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
              {lead.name}
              <LeadBadge />
              <OrchestratorStatusBadge status={lead.status} />
            </h2>
            <p className="text-fg-2 text-sm">
              Always on every thread. Triages signals, delegates, reviews what
              specialists send back and owns the final merge.
            </p>
          </div>
        </div>
        <dl className="grid grid-cols-4 gap-x-6 gap-y-2 max-sm:grid-cols-2">
          {lead.weekStats.map((stat) => (
            <div key={stat.label}>
              <dt className="text-fg-3 text-xs whitespace-nowrap">
                {stat.label}
              </dt>
              <dd className="text-base font-semibold tabular-nums">
                {stat.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="border-divider text-fg-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-t pt-2.5 text-xs">
        <span className="inline-flex items-center gap-2">
          Team
          <RoleStack roles={teamOf(lead, roles)} />
        </span>
        <span className="inline-flex items-center gap-2">
          Hands off to
          {delegates.length > 0 ? (
            <span className="inline-flex items-center gap-1.5">
              {delegates.map((item) => (
                <span
                  className="text-fg-2 inline-flex items-center gap-1"
                  key={item.id}
                >
                  <OrchestratorAvatar orchestratorId={item.id} size={16} />
                  {item.name}
                </span>
              ))}
            </span>
          ) : (
            <span className="text-fg-2">No specialists</span>
          )}
        </span>
        <span className="ml-auto tabular-nums max-sm:ml-0">
          {autonomyInfo[lead.autonomy].label}
        </span>
      </div>
    </Link>
  );
};

const ScopeChips = ({ scope }: { scope: string[] }) => {
  const shown = scope.slice(0, MAX_SCOPE);
  const extra = scope.length - shown.length;
  return (
    <ul aria-label="Scope" className="flex flex-wrap gap-1">
      {shown.map((tag) => (
        <li
          className="rounded-pill bg-background text-fg-2 inline-flex h-5 items-center border px-[7px] text-xs"
          key={tag}
        >
          {tag}
        </li>
      ))}
      {extra > 0 ? (
        <li className="text-fg-3 inline-flex h-5 items-center px-1 text-xs tabular-nums">
          +{extra}
        </li>
      ) : null}
    </ul>
  );
};

/** DESIGN.md 5.6 project card for a specialist orchestrator. */
export const SpecialistCard = ({
  orchestrator,
  roles,
  index,
}: {
  index: number;
  orchestrator: Orchestrator;
  roles: AgentRole[];
}) => {
  const handOffs = Number(weekStat(orchestrator, "Hand-offs"));
  return (
    <Link
      className={cn(CARD, "flex flex-col gap-3 p-3.5")}
      params={{ orchestratorId: orchestrator.slug }}
      style={{
        animationDelay: `${Math.min(index, MAX_STAGGER) * STAGGER_MS}ms`,
      }}
      to="/orchestrators/$orchestratorId"
    >
      <div className="flex items-start gap-3">
        <OrchestratorAvatar
          className={cn(orchestrator.status === "paused" && "opacity-60")}
          corner
          orchestratorId={orchestrator.id}
          size={36}
        />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-semibold">
            {orchestrator.name}
          </h3>
          <p className="text-fg-3 truncate text-xs">Reports to Handoff</p>
        </div>
        <OrchestratorStatusBadge status={orchestrator.status} />
      </div>
      <p className="text-fg-2 line-clamp-2 min-h-[2lh] text-sm">
        {orchestrator.charter || "No charter yet."}
      </p>
      <ScopeChips scope={orchestrator.scope} />
      <div className="border-divider text-fg-3 mt-auto flex items-center gap-2.5 border-t pt-2.5 text-xs">
        <RoleStack roles={teamOf(orchestrator, roles)} />
        <span className="truncate">
          {autonomyInfo[orchestrator.autonomy].label}
        </span>
        <span className="ml-auto whitespace-nowrap tabular-nums">
          {handOffs} {handOffs === 1 ? "hand-off" : "hand-offs"} this week
        </span>
      </div>
    </Link>
  );
};

/** Dashed tile at the end of the grid that opens the create sheet. */
export const NewOrchestratorCard = ({ index }: { index: number }) => (
  <Link
    className="border-border-strong text-fg-2 hover:bg-surface-2 hover:text-foreground animate-rise-in flex min-h-[188px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed p-3.5 text-sm transition-colors outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
    resetScroll={false}
    search={{ new: true }}
    style={{ animationDelay: `${Math.min(index, MAX_STAGGER) * STAGGER_MS}ms` }}
    to="/orchestrators"
  >
    <PlusIcon aria-hidden="true" className="text-fg-4 size-[18px]" />
    <span className="font-medium">New orchestrator</span>
    <span className="text-fg-3 max-w-[220px] text-center text-xs">
      Give a kind of work its own charter, budget and team.
    </span>
  </Link>
);
