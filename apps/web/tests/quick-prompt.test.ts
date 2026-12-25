import { expect, test } from "bun:test";
import { defaultFilter } from "cmdk";
import {
  askPlacement,
  bestScore,
  rankGroups,
  STRONG_MATCH,
} from "../src/lib/quick-prompt.ts";

const THREAD = { id: "thread:HND-4", label: "Fix the login redirect" };

/** Like the palette: threads are already searched by what is typed. */
const groupsFor = (text: string) => [
  {
    id: "threads",
    heading: "Threads",
    items: text === "" || text.includes("login") ? [THREAD] : [],
  },
  {
    id: "suggestions",
    heading: "Suggestions",
    items: [
      { id: "new-thread", label: "New thread" },
      { id: "open-inbox", label: "Open inbox" },
    ],
  },
  {
    id: "preferences",
    heading: "Preferences",
    items: [
      { id: "theme-dark", label: "Mode: Dark" },
      { id: "toggle-sidebar", label: "Toggle sidebar" },
      {
        id: "theme-preset-nord",
        label: "Change theme: Nord",
        search: "theme preset appearance",
      },
    ],
  },
];

const isThread = (id: string) => id.startsWith("thread:");
const rank = (text: string) =>
  rankGroups(groupsFor(text), text, {
    score: defaultFilter,
    preMatched: isThread,
  });
const placementFor = (text: string) =>
  askPlacement(text, bestScore(rank(text), isThread));

test("nothing typed shows every command and no ask", () => {
  const groups = rank("");
  expect(groups.map((group) => group.id)).toEqual([
    "threads",
    "suggestions",
    "preferences",
  ]);
  expect(placementFor("")).toBe("none");
  expect(placementFor("   ")).toBe("none");
});

test("a command name runs the command; the ask comes last", () => {
  expect(placementFor("dark")).toBe("last");
  expect(placementFor("inbox")).toBe("last");
  expect(placementFor("toggle")).toBe("last");
  const [first] = rank("dark");
  expect(first?.items[0]?.item.id).toBe("theme-dark");
});

test("text that matches no command asks Handoff first", () => {
  expect(placementFor("hello")).toBe("first");
  expect(placementFor("refactor auth")).toBe("first");
  expect(rank("refactor auth")).toEqual([]);
});

test("a sentence or a question asks Handoff first, even if a command matches", () => {
  expect(placementFor("toggle the sidebar on mobile please")).toBe("first");
  expect(placementFor("dark?")).toBe("first");
  expect(placementFor("why does the inbox look empty")).toBe("first");
});

test("search-matched threads stay on top but don't count as a command match", () => {
  const groups = rank("login");
  expect(groups[0]?.id).toBe("threads");
  expect(bestScore(groups, isThread)).toBeLessThan(STRONG_MATCH);
  expect(placementFor("login")).toBe("first");
});

test("entries sort by score and groups by their best entry", () => {
  const groups = rank("theme");
  const ids = groups.flatMap((group) => group.items.map((e) => e.item.id));
  expect(ids).toContain("theme-preset-nord");
  expect(ids).not.toContain("open-inbox");
});
