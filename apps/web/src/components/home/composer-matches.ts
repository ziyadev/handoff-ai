import type {
  PaletteGroup,
  PaletteGroupId,
  PaletteItem,
} from "#/components/command-palette.tsx";

// Matches the composer text against the global palette's entries (DESIGN.md 12).
// Threads first (so `HND-42` lands on the thread), then navigation and actions.

export interface MatchedGroup {
  heading: string;
  id: PaletteGroupId;
  items: PaletteItem[];
}

const GROUP_ORDER: PaletteGroupId[] = [
  "threads",
  "navigation",
  "suggestions",
  "agents",
  "workspace",
  "preferences",
  "help",
];

/** Entries that make no sense from inside the composer itself. */
const HIDDEN_IDS = new Set(["new-thread"]);

const MAX_PER_GROUP = 3;
const MAX_TOTAL = 6;
/** Six or more words read as a task description: only the Hand off row. */
const PROSE_WORDS = 6;
const WORD_SPLIT = /\s+/u;

const haystack = (item: PaletteItem) =>
  `${item.label} ${item.search ?? ""}`.toLowerCase();

/** Every word of the query must appear in the entry (in any order). */
const matches = (item: PaletteItem, words: string[]) => {
  const text = haystack(item);
  return words.every((word) => text.includes(word));
};

export const matchComposerText = (
  groups: PaletteGroup[],
  text: string
): MatchedGroup[] => {
  const query = text.trim().toLowerCase();
  if (!query) {
    return [];
  }
  const words = query.split(WORD_SPLIT);
  if (words.length >= PROSE_WORDS) {
    return [];
  }
  const byId = new Map(groups.map((group) => [group.id, group]));
  const result: MatchedGroup[] = [];
  let total = 0;
  for (const id of GROUP_ORDER) {
    const group = byId.get(id);
    if (!group || total >= MAX_TOTAL) {
      continue;
    }
    const items = group.items
      .filter((item) => !HIDDEN_IDS.has(item.id) && matches(item, words))
      .slice(0, Math.min(MAX_PER_GROUP, MAX_TOTAL - total));
    if (items.length > 0) {
      result.push({ id, heading: group.heading, items });
      total += items.length;
    }
  }
  return result;
};
