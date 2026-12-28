import type { TeamTemplateId } from "@handoff/backend/convex/teamTemplateModel";
import { TEAM_TEMPLATES } from "@handoff/backend/convex/teamTemplateModel";
import { CHAT_HUMAN_MESSAGE_MAX } from "@handoff/backend/convex/threadModel";

// Pure helpers of the Home chat composer (chat-input.tsx): the `/` and `@`
// menus, big pastes, placeholder rotation and per-chat drafts. Kept free of
// React and the DOM so they are tested on their own (tests/chat-composer.test.ts).

/** What the composer's `/` menu can run. */
export type SlashCommandId =
  | "attach"
  | "browse"
  | "clear"
  | "folder"
  | "new-agent"
  | "new-chat"
  | "new-team"
  | "task";

export interface SlashCommand {
  /** One line under the label. */
  hint: string;
  id: SlashCommandId;
  /** Extra words that find it ("file", "image" for attach). */
  keywords: readonly string[];
  label: string;
  /** What is typed after `/` to run it directly (`/task`). */
  name: string;
}

export const SLASH_COMMANDS: readonly SlashCommand[] = [
  {
    id: "task",
    name: "task",
    label: "New task",
    hint: "Hand a piece of work to an AI agent",
    keywords: ["start", "agent", "work", "handoff"],
  },
  {
    id: "folder",
    name: "folder",
    label: "Find a folder",
    hint: "Pick the folder this chat works in",
    keywords: ["repo", "repository", "project", "directory"],
  },
  {
    id: "browse",
    name: "browse",
    label: "Browse for a folder…",
    hint: "Open a folder from this computer",
    keywords: ["open", "add", "folder", "directory"],
  },
  {
    id: "attach",
    name: "attach",
    label: "Attach files",
    hint: "Images, logs, documents",
    keywords: ["file", "image", "upload", "screenshot"],
  },
  {
    id: "new-team",
    name: "team",
    label: "New team…",
    hint: "Describe a job, get a team of agents for it",
    keywords: ["team", "create", "agents", "department"],
  },
  {
    id: "new-agent",
    name: "agent",
    label: "New agent…",
    hint: "Add one agent to a team",
    keywords: ["agent", "create", "role", "teammate"],
  },
  {
    id: "clear",
    name: "clear",
    label: "Clear the message",
    hint: "Empty the composer",
    keywords: ["reset", "erase"],
  },
  {
    id: "new-chat",
    name: "new",
    label: "New chat",
    hint: "Start a fresh conversation",
    keywords: ["chat", "conversation", "fresh"],
  },
];

/** What `/task` puts in front of the message. */
export const TASK_PREFIX = "Start a task: ";

/** A token being typed right before the caret: `/que` or `@rev`. */
export interface TokenQuery {
  query: string;
  /** Index of the `/` or `@` in the text. */
  start: number;
}

// `/name` only as the whole message so far (paths like `src/app` never open it).
const SLASH_AT_CARET = /^\s*\/(?<query>[\w-]*)$/u;
// `@handle` after the start or a space (emails never open it).
const MENTION_AT_CARET = /(?:^|\s)@(?<query>[\w-]*)$/u;

const tokenAt = (
  pattern: RegExp,
  text: string,
  caret: number
): TokenQuery | null => {
  const query = pattern.exec(text.slice(0, caret))?.groups?.query;
  if (query === undefined) {
    return null;
  }
  return { query, start: caret - query.length - 1 };
};

/** The `/command` being typed at the caret, if the message is one. */
export const slashAt = (text: string, caret: number): TokenQuery | null =>
  tokenAt(SLASH_AT_CARET, text, caret);

/** The `@mention` being typed at the caret, if any. */
export const mentionAt = (text: string, caret: number): TokenQuery | null =>
  tokenAt(MENTION_AT_CARET, text, caret);

