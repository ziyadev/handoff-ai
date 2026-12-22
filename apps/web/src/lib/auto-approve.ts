import type { AutoApproveRule } from "@handoff/backend/convex/threadModel";

// Plain words for the actions a person always allows on a thread
// (`threads.autoApprove`), and for the MCP tools agents ask to use.

const BRIDGED_TOOL = /^mcp__(?<server>.+?)__(?<name>.+)$/u;
const SEPARATORS = /[_-]+/gu;

const words = (value: string): string => value.replace(SEPARATORS, " ").trim();

const capitalize = (value: string): string =>
  value.charAt(0).toUpperCase() + value.slice(1);

/** `mcp__linear__create_issue` as "Linear: create issue". */
export const toolLabel = (tool: string): string => {
  const { server, name } = BRIDGED_TOOL.exec(tool)?.groups ?? {};
  return server && name ? `${capitalize(words(server))}: ${words(name)}` : tool;
};

/** "Open pull requests", "Use Linear: create issue". */
export const autoApproveText = (
  rule: Pick<AutoApproveRule, "kind" | "tool">
): string => {
  switch (rule.kind) {
    case "delegate":
      return "Give work to agents";
    case "open_pr":
      return "Open pull requests";
    case "mark_ready":
      return "Mark pull requests ready for review";
    default:
      return `Use ${toolLabel(rule.tool ?? "a tool")}`;
  }
};
