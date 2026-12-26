import type { SessionItem } from "#/lib/thread-types.ts";

// A session transcript as the session view shows it: the agent's (and
// people's) messages stay on their own, and the tool calls and thoughts
// between two messages fold into one group row ("Ran 12 commands · edited 3
// files · 1m 20s") that opens into the full list.

export type ToolCall = Extract<SessionItem, { type: "tool-call" }>;
export type ToolResult = Extract<SessionItem, { type: "tool-result" }>;
type Thought = Extract<SessionItem, { type: "thought" }>;

/** A tool call with the result that followed it (either may be missing). */
export interface ToolStep {
  call?: ToolCall;
  id: string;
  result?: ToolResult;
  type: "tool";
}

/** A step inside a group: a tool call or a thought. */
export type GroupStep = Thought | ToolStep;

/** Tool calls and thoughts between two messages, folded into one row. */
export interface StepGroup {
  id: string;
  steps: GroupStep[];
  type: "group";
}

export type TranscriptBlock =
  | Exclude<SessionItem, ToolCall | ToolResult | Thought>
  | GroupStep
  | StepGroup;

/** Fewer tool steps than this stay as plain rows (nothing to fold). */
export const MIN_GROUP_TOOLS = 2;

/** Pairs each tool call with the result that follows it; drops empty thoughts. */
export const toSteps = (
  items: readonly SessionItem[]
): Exclude<TranscriptBlock, StepGroup>[] => {
  const blocks: Exclude<TranscriptBlock, StepGroup>[] = [];
  for (const item of items) {
    if (item.type === "tool-call") {
      blocks.push({ type: "tool", id: item.id, call: item });
    } else if (item.type === "tool-result") {
      const last = blocks.at(-1);
      if (last?.type === "tool" && !last.result) {
        last.result = item;
      } else {
        blocks.push({ type: "tool", id: item.id, result: item });
      }
    } else if (item.type !== "thought" || item.text.trim()) {
      blocks.push(item);
    }
  }
  return blocks;
};

const isStep = (block: TranscriptBlock): block is GroupStep =>
  block.type === "tool" || block.type === "thought";

const toolCount = (steps: readonly GroupStep[]) =>
  steps.filter((step) => step.type === "tool").length;

/**
 * The transcript's blocks: runs of tool steps and thoughts between messages
 * become one group when they hold at least MIN_GROUP_TOOLS tool calls.
 */
export const toTranscriptBlocks = (
  items: readonly SessionItem[]
): TranscriptBlock[] => {
  const out: TranscriptBlock[] = [];
  let run: GroupStep[] = [];
  const flush = () => {
    const [first] = run;
    if (first && toolCount(run) >= MIN_GROUP_TOOLS) {
      out.push({ type: "group", id: `group:${first.id}`, steps: run });
    } else {
      out.push(...run);
    }
    run = [];
  };
  for (const block of toSteps(items)) {
    if (isStep(block)) {
      run.push(block);
    } else {
      flush();
      out.push(block);
    }
  }
  flush();
  return out;
};

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const READ_TOOLS = new Set(["Read", "Glob", "Grep", "LS"]);
/** `path` or `path:12-18`, as Read/Edit tool calls print them. */
const FILE_ARG = /^(?<path>[^\s:]+)/u;

export interface GroupSummary {
  /** Bash commands run. */
  commands: number;
  /** Distinct files edited or written. */
  edited: number;
  /** A step failed (non-zero exit). */
  failed: boolean;
  /** Other tool calls (MCP tools, web…). */
  other: number;
  /** Reads and searches. */
  reads: number;
}

const isFailed = (step: GroupStep) =>
  step.type === "tool" &&
  step.result?.exitCode !== undefined &&
  step.result.exitCode !== 0;

export const summarizeGroup = (steps: readonly GroupStep[]): GroupSummary => {
  const files = new Set<string>();
  const summary: GroupSummary = {
    commands: 0,
    edited: 0,
    failed: steps.some(isFailed),
    other: 0,
    reads: 0,
  };
  for (const step of steps) {
    if (step.type !== "tool") {
      continue;
    }
    const tool = step.call?.tool ?? "Bash";
    if (tool === "Bash") {
      summary.commands += 1;
    } else if (EDIT_TOOLS.has(tool)) {
      files.add(
        FILE_ARG.exec(step.call?.command ?? "")?.groups?.path ?? step.id
      );
    } else if (READ_TOOLS.has(tool)) {
      summary.reads += 1;
    } else {
      summary.other += 1;
    }
  }
  summary.edited = files.size;
  return summary;
};

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** "Ran 12 commands · edited 3 files · read 4 files · used 2 tools". */
export const groupSummaryText = (summary: GroupSummary): string => {
  const parts = [
    summary.commands > 0
      ? `ran ${plural(summary.commands, "command", "commands")}`
      : "",
    summary.edited > 0
      ? `edited ${plural(summary.edited, "file", "files")}`
      : "",
    summary.reads > 0 ? `read ${plural(summary.reads, "file", "files")}` : "",
    summary.other > 0 ? `used ${plural(summary.other, "tool", "tools")}` : "",
  ].filter(Boolean);
  const text = parts.join(" · ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** The group's last tool step (shown while it runs). */
export const latestTool = (steps: readonly GroupStep[]): ToolStep | undefined =>
  steps.filter((step): step is ToolStep => step.type === "tool").at(-1);

const SECOND_MS = 1000;
const MINUTE_S = 60;

/** How long the group's steps took ("45s", "1m 20s"); empty under a second. */
export const groupDuration = (steps: readonly GroupStep[]): string => {
  const times = steps.flatMap((step) =>
    step.type === "tool"
      ? [step.call?.at, step.result?.at].filter(
          (at): at is number => at !== undefined
        )
      : []
  );
  if (times.length < 2) {
    return "";
  }
  const seconds = Math.round(
    (Math.max(...times) - Math.min(...times)) / SECOND_MS
  );
  if (seconds < 1) {
    return "";
  }
  if (seconds < MINUTE_S) {
    return `${seconds}s`;
  }
  const rest = seconds % MINUTE_S;
  return `${Math.floor(seconds / MINUTE_S)}m${rest ? ` ${rest}s` : ""}`;
};
