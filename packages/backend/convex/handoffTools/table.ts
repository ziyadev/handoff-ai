import type { AnyHandoffTool } from "./types";

// Renders section 2's tool table of docs/handoff-mcp-design.md from the
// registry (`bun run tools:list` writes it; the registry test compares it).
// Pure: no Convex imports beyond the tool objects passed in.

export const TABLE_START = "<!-- tools:start -->";
export const TABLE_END = "<!-- tools:end -->";

const kindLabel = (tool: AnyHandoffTool) => {
  if (tool.annotations.readOnlyHint) {
    return "R";
  }
  return tool.annotations.destructiveHint ? "D" : "W";
};

const escapeCell = (value: string) => value.replaceAll("|", "\\|");

const pad = (cells: readonly string[], widths: readonly number[]) =>
  `| ${cells.map((cell, index) => cell.padEnd(widths[index] ?? 0)).join(" | ")} |`;

/** The markdown table (header, separator, one row per tool, registry order). */
export const renderToolTable = (tools: readonly AnyHandoffTool[]): string => {
  const header = ["tool", "kind", "capability", "approval", "description"];
  const body = tools.map((tool) => [
    `\`${tool.name}\``,
    kindLabel(tool),
    tool.capability,
    tool.approvalFor ? `${tool.approval}+` : tool.approval,
    escapeCell(tool.description),
  ]);
  const widths = header.map((cell, index) =>
    Math.max(cell.length, ...body.map((row) => row[index]?.length ?? 0))
  );
  const separator = `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`;
  return [
    pad(header, widths),
    separator,
    ...body.map((row) => pad(row, widths)),
  ].join("\n");
};

/** `doc` with the text between the markers replaced by the table. */
export const withToolTable = (
  doc: string,
  tools: readonly AnyHandoffTool[]
): string => {
  // Markers on lines of their own (the doc also names them inline).
  const start = doc.indexOf(`\n${TABLE_START}\n`) + 1;
  const end = doc.indexOf(`\n${TABLE_END}`) + 1;
  if (start === 0 || end === 0 || end < start) {
    throw new Error(`Missing ${TABLE_START} / ${TABLE_END} markers.`);
  }
  return `${doc.slice(0, start + TABLE_START.length)}\n\n${renderToolTable(tools)}\n\n${doc.slice(end)}`;
};
