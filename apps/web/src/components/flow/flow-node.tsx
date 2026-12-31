import type {
  FlowNode,
  FlowStatus,
  FlowTool,
} from "@handoff/backend/convex/flowMapModel";
import { cn } from "cn";
import { useCallback } from "react";
import { LogoMark } from "#/components/brand/logo.tsx";
import {
  KIND_WORD,
  kindIcon,
  nodeLabel,
  STATUS_DOT,
  STATUS_LABEL,
  TOOL_ICON,
} from "#/components/flow/flow-words.ts";
import { Icon } from "#/components/ui/icon.tsx";
import { harnessName } from "#/lib/threads.ts";

// One card on the flow map: who it is, its job, its status, what it is doing
// or handed back, and the tools it used as small chips. The whole card is a
// button: a click (or Enter) opens its steps and messages beside the map.

const CHIPS_SHOWN = 4;
/** Statuses whose card says what it is doing (or waiting on). */
const BUSY_NOTE = new Set<FlowStatus>(["working", "waiting"]);

export const StatusPill = ({
  className,
  status,
}: {
  className?: string;
  status: FlowStatus;
}) => (
  <span
    className={cn(
      "rounded-pill text-fg-2 inline-flex h-5 shrink-0 items-center gap-1.5 border px-1.5 text-[11.5px] font-medium",
      status === "planned" && "border-dashed",
      className
    )}
    data-flow-status={status}
  >
    <span
      aria-hidden="true"
      className={cn(
        "size-1.5 rounded-full",
        STATUS_DOT[status],
        status === "working" && "live-dot"
      )}
    />
    {STATUS_LABEL[status]}
  </span>
);

export const ToolChip = ({ tool }: { tool: FlowTool }) => (
  <span
    className="rounded-pill bg-surface-2 text-fg-2 inline-flex h-5 max-w-full min-w-0 items-center gap-1 px-1.5 text-[11.5px]"
    data-flow-tool={tool.kind}
    title={tool.detail ?? tool.label}
  >
    <Icon className="text-fg-3 size-3 shrink-0" icon={TOOL_ICON[tool.kind]} />
    <span className="truncate">{tool.label}</span>
  </span>
);

export const NodeMark = ({
  node,
  size = "md",
}: {
  node: FlowNode;
  size?: "md" | "lg";
}) => {
  const icon = kindIcon(node);
  const box = size === "lg" ? "size-9" : "size-7";
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center rounded-lg border",
        box,
        node.kind === "lead" ? "bg-background" : "bg-surface-2"
      )}
    >
      {icon ? (
        <Icon
          className={cn("text-fg-2", size === "lg" ? "size-4.5" : "size-3.5")}
          icon={icon}
        />
      ) : (
        <LogoMark className="text-foreground" size={size === "lg" ? 20 : 16} />
      )}
    </span>
  );
};

/** The card's second line: what it does, and on what (a helper's harness). */
const subtitle = (node: FlowNode): string | undefined => {
  if (node.kind === "helper" && node.harnessId && !node.job) {
    return harnessName(node.harnessId);
  }
  return node.job;
};

/** What it is doing, waits on, or handed back: one line under the title. */
const NodeNote = ({ node }: { node: FlowNode }) => {
  if (node.waitingOn) {
    return (
      <p className="text-st-review line-clamp-1 text-xs" title={node.waitingOn}>
        Waiting on you: {node.waitingOn}
      </p>
    );
  }
  const doing =
    node.activity && node.activity !== "Working" ? node.activity : undefined;
  if (BUSY_NOTE.has(node.status) && doing) {
    return (
      <p className="text-foreground line-clamp-1 text-xs" title={node.activity}>
        {node.activity}
      </p>
    );
  }
  if (node.handedBack) {
    return (
      <p className="text-fg-2 line-clamp-1 text-xs" title={node.handedBack}>
        <span className="text-fg-3">Handed back: </span>
        {node.handedBack}
      </p>
    );
  }
  return null;
};

export const FlowNodeCard = ({
  node,
  onSelect,
  selected,
}: {
  node: FlowNode;
  onSelect: (id: string) => void;
  selected: boolean;
}) => {
  const compact = node.kind === "person" || node.kind === "tool";
  const extra = node.tools.length - CHIPS_SHOWN;
  const sub = subtitle(node);
  const { id } = node;
  const select = useCallback(() => onSelect(id), [id, onSelect]);
  return (
    <button
      aria-label={nodeLabel(node)}
      aria-pressed={selected}
      className={cn(
        "bg-background group/node flex size-full flex-col gap-1.5 rounded-xl border p-2.5 text-left transition-[border-color,box-shadow] duration-140 outline-none",
        "hover:border-border-strong focus-visible:border-ring focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]",
        node.status === "planned" && "border-dashed",
        node.status === "working" && "flow-pulse border-st-progress/60",
        node.status === "needs-you" && "border-st-review/60",
        node.status === "failed" && "border-red/50",
        selected && "border-ring shadow-[0_0_0_3px_var(--brand-soft)]"
      )}
      data-flow-node={node.id}
      data-kind={node.kind}
      data-status={node.status}
      onClick={select}
      type="button"
    >
      <span className="flex w-full min-w-0 items-start gap-2">
        <NodeMark node={node} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm leading-[1.35] font-semibold tracking-[-0.005em]">
            {node.name}
          </span>
          {sub ? (
            <span className="text-fg-3 truncate text-xs leading-[1.35]">
              {sub}
            </span>
          ) : (
            <span className="text-fg-3 text-xs leading-[1.35]">
              {KIND_WORD[node.kind]}
            </span>
          )}
        </span>
        {compact ? null : <StatusPill status={node.status} />}
      </span>
      {compact ? null : <NodeNote node={node} />}
      {node.tools.length > 0 && !compact ? (
        <span className="mt-auto flex min-w-0 flex-wrap gap-1 overflow-hidden">
          {node.tools.slice(0, CHIPS_SHOWN).map((tool) => (
            <ToolChip key={`${tool.kind}:${tool.label}`} tool={tool} />
          ))}
          {extra > 0 ? (
            <span className="rounded-pill text-fg-3 inline-flex h-5 items-center px-1 text-[11.5px]">
              +{extra}
            </span>
          ) : null}
        </span>
      ) : null}
    </button>
  );
};
