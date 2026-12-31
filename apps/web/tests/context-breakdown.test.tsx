import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ContextDetail } from "../src/components/composer/context-breakdown.tsx";
import {
  breakdownRows,
  ContextBreakdown,
  formatTokenCount,
} from "../src/components/composer/context-breakdown.tsx";

// The context ring's card (context-breakdown.tsx): the last request's kinds,
// largest first, with their share of the window, free space and reserve,
// the compaction point, the summary note and the largest tool results.

const detail: ContextDetail = {
  categories: [
    { key: "system", tokens: 6000 },
    { key: "tools", tokens: 9000 },
    { key: "state", tokens: 800 },
    { key: "summary", tokens: 0 },
    { key: "messages", tokens: 1200 },
    { key: "toolCalls", tokens: 300 },
    { key: "toolResults", tokens: 14_000 },
    { key: "files", tokens: 0 },
  ],
  toolGroups: [
    { group: "browser", tokens: 12_000, count: 3 },
    { group: "files", tokens: 2000, count: 1 },
  ],
  topToolResults: [
    { label: "browser snapshot · x.com", tokens: 4100 },
    { label: "read file · src/app.ts", tokens: 2000 },
  ],
  totalTokens: 31_300,
  estimated: false,
  summarized: true,
  contextWindow: 200_000,
  outputReserve: 32_000,
  compactAtTokens: 65_800,
};

test("kinds with tokens, largest first", () => {
  expect(breakdownRows(detail).map((row) => row.key)).toEqual([
    "toolResults",
    "tools",
    "system",
    "messages",
    "state",
    "toolCalls",
  ]);
});

test("the card shows shares, free space, reserve, compaction and top results", () => {
  const html = renderToStaticMarkup(<ContextBreakdown detail={detail} />);
  expect(html).toContain("Tool results");
  // 14k of a 200k window.
  expect(html).toContain("14k");
  expect(html).toContain("7%");
  expect(html).toContain("Free space");
  expect(html).toContain(formatTokenCount(200_000 - 31_300 - 32_000));
  expect(html).toContain("Reserved for the reply");
  expect(html).toContain("65.8k");
  expect(html).toContain("Summarized earlier context");
  expect(html).toContain("browser snapshot · x.com");
  expect(html).toContain("4.1k");
  expect(html).toContain("Browser");
  expect(html).not.toContain("Files &amp; images");
});
