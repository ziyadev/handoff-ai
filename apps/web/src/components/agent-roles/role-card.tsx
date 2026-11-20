import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  IntegrationList,
  modelName,
  PermissionBadge,
  RoleAvatar,
} from "#/components/agent-roles/role-parts.tsx";
import { HarnessPill } from "#/components/entity-avatars.tsx";
import { formatUsd } from "#/components/thread/thread-parts.tsx";
import type { AgentRole } from "#/lib/mock-agent-roles.ts";

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div className="flex min-w-0 flex-col gap-0.5">
    <dt className="text-fg-3 truncate text-xs">{label}</dt>
    <dd className="text-base font-semibold tabular-nums">{value}</dd>
  </div>
);

/** DESIGN.md 5.6 project card, as a link that opens the role sheet. */
export const RoleCard = ({
  role,
  index,
}: {
  index: number;
  role: AgentRole;
}) => (
  <Link
    className={cn(
      "group bg-card animate-rise-in flex flex-col gap-3 rounded-xl border p-3.5 transition-[border-color,box-shadow,transform] duration-200 outline-none",
      "hover:border-border-strong hover:-translate-y-0.5 hover:shadow-[0_4px_12px_-6px_rgba(0,0,0,.1)]",
      "focus-visible:border-ring focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
    )}
    resetScroll={false}
    search={{ role: role.id }}
    style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}
    to="/agents"
  >
    <div className="flex items-start gap-3">
      <RoleAvatar role={role} />
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-base font-semibold">{role.name}</h3>
        <p className="text-fg-3 truncate text-xs">
          {modelName(role.harness, role.modelId)}
        </p>
      </div>
      <PermissionBadge permission={role.permission} />
    </div>
    <p className="text-fg-2 line-clamp-2 min-h-[2lh] text-sm">{role.purpose}</p>
    <div className="flex flex-wrap items-center gap-2">
      <HarnessPill name={role.harness} />
      <span className="ml-auto">
        <IntegrationList integrations={role.integrations} />
      </span>
    </div>
    <dl className="border-divider mt-auto grid grid-cols-3 gap-2 border-t pt-2.5">
      <Stat label="Sessions / wk" value={String(role.stats.sessionsThisWeek)} />
      <Stat
        label="Success"
        value={
          role.stats.sessionsThisWeek > 0 ? `${role.stats.successRate}%` : "—"
        }
      />
      <Stat
        label="Avg cost"
        value={
          role.stats.sessionsThisWeek > 0 ? formatUsd(role.stats.avgCost) : "—"
        }
      />
    </dl>
  </Link>
);
