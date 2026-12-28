import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import type { FunctionReturnType } from "convex/server";
import { useCallback, useMemo, useState } from "react";
import { WorkerAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { PeekLink } from "#/components/team/peek/peek-link.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { PeekTarget } from "#/lib/peek.ts";
import { samePeek } from "#/lib/peek.ts";

// The org chart (orgChart.get): a business manager over its departments,
// each over its own teams and agents, as one collapsible tree with a live
// status per node (Working / Idle / Needs you). A name opens its peek, like
// everywhere else. Shown on the Team page once a workspace has a manager.

type TeamNode = FunctionReturnType<typeof api.orgChart.get>[number];
type LiveStatus = TeamNode["status"];

export const orgChartQuery = convexQuery(api.orgChart.get, {});

const STATUS_TEXT: Record<LiveStatus, string> = {
  working: "Working",
  idle: "Idle",
  "needs-you": "Needs you",
};

const STATUS_DOT: Record<LiveStatus, string> = {
  working: "bg-st-progress motion-safe:animate-pulse",
  idle: "bg-fg-4",
  "needs-you": "bg-brand",
};

const StatusPill = ({ status }: { status: LiveStatus }) => (
  <span
    className={cn(
      "inline-flex shrink-0 items-center gap-1.5 text-xs",
      status === "idle" ? "text-fg-3" : "text-fg-2"
    )}
  >
    <span
      aria-hidden="true"
      className={cn("size-1.5 rounded-full", STATUS_DOT[status])}
    />
    {STATUS_TEXT[status]}
  </span>
);

/** The first line of a team's charter. */
const firstLine = (text: string): string =>
  text.trim().split("\n")[0]?.trim() ?? "";

interface NodeProps {
  childrenOf: ReadonlyMap<string, TeamNode[]>;
  depth: number;
  node: TeamNode;
  peek: PeekTarget | null;
}

const RoleChips = ({
  node,
  peek,
}: {
  node: TeamNode;
  peek: PeekTarget | null;
}) => (
  <ul className="flex flex-wrap gap-1.5">
    {node.roles.map((role) => {
      const target: PeekTarget = { kind: "role", slug: role.slug };
      return (
        <li key={role.id}>
          <PeekLink
            className={cn(
              "hover:bg-surface-2 inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
              samePeek(peek, target) && "bg-surface-2"
            )}
            peek={target}
          >
            <WorkerAvatar name={role.name} roleId={role.id} size="xs" />
            <span className="text-fg-2 max-w-[160px] truncate">
              {role.name}
            </span>
            {role.status === "idle" ? null : (
              <span
                aria-label={STATUS_TEXT[role.status]}
                className={cn("size-1.5 rounded-full", STATUS_DOT[role.status])}
                role="img"
              />
            )}
          </PeekLink>
        </li>
      );
    })}
  </ul>
);

const OrgNode = ({ childrenOf, depth, node, peek }: NodeProps) => {
  const [open, setOpen] = useState(true);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  const kids = childrenOf.get(node.id) ?? [];
  const target: PeekTarget = { kind: "team", slug: node.slug };
  const hasBody = kids.length > 0 || node.roles.length > 0;
  const bodyId = `org-${node.slug}`;
  let label = "Team";
  if (node.manager) {
    label = "Manager";
  } else if (depth === 1) {
    label = "Department";
  }
  return (
    <li className="relative">
      <div
        className={cn(
          "hover:bg-surface-2 flex min-h-[var(--row-h)] items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors",
          samePeek(peek, target) && "bg-surface-2"
        )}
      >
        {hasBody ? (
          <button
            aria-controls={bodyId}
            aria-expanded={open}
            aria-label={open ? `Collapse ${node.name}` : `Expand ${node.name}`}
            className="text-fg-4 hover:text-foreground grid size-5 shrink-0 place-items-center rounded outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
            onClick={toggle}
            type="button"
          >
            <Icon
              className={cn(
                "size-3.5 transition-transform duration-150",
                !open && "-rotate-90"
              )}
              icon={ArrowDown01Icon}
            />
          </button>
        ) : (
          <span aria-hidden="true" className="size-5 shrink-0" />
        )}
        <OrchestratorAvatar
          icon={node.icon}
          isLead={node.isLead}
          mark={node.mark}
          name={node.name}
          size={depth === 0 ? 28 : 24}
          state={node.status === "working" ? "working" : undefined}
        />
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 items-center gap-2">
            <PeekLink
              className="truncate text-sm font-medium outline-none hover:underline focus-visible:shadow-[0_0_0_2px_var(--ring)]"
              peek={target}
            >
              {node.name}
            </PeekLink>
            <span className="text-fg-3 shrink-0 text-xs">{label}</span>
          </p>
          {firstLine(node.charter) ? (
            <p className="text-fg-3 truncate text-xs">
              {firstLine(node.charter)}
            </p>
          ) : null}
        </div>
        <StatusPill status={node.status} />
      </div>
      {open && hasBody ? (
        <div
          className="border-divider ml-[18px] flex flex-col gap-1 border-l pl-3"
          id={bodyId}
        >
          {node.roles.length > 0 ? (
            <div className="px-2 py-1.5">
              <RoleChips node={node} peek={peek} />
            </div>
          ) : null}
          {kids.length > 0 ? (
            <ul className="flex flex-col gap-0.5">
              {kids.map((kid) => (
                <OrgNode
                  childrenOf={childrenOf}
                  depth={depth + 1}
                  key={kid.id}
                  node={kid}
                  peek={peek}
                />
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {open && node.manager && node.departmentIdeas.length > 0 ? (
        <p className="text-fg-3 ml-[18px] border-l border-dashed py-1.5 pl-5 text-xs">
          Adds when needed: {node.departmentIdeas.join(", ")}
        </p>
      ) : null}
    </li>
  );
};

/** The org chart of every business manager, or nothing without one. */
export const OrgChart = ({ peek }: { peek: PeekTarget | null }) => {
  const { data } = useQuery(orgChartQuery);
  const { managers, childrenOf } = useMemo(() => {
    const nodes = data ?? [];
    const map = new Map<string, TeamNode[]>();
    for (const node of nodes) {
      if (node.parentId) {
        const list = map.get(node.parentId) ?? [];
        list.push(node);
        map.set(node.parentId, list);
      }
    }
    return {
      managers: nodes.filter((node) => node.manager && !node.parentId),
      childrenOf: map,
    };
  }, [data]);
  if (managers.length === 0) {
    return null;
  }
  return (
    <section aria-labelledby="org-chart-title" className="mb-8">
      <div className="mb-2 flex items-baseline gap-2">
        <h2
          className="text-fg-3 text-2xs font-semibold tracking-[0.06em] uppercase"
          id="org-chart-title"
        >
          Your business
        </h2>
        <p className="text-fg-3 text-xs">
          You talk to the manager; it runs the rest.
        </p>
      </div>
      <ul className="bg-background flex flex-col gap-1 rounded-xl border p-2">
        {managers.map((node) => (
          <OrgNode
            childrenOf={childrenOf}
            depth={0}
            key={node.id}
            node={node}
            peek={peek}
          />
        ))}
      </ul>
    </section>
  );
};
