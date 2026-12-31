import type {
  FlowNode,
  FlowStatus,
  FlowTool,
} from "@handoff/backend/convex/flowMapModel";
import { cn } from "cn";
import { useCallback } from "react";
import { LogoMark } from "#/components/brand/logo.tsx";
import type { NoteTone } from "#/components/flow/flow-words.ts";
import {
  kindIcon,
  nodeLabel,
  noteOf,
  STATUS_DOT,
  STATUS_LABEL,
  subtitleOf,
  TOOL_ICON,
} from "#/components/flow/flow-words.ts";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";

// One card on the flow map: who it is, its job, its status, what it is doing
// or handed back, and the tools it used as small chips. The whole card is a
// button: a click (or Enter) opens its steps and messages beside the map.

const CHIPS_SHOWN = 3;

export const StatusPill = ({
  className,
  status,
}: {
  className?: string;
  status: FlowStatus;
}) => (
  <span
    className={cn(
      "rounded-pill text-fg-2 inline-flex h-6 shrink-0 items-center gap-1.5 border px-2 text-xs font-medium",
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
    className="rounded-pill bg-surface-2 text-fg-2 inline-flex h-6 max-w-full min-w-0 shrink-0 items-center gap-1 px-2 text-xs"
    data-flow-tool={tool.kind}
    title={tool.detail ?? tool.label}
  >
    <Icon className="text-fg-3 size-3.5 shrink-0" icon={TOOL_ICON[tool.kind]} />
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

const NOTE_TONE: Record<NoteTone, string> = {
  you: "text-st-review",
  doing: "text-foreground",
  back: "text-fg-2",
};

/** Everything the card says, in full: shown on hover and keyboard focus. */
const CardTip = ({ node }: { node: FlowNode }) => {
  const note = noteOf(node);
  return (
    <span className="flex flex-col gap-1">
      <span className="font-semibold">{node.name}</span>
      <span>{subtitleOf(node)}</span>
      {note ? (
        <span>
          {note.lead}
          {note.text}
        </span>
      ) : null}
    </span>
  );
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
  const note = noteOf(node);
  const { id } = node;
  const select = useCallback(() => onSelect(id), [id, onSelect]);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={nodeLabel(node)}
          aria-pressed={selected}
          className={cn(
            "bg-background group/node flex size-full flex-col gap-1.5 overflow-hidden rounded-xl border p-3 text-left transition-[border-color,box-shadow] duration-140 outline-none",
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
          <span className="flex h-7 w-full min-w-0 shrink-0 items-center gap-2">
            <NodeMark node={node} />
            <span className="min-w-0 flex-1 truncate text-base font-semibold tracking-[-0.005em]">
              {node.name}
            </span>
            {compact ? null : <StatusPill status={node.status} />}
          </span>
          <span className="text-fg-3 line-clamp-2 shrink-0 text-sm leading-5">
            {subtitleOf(node)}
          </span>
          {note ? (
            <span
              className={cn(
                "line-clamp-2 shrink-0 text-sm leading-5",
                NOTE_TONE[note.tone]
              )}
            >
              {note.lead ? (
                <span className="text-fg-3">{note.lead}</span>
              ) : null}
              {note.text}
            </span>
          ) : null}
          {node.tools.length > 0 && !compact ? (
            <span className="mt-auto flex h-6 min-w-0 shrink-0 gap-1 overflow-hidden">
              {node.tools.slice(0, CHIPS_SHOWN).map((tool) => (
                <ToolChip key={`${tool.kind}:${tool.label}`} tool={tool} />
              ))}
              {extra > 0 ? (
                <span className="rounded-pill text-fg-3 inline-flex h-6 items-center px-1 text-xs">
                  +{extra}
                </span>
              ) : null}
            </span>
          ) : null}
        </button>
      </TooltipTrigger>
      <TooltipContent
        className="max-w-[320px] rounded-lg px-2.5 py-2 text-left text-xs leading-[1.45] font-normal"
        side="bottom"
      >
        <CardTip node={node} />
      </TooltipContent>
    </Tooltip>
  );
};
