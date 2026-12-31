import type {
  FlowNode,
  FlowStatus,
  FlowToolKind,
} from "@handoff/backend/convex/flowMapModel";
import {
  AiUserIcon,
  CommandLineIcon,
  ComputerIcon,
  DashboardSquare01Icon,
  Folder01Icon,
  Globe02Icon,
  PlugSocketIcon,
  RepeatIcon,
  Search01Icon,
  SourceCodeIcon,
  UserGroupIcon,
  UserIcon,
  WorkflowSquare03Icon,
} from "@hugeicons/core-free-icons";
import type { AppIcon } from "#/components/ui/icon.tsx";

// Plain words and marks for the flow map: shop and gym owners read it, so
// no "orchestrator", "worker" or "session" ever shows.

export const STATUS_LABEL: Record<FlowStatus, string> = {
  planned: "Planned",
  waiting: "Waiting",
  working: "Working",
  "needs-you": "Needs you",
  done: "Done",
  failed: "Didn't finish",
  paused: "Paused",
};

/** The status dot's colour token (DESIGN.md 2.3: no status is orange). */
export const STATUS_DOT: Record<FlowStatus, string> = {
  planned: "bg-fg-4",
  waiting: "bg-st-todo",
  working: "bg-st-progress",
  "needs-you": "bg-st-review",
  done: "bg-st-done",
  failed: "bg-red",
  paused: "bg-st-backlog",
};

export const TOOL_ICON: Record<FlowToolKind, AppIcon> = {
  browser: Globe02Icon,
  files: Folder01Icon,
  app: DashboardSquare01Icon,
  service: PlugSocketIcon,
  code: SourceCodeIcon,
  commands: CommandLineIcon,
  search: Search01Icon,
  computer: ComputerIcon,
};

const KIND_ICON: Record<Exclude<FlowNode["kind"], "lead" | "tool">, AppIcon> = {
  person: UserIcon,
  start: RepeatIcon,
  team: UserGroupIcon,
  helper: AiUserIcon,
  "other-task": WorkflowSquare03Icon,
};

/** The node's mark; the lead is drawn with the Handoff logo instead. */
export const kindIcon = (node: FlowNode): AppIcon | undefined => {
  if (node.kind === "lead") {
    return;
  }
  if (node.kind === "tool") {
    return TOOL_ICON[toolKindOf(node)];
  }
  return KIND_ICON[node.kind];
};

const TOOL_KINDS = new Set<string>([
  "browser",
  "files",
  "app",
  "service",
  "code",
  "commands",
  "search",
  "computer",
]);

/** A tool node's kind, from its id (`tool:<kind>:<label>`). */
const toolKindOf = (node: FlowNode): FlowToolKind => {
  const kind = node.id.split(":")[1] ?? "";
  return TOOL_KINDS.has(kind) ? (kind as FlowToolKind) : "service";
};

/** "Helper", "Team", "Handoff"... the node's role in one word, for screen readers. */
export const KIND_WORD: Record<FlowNode["kind"], string> = {
  person: "You",
  start: "Start",
  lead: "Lead",
  team: "Team",
  helper: "Helper",
  tool: "Tool",
  "other-task": "Another task",
};

/** What a screen reader hears for a node: name, role, status, what it is doing. */
export const nodeLabel = (node: FlowNode): string =>
  [
    node.name,
    KIND_WORD[node.kind] === node.name ? undefined : KIND_WORD[node.kind],
    STATUS_LABEL[node.status],
    node.activity,
    node.waitingOn ? `Waiting on you: ${node.waitingOn}` : undefined,
    node.tools.length > 0
      ? `Uses ${node.tools.map((tool) => tool.label).join(", ")}`
      : undefined,
  ]
    .filter(Boolean)
    .join(". ");
