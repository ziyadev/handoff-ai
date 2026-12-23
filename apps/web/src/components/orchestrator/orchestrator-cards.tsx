import {
  orchestratorDefaultMode,
  PERMISSION_MODE_INFO,
} from "@handoff/backend/convex/threadPermissions";
import { Add01Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import {
  LeadBadge,
  OrchestratorStatusBadge,
  RoleStack,
} from "#/components/orchestrator/orchestrator-parts.tsx";
import type { WorkingAgent } from "#/components/teammates/teammate-data.ts";
import { WorkingLine } from "#/components/teammates/working-line.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { AgentRoleView, OrchestratorView } from "#/lib/team-types.ts";

const MAX_SCOPE = 3;
const MAX_STAGGER = 8;
const STAGGER_MS = 30;

const CARD =
  "group bg-card animate-rise-in rounded-xl border transition-[border-color,box-shadow,transform] duration-200 outline-none hover:border-border-strong hover:-translate-y-0.5 hover:shadow-[0_4px_12px_-6px_rgba(0,0,0,.1)] focus-visible:border-ring focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]";

const teamOf = (orchestrator: OrchestratorView, roles: AgentRoleView[]) =>
  roles.filter((role) => role.orchestratorId === orchestrator._id);

/** Pinned, full-width card for the lead orchestrator. */
export const LeadCard = ({
  lead,
  roles,
  specialists,
  working,
}: {
  lead: OrchestratorView;
  roles: AgentRoleView[];
  specialists: OrchestratorView[];
  /** The lead's agent rows working right now (teamActivity.workingNow). */
  working?: readonly WorkingAgent[];
}) => {
  const delegates = specialists.filter((item) => item.acceptsHandoffs);
  return (
    <Link
      className={cn(CARD, "flex flex-col gap-3.5 p-3.5")}
      params={{ orchestratorId: lead.slug }}
      to="/orchestrators/$orchestratorId"
    >
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-[300px] items-center gap-3">
          <OrchestratorAvatar isLead size={36} />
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
        <WorkingLine agents={working} className="text-xs" />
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
                  key={item._id}
                >
                  <OrchestratorAvatar
                    icon={item.icon}
                    isLead={item.isLead}
                    mark={item.mark}
                    name={item.name}
                    size={16}
                  />
                  {item.name}
                </span>
              ))}
            </span>
          ) : (
            <span className="text-fg-2">No specialists</span>
          )}
        </span>
        <span className="ml-auto tabular-nums max-sm:ml-0">
          {PERMISSION_MODE_INFO[orchestratorDefaultMode(lead)].label}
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
  working,
}: {
  index: number;
  orchestrator: OrchestratorView;
  roles: AgentRoleView[];
  /** Its agent rows working right now (teamActivity.workingNow). */
  working?: readonly WorkingAgent[];
}) => (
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
        icon={orchestrator.icon}
        isLead={false}
        mark={orchestrator.mark}
        name={orchestrator.name}
        size={36}
      />
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-base font-semibold">
          {orchestrator.name}
        </h3>
        <p className="text-fg-3 truncate text-xs">
          {orchestrator.acceptsHandoffs
            ? "Reports to Handoff"
            : "Not taking hand-offs"}
        </p>
      </div>
      <OrchestratorStatusBadge status={orchestrator.status} />
    </div>
    <p className="text-fg-2 line-clamp-2 min-h-[2lh] text-sm">
      {orchestrator.charter || "No charter yet."}
    </p>
    <ScopeChips scope={orchestrator.scope} />
    <div className="border-divider text-fg-3 mt-auto flex items-center gap-2.5 border-t pt-2.5 text-xs">
      <RoleStack roles={teamOf(orchestrator, roles)} />
      <WorkingLine agents={working} className="ml-auto" />
    </div>
  </Link>
);

/** Dashed tile at the end of the grid that opens the create sheet. */
export const NewOrchestratorCard = ({ index }: { index: number }) => (
  <Link
    className="border-border-strong text-fg-2 hover:bg-surface-2 hover:text-foreground animate-rise-in flex min-h-[188px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed p-3.5 text-sm transition-colors outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
    resetScroll={false}
    search={{ new: true }}
    style={{ animationDelay: `${Math.min(index, MAX_STAGGER) * STAGGER_MS}ms` }}
    to="/settings/orchestrators"
  >
    <Icon
      aria-hidden="true"
      className="text-fg-4 size-[18px]"
      icon={Add01Icon}
    />
    <span className="font-medium">New orchestrator</span>
    <span className="text-fg-3 max-w-[220px] text-center text-xs">
      Give a kind of work its own charter, budget and team.
    </span>
  </Link>
);

/** Lead card + specialist grid placeholders while the team loads. */
export const OrchestratorCardsSkeleton = () => (
  <div aria-hidden="true">
    <Skeleton className="rounded-pill mb-2.5 h-2.5 w-12" />
    <Skeleton className="mb-7 h-[112px] w-full rounded-xl" />
    <Skeleton className="rounded-pill mb-2.5 h-2.5 w-20" />
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(280px,100%),1fr))] gap-3">
      <Skeleton className="h-[188px] rounded-xl" />
      <Skeleton className="h-[188px] rounded-xl" />
      <Skeleton className="h-[188px] rounded-xl" />
    </div>
  </div>
);