/** Commands matching `query` by name, label or keyword; prefix matches first. */
export const filterCommands = (
  commands: readonly SlashCommand[],
  query: string
): SlashCommand[] => {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) {
    return [...commands];
  }
  // `/agent` runs New agent even though "agent" finds New task too.
  const named: SlashCommand[] = [];
  const prefix: SlashCommand[] = [];
  const inside: SlashCommand[] = [];
  for (const command of commands) {
    const words = [
      command.name,
      ...command.label.toLowerCase().split(" "),
      ...command.keywords,
    ];
    if (command.name.startsWith(needle)) {
      named.push(command);
    } else if (words.some((word) => word.startsWith(needle))) {
      prefix.push(command);
    } else if (command.label.toLowerCase().includes(needle)) {
      inside.push(command);
    }
  }
  return [...named, ...prefix, ...inside];
};

export interface Mentionable {
  /** One line under the name ("Fixes failing tests"). */
  detail?: string;
  /** Typed after `@`. */
  handle: string;
  id: string;
  name: string;
}

/** Agents whose handle or name starts with the query (case-insensitive). */
export const filterMentionables = <T extends Mentionable>(
  items: readonly T[],
  query: string
): T[] => {
  const needle = query.toLowerCase();
  return items.filter(
    (item) =>
      item.handle.toLowerCase().startsWith(needle) ||
      item.name.toLowerCase().startsWith(needle)
  );
};

const MENTION_TOKEN = /(?:^|\s)@(?<handle>[\w-]+)/gu;

/** The items `@mentioned` in the text, in order of first mention. */
export const mentionedIn = <T extends Mentionable>(
  text: string,
  items: readonly T[]
): T[] => {
  const found: T[] = [];
  for (const match of text.matchAll(MENTION_TOKEN)) {
    const handle = match.groups?.handle?.toLowerCase();
    const item = items.find((each) => each.handle.toLowerCase() === handle);
    if (item && !found.includes(item)) {
      found.push(item);
    }
  }
  return found;
};

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** Removes every `@handle` token (and one following space) from the text. */
export const withoutMention = (text: string, handle: string): string =>
  text
    .replace(new RegExp(`(^|\\s)@${escapeRegExp(handle)}\\b ?`, "gu"), "$1")
    .trimStart();

/** `text` with `[from, to)` replaced, and where the caret lands after it. */
export const spliceText = (
  text: string,
  from: number,
  to: number,
  insert: string
): { caret: number; text: string } => ({
  text: text.slice(0, from) + insert + text.slice(to),
  caret: from + insert.length,
});

/** Pastes this long go in as a text attachment instead of into the box. */
export const BIG_PASTE_CHARS = 2000;
export const BIG_PASTE_LINES = 40;
const LINE_BREAK = /\r\n|\r|\n/u;

export const isBigPaste = (text: string): boolean =>
  text.length >= BIG_PASTE_CHARS ||
  text.split(LINE_BREAK).length >= BIG_PASTE_LINES;

/**
 * A typed message too long to send as text (threadModel.ts
 * CHAT_HUMAN_MESSAGE_MAX): the composer attaches it as a file instead of
 * letting the send fail.
 */
export const isTooLongToSend = (text: string): boolean =>
  text.length > CHAT_HUMAN_MESSAGE_MAX;

/**
 * Shapes of real secrets: API keys and tokens with a known prefix, private
 * keys, and "password is …" / "password: …" in English, French and Spanish.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /\b(?:sk|rk|pk)-(?:live-|test-|proj-|ant-)?[A-Za-z0-9_-]{16,}/u,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/u,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/u,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/u,
  /\bAKIA[0-9A-Z]{16}\b/u,
  /\bAIza[0-9A-Za-z_-]{30,}/u,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/u,
  /\b(?:password|passwd|pwd|mot de passe|contrase(?:ñ|n)a)\s*(?:is|est|es|=|:)\s*\S{4,}/iu,
];

/** Whether a message seems to carry a password, API key or private key. */
export const looksLikeSecret = (text: string): boolean =>
  SECRET_PATTERNS.some((pattern) => pattern.test(text));

