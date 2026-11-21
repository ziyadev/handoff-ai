// The summary a worker's new Claude Code conversation starts with when its
// earlier one can't be restored (packages/runtime/src/transcript-spec.ts):
// the task, where the work is, and the latest transcript items, newest
// kept first, within ~4k tokens. Pure module (unit-tested).

/** ~4k tokens; the runtime clamps to the same length. */
export const MAX_HISTORY_SEED = 16_000;
const MESSAGE_MAX = 600;
const COMMAND_MAX = 160;
const RESULT_MAX = 200;
const TASK_MAX = 2000;

export type SeedItem =
  | { type: "message"; authorId: string; text: string }
  | { type: "tool-call"; command: string; tool: string }
  | { type: "tool-result"; exitCode?: number; output: string }
  | { type: "thought"; text: string }
  | { type: "review" };

export interface SeedInput {
  agentKey: string;
  branch?: string;
  /** Oldest first. */
  items: readonly SeedItem[];
  lastCommit?: string;
  prUrl?: string;
  task: string;
  threadKey: string;
  threadTitle: string;
}

const clip = (text: string, max: number) => {
  const line = text.replace(/\s+/gu, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

const itemLine = (item: SeedItem, agentKey: string): string | undefined => {
  switch (item.type) {
    case "message": {
      const who = item.authorId === agentKey ? "you" : item.authorId;
      return `- ${who}: ${clip(item.text, MESSAGE_MAX)}`;
    }
    case "tool-call":
      return `- you ran ${item.tool}: ${clip(item.command, COMMAND_MAX)}`;
    case "tool-result":
      return item.exitCode !== undefined && item.exitCode !== 0
        ? `  (failed, exit ${item.exitCode}: ${clip(item.output, RESULT_MAX)})`
        : undefined;
    default:
      return;
  }
};

/** The seed text, or "" when there is nothing worth saying. */
export const buildHistorySeed = (input: SeedInput): string => {
  const header = [
    `Thread ${input.threadKey}: ${clip(input.threadTitle, 200)}`,
    `Your task (@${input.agentKey}): ${clip(input.task, TASK_MAX)}`,
    ...(input.branch ? [`Work branch: ${input.branch}`] : []),
    ...(input.lastCommit ? [`Last commit: ${input.lastCommit}`] : []),
    ...(input.prUrl ? [`Pull request: ${input.prUrl}`] : []),
  ].join("\n");
  const lines = input.items
    .map((item) => itemLine(item, input.agentKey))
    .filter((line): line is string => line !== undefined);
  const title = "\n\nWhat happened so far (oldest first):\n";
  let budget = MAX_HISTORY_SEED - header.length - title.length;
  const kept: string[] = [];
  for (const line of [...lines].reverse()) {
    if (line.length + 1 > budget) {
      break;
    }
    kept.push(line);
    budget -= line.length + 1;
  }
  if (kept.length === 0) {
    return header.slice(0, MAX_HISTORY_SEED);
  }
  return `${header}${title}${kept.reverse().join("\n")}`;
};
