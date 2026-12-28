// Pure helpers of the Home chat: list grouping, previews, the greeting.

const WHITESPACE = /\s+/gu;
const MARKDOWN_MARKS = /[`*_#>~[\]]+/gu;
const PREVIEW_MAX = 90;
const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
const MONTH_DAYS = 30;

/** Cuts at a word near `max`, with an ellipsis. */
const clip = (text: string, max: number): string => {
  if (text.length <= max) {
    return text;
  }
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
};

/** One line of plain text from a message: no markdown marks, no line breaks. */
export const plainLine = (text: string): string =>
  text.replace(MARKDOWN_MARKS, "").replace(WHITESPACE, " ").trim();

/** The list row's second line. */
export const chatPreview = (text: string | null | undefined): string =>
  text ? clip(plainLine(text), PREVIEW_MAX) : "";

/** What the list calls a chat without a title yet. */
export const chatLabel = (title: string): string => title.trim() || "New chat";

export type ChatGroup =
  | "Today"
  | "Yesterday"
  | "Previous 7 days"
  | "Previous 30 days"
  | "Older";

const startOfDay = (at: number): number => new Date(at).setHours(0, 0, 0, 0);

/** The list section a chat last touched at `at` falls in. */
export const chatGroupOf = (at: number, now: number): ChatGroup => {
  const today = startOfDay(now);
  if (at >= today) {
    return "Today";
  }
  if (at >= today - DAY_MS) {
    return "Yesterday";
  }
  if (at >= today - WEEK_DAYS * DAY_MS) {
    return "Previous 7 days";
  }
  if (at >= today - MONTH_DAYS * DAY_MS) {
    return "Previous 30 days";
  }
  return "Older";
};

/** Chats in sections, newest first, empty sections left out. */
export const groupChats = <T extends { updatedAt: number }>(
  chats: readonly T[],
  now: number
): { group: ChatGroup; items: T[] }[] => {
  const sorted = [...chats].sort((a, b) => b.updatedAt - a.updatedAt);
  const groups: { group: ChatGroup; items: T[] }[] = [];
  for (const chat of sorted) {
    const group = chatGroupOf(chat.updatedAt, now);
    const last = groups.at(-1);
    if (last?.group === group) {
      last.items.push(chat);
    } else {
      groups.push({ group, items: [chat] });
    }
  }
  return groups;
};

const MORNING_FROM = 5;
const AFTERNOON_FROM = 12;
const EVENING_FROM = 18;

/** "Good morning, Sam" by the local hour; no name, no comma. */
export const greetingFor = (hour: number, name?: string): string => {
  let part = "Good evening";
  if (hour >= MORNING_FROM && hour < AFTERNOON_FROM) {
    part = "Good morning";
  } else if (hour >= AFTERNOON_FROM && hour < EVENING_FROM) {
    part = "Good afternoon";
  }
  const first = name?.trim().split(WHITESPACE)[0];
  return first ? `${part}, ${first}` : part;
};

/** Starters under the empty composer: a label, and the text it fills in. */
export const CHAT_SUGGESTIONS = [
  {
    label: "Research a topic",
    detail: "Key points with sources",
    text: "Research this and give me the key points with sources: ",
  },
  {
    label: "Draft something",
    detail: "A post, an email, a report",
    text: "Help me write ",
  },
  {
    label: "Plan a project",
    detail: "Think it through together",
    text: "Help me plan ",
  },
  {
    label: "What's running?",
    detail: "Ask about your agents",
    text: "What are my agents working on right now?",
  },
] as const;
