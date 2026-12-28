import {
  ASK_FIRST_ITEM_MAX,
  MAX_ASK_FIRST,
} from "@handoff/backend/convex/askFirst";

// A role's "Ask me first before…" list as the role sheet edits it: plain
// words, no blanks or repeats, at most MAX_ASK_FIRST (agentRoles.ts checks
// the same on save).

export {
  ASK_FIRST_ITEM_MAX,
  DEFAULT_ASK_FIRST,
  MAX_ASK_FIRST,
} from "@handoff/backend/convex/askFirst";

const WHITESPACE_RUN = /\s+/gu;
const ENDING_FULL_STOPS = /\.+$/u;

/** One item as typed, tidied: single spaces, no ending full stop. */
export const tidyAskFirstItem = (text: string): string =>
  text
    .replace(WHITESPACE_RUN, " ")
    .trim()
    .replace(ENDING_FULL_STOPS, "")
    .trim();

export type AddAskFirstResult =
  | { list: string[]; ok: true }
  | { ok: false; problem: string };

/** The list with `text` added at the end, or why it can't be. */
export const addAskFirstItem = (
  list: readonly string[],
  text: string
): AddAskFirstResult => {
  const item = tidyAskFirstItem(text);
  if (item.length === 0) {
    return { ok: false, problem: "Type what it should ask about first" };
  }
  if (item.length > ASK_FIRST_ITEM_MAX) {
    return {
      ok: false,
      problem: `Keep it under ${ASK_FIRST_ITEM_MAX} characters`,
    };
  }
  const lower = item.toLowerCase();
  if (list.some((existing) => existing.toLowerCase() === lower)) {
    return { ok: false, problem: "That's already on the list" };
  }
  if (list.length >= MAX_ASK_FIRST) {
    return { ok: false, problem: `Up to ${MAX_ASK_FIRST} items` };
  }
  return { ok: true, list: [...list, item] };
};

/** The list without `item`. */
export const removeAskFirstItem = (
  list: readonly string[],
  item: string
): string[] => list.filter((existing) => existing !== item);
