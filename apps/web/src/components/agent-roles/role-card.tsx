import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import {
  harnessName,
  IntegrationList,
  MachineChip,
  modelName,
  PermissionBadge,
} from "#/components/agent-roles/role-parts.tsx";
import { HarnessPill } from "#/components/entity-avatars.tsx";
import type { WorkingAgent } from "#/components/teammates/teammate-data.ts";
import { WorkingLine } from "#/components/teammates/working-line.tsx";
import { formatUsd } from "#/components/thread/thread-parts.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { AgentRoleView } from "#/lib/team-types.ts";
import { roleIntegrations } from "#/lib/team-types.ts";

const MAX_STAGGER = 8;
const STAGGER_MS = 30;

/** The role's most recent run in any thread. */
export interface RoleLastRun {
  ago: string;
  threadKey: string;
}

/** The role's tools this app offers (desktop: no GitHub). */
const shownIntegrations = (role: AgentRoleView): string[] =>
  role.integrationIds.filter((key) =>
    roleIntegrations.some((shown) => shown === key)
  );

const lastRunLabel = (lastRun: RoleLastRun | undefined): string =>
  lastRun
    ? `Idle · last run ${lastRun.ago} · ${lastRun.threadKey}`
    : "Idle · no runs yet";

const budgetLabel = (role: AgentRoleView): string =>
  role.budgetPerSessionUsd > 0
    ? `Up to ${formatUsd(role.budgetPerSessionUsd)} / session`
    : "No cap";

/**
 * Desktop list row (DESIGN.md list rows): avatar, name and purpose, model,
 * permission and status in one dense line, inside a bordered list.
 */
export const RoleRow = ({
  role,
  lastRun,
  working,
}: {
  lastRun?: RoleLastRun;
  role: AgentRoleView;
  working?: readonly WorkingAgent[];
}) => {
  const isWorking = working !== undefined && working.length > 0;
  return (
    <li>
      <Link
        className={cn(
          "flex items-center gap-3 px-3.5 py-2.5 transition-colors outline-none",
          "hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
        )}
        params={{ roleSlug: role.slug }}
        to="/agents/$roleSlug"
      >
        <RoleAvatar
          role={role}
          size={28}
          state={isWorking ? "working" : undefined}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{role.name}</p>
          <p className="text-fg-3 truncate text-xs">
            {role.purpose || "No purpose yet"}
          </p>
        </div>
        <span className="text-fg-2 w-40 shrink-0 truncate text-xs max-md:hidden">
          {harnessName(role.harnessId)} ·{" "}
          {modelName(role.harnessId, role.modelId)}
        </span>
        <span className="w-32 shrink-0 max-sm:hidden">
          <PermissionBadge permission={role.permission} />
        </span>
        <span className="text-fg-3 w-44 shrink-0 truncate text-right text-xs max-lg:hidden">
          {isWorking ? <WorkingLine agents={working} /> : lastRunLabel(lastRun)}
        </span>
      </Link>
    </li>
  );
};

/** DESIGN.md 5.6 project card, as a link to the role's teammate page. */
export const RoleCard = ({
  role,
  index,
  lastRun,
  working,
}: {
  index: number;
  lastRun?: RoleLastRun;
  role: AgentRoleView;
  /** The role's agents working right now (teamActivity.workingNow). */
  working?: readonly WorkingAgent[];
}) => (
  <Link
    className={cn(
      "group bg-card animate-rise-in flex flex-col gap-3 rounded-xl border p-3.5 transition-[border-color,box-shadow,transform] duration-200 outline-none",
      "hover:border-border-strong hover:-translate-y-0.5 hover:shadow-[0_4px_12px_-6px_rgba(0,0,0,.1)]",
      "focus-visible:border-ring focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
    )}
    params={{ roleSlug: role.slug }}
    style={{ animationDelay: `${Math.min(index, MAX_STAGGER) * STAGGER_MS}ms` }}
    to="/agents/$roleSlug"
  >
    <div className="flex items-start gap-3">
      <RoleAvatar
        role={role}
        state={working && working.length > 0 ? "working" : undefined}
      />
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-base font-semibold">{role.name}</h3>
        <p className="text-fg-3 truncate text-xs">
          {modelName(role.harnessId, role.modelId)}
        </p>
      </div>
      <PermissionBadge permission={role.permission} />
    </div>
    <p className="text-fg-2 line-clamp-2 min-h-[2lh] text-sm">{role.purpose}</p>
    <div className="flex flex-wrap items-center gap-2">
      <HarnessPill name={harnessName(role.harnessId)} />
      {IS_DESKTOP ? null : <MachineChip size={role.containerSize} />}
      <span className="ml-auto">
        <IntegrationList integrationIds={shownIntegrations(role)} />
      </span>
    </div>
    <div className="border-divider text-fg-3 mt-auto flex gap-2.5 border-t pt-2.5 text-xs">
      {working && working.length > 0 ? (
        <WorkingLine agents={working} />
      ) : (
        <span className="truncate">{lastRunLabel(lastRun)}</span>
      )}
      <span className="ml-auto tabular-nums">{budgetLabel(role)}</span>
    </div>
  </Link>
);

/** Placeholder with the card's real height while roles load. */
export const RoleCardSkeleton = () => (
  <div
    aria-hidden="true"
    className="bg-card flex flex-col gap-3 rounded-xl border p-3.5"
  >
    <div className="flex items-start gap-3">
      <Skeleton className="size-9 rounded-xl" />
      <div className="flex flex-1 flex-col gap-1.5 pt-0.5">
        <Skeleton className="rounded-pill h-3.5 w-32" />
        <Skeleton className="rounded-pill h-3 w-24" />
      </div>
    </div>
    <div className="flex flex-col gap-1.5">
      <Skeleton className="rounded-pill h-3 w-full" />
      <Skeleton className="rounded-pill h-3 w-2/3" />
    </div>
    <Skeleton className="rounded-pill h-5 w-28" />
    <div className="border-divider mt-auto border-t pt-2.5">
      <Skeleton className="rounded-pill h-3 w-36" />
    </div>
  </div>
);