/** "Pasted text.txt", then "Pasted text 2.txt"… for the chip's file name. */
export const pastedFileName = (taken: readonly string[]): string => {
  const base = "Pasted text";
  if (!taken.includes(`${base}.txt`)) {
    return `${base}.txt`;
  }
  let index = 2;
  while (taken.includes(`${base} ${index}.txt`)) {
    index += 1;
  }
  return `${base} ${index}.txt`;
};

const FIRST_HINT = "Ask anything, or hand off some work…";
const COMMANDS_HINT = "Type / for commands, @ to talk to one of your agents";
/** Before the person said what they do: everyday asks, not developer ones. */
const EVERYDAY_HINTS: readonly string[] = [
  "Draft a reply to a customer…",
  "Plan my week around these deadlines…",
  "Summarize this document for me…",
];
const HINTS_PER_WORK = 2;
const MAX_WORK_HINTS = 4;

/**
 * The empty composer's hints, one at a time, for the person's kinds of work
 * (onboarding's picks, first pick first): each kind's first starters
 * ("Draft replies to new questions…"); everyday asks before they picked any.
 */
export const newChatPlaceholders = (
  works: readonly TeamTemplateId[]
): string[] => {
  const ideas = works.flatMap((work) =>
    TEAM_TEMPLATES[work].starters
      .slice(0, HINTS_PER_WORK)
      .map((starter) => `${starter.title}…`)
  );
  const shown =
    ideas.length > 0 ? ideas.slice(0, MAX_WORK_HINTS) : EVERYDAY_HINTS;
  return [FIRST_HINT, ...shown, COMMANDS_HINT];
};

/** After the chat's own "Reply to <whoever answers>…" (chat-screen.tsx). */
export const REPLY_PLACEHOLDERS: readonly string[] = [
  "Ask a follow-up, or / for commands",
];

/** The placeholder for tick `tick` (one tick per few seconds). */
export const rotatingPlaceholder = (
  hints: readonly string[],
  tick: number
): string => hints[((tick % hints.length) + hints.length) % hints.length] ?? "";

// ---- Drafts ------------------------------------------------------------------

const DRAFT_PREFIX = "handoff:chat-draft";
/** The draft of a chat that doesn't exist yet. */
const NEW_CHAT = "new";

/** localStorage key of one person's draft in one chat (or the new one). */
export const chatDraftKey = (userId: string, chatId?: string): string =>
  `${DRAFT_PREFIX}:${userId}:${chatId ?? NEW_CHAT}`;

/**
 * Where a draft is kept. A chat's own draft: localStorage (kept across
 * restarts). The new chat's: this window only (sessionStorage, kept across
 * reloads), so text typed in one window never shows up, half-sent, in a new
 * chat opened in another.
 */
const draftStore = (key: string): Storage =>
  key.endsWith(`:${NEW_CHAT}`) ? sessionStorage : localStorage;

export const readChatDraft = (key: string): string => {
  try {
    return draftStore(key).getItem(key) ?? "";
  } catch {
    return "";
  }
};

export const writeChatDraft = (key: string, text: string): void => {
  try {
    const store = draftStore(key);
    if (text.trim().length > 0) {
      store.setItem(key, text);
    } else {
      store.removeItem(key);
    }
  } catch {
    // Storage is off (private window): the draft just isn't kept.
  }
};

/** What the composer's round button does: send the message, or Stop Handoff. */
export type SubmitMode = "send" | "stop";

/**
 * Stop while Handoff works on this chat and nothing is typed; with text the
 * button sends it (a follow-up Handoff reads on its next turn).
 */
export const submitMode = (state: {
  hasText: boolean;
  working: boolean;
}): SubmitMode => (state.working && !state.hasText ? "stop" : "send");

/** Esc stops Handoff while it works, unless a composer menu takes the key. */
export const escapeStops = (state: {
  menuOpen: boolean;
  working: boolean;
}): boolean => state.working && !state.menuOpen;
