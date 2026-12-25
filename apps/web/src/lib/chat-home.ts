// Pure helpers of the Home chat's page: the suggestions under the empty
// composer, short durations, and where each task's card sits in a chat.

import { CHAT_SUGGESTIONS, chatPreview } from "./chats.ts";

const SECOND_MS = 1000;
const MINUTE_S = 60;
const HOUR_S = 3600;
const MAX_SUGGESTIONS = 4;
const PATH_SEPARATORS = /[\\/]+/u;
const MARKDOWN_LINK = /\[(?<label>[^\]\n]+)\]\([^)\s]*\)/gu;

export type SuggestionKind =
  | "changes"
  | "tests"
  | "explain"
  | "needs"
  | "running"
  | "idea";

export interface ChatSuggestion {
  /** The line under the title (a folder name, a count). */
  detail: string;
  id: string;
  kind: SuggestionKind;
  /** The folder the chat should look at, when it is about one. */
  repositoryId?: string;
  /** What it fills the composer with. */
  text: string;
  title: string;
}

export interface SuggestionFolder {
  _id: string;
  name: string;
}

interface SuggestionInput {
  /** Recent folders first. */
  folders: readonly SuggestionFolder[];
  /** Items waiting on the person. */
  needsYou: number;
  /** Agent sessions working now. */
  running: number;
}

const GENERIC_DETAIL: Record<string, string> = {
  "Explain a folder": "Get the lay of a project",
  "Fix a bug": "Describe it, Handoff hands it off",
  "Plan a feature": "Think it through together",
  "What's running?": "Ask about your agents",
};

const genericSuggestions = (): ChatSuggestion[] =>
  CHAT_SUGGESTIONS.map((suggestion) => ({
    id: `idea-${suggestion.label}`,
    kind: "idea",
    title: suggestion.label,
    detail: GENERIC_DETAIL[suggestion.label] ?? "",
    text: suggestion.text,
  }));

/**
 * Up to four starters tied to what the person has: their folders, what waits
 * on them and what runs. Falls back to general ideas for a new workspace.
 */
export const homeSuggestions = ({
  folders,
  needsYou,
  running,
}: SuggestionInput): ChatSuggestion[] => {
  const picks: ChatSuggestion[] = [];
  const [first, second] = folders;
  if (needsYou > 0) {
    picks.push({
      id: "needs",
      kind: "needs",
      title: "Walk me through what needs me",
      detail: `${needsYou} waiting on you`,
      text: "What's waiting on me right now? Walk me through it, most urgent first.",
    });
  }
  if (first) {
    picks.push(
      {
        id: `changes-${first._id}`,
        kind: "changes",
        title: `Summarize what changed in ${first.name}`,
        detail: first.name,
        repositoryId: first._id,
        text: `Summarize what changed recently in ${first.name}.`,
      },
      {
        id: `tests-${first._id}`,
        kind: "tests",
        title: `Fix failing tests in ${first.name}`,
        detail: first.name,
        repositoryId: first._id,
        text: `Run the tests in ${first.name} and fix whatever fails.`,
      }
    );
  }
  if (second) {
    picks.push({
      id: `explain-${second._id}`,
      kind: "explain",
      title: `Explain how ${second.name} is put together`,
      detail: second.name,
      repositoryId: second._id,
      text: `Take a look at ${second.name} and tell me how it's put together.`,
    });
  }
  if (running > 0) {
    picks.push({
      id: "running",
      kind: "running",
      title: "What are my agents doing?",
      detail: `${running} working now`,
      text: "What are my agents working on right now?",
    });
  }
  for (const idea of genericSuggestions()) {
    if (picks.length >= MAX_SUGGESTIONS) {
      break;
    }
    const taken =
      (idea.title === "Explain a folder" && first !== undefined) ||
      (idea.title === "What's running?" && running > 0);
    if (!taken) {
      picks.push(idea);
    }
  }
  return picks.slice(0, MAX_SUGGESTIONS);
};

/** A short duration: "8s", "4m", "1h 12m". */
export const shortDuration = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / SECOND_MS));
  if (total < MINUTE_S) {
    return `${total}s`;
  }
  if (total < HOUR_S) {
    return `${Math.floor(total / MINUTE_S)}m`;
  }
  const hours = Math.floor(total / HOUR_S);
  const minutes = Math.floor((total % HOUR_S) / MINUTE_S);
  return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
};

/** The last part of a folder path ("C:\\code\\app" -> "app"). */
export const folderTail = (path: string): string => {
  const parts = path.split(PATH_SEPARATORS).filter(Boolean);
  return parts.at(-1) ?? path;
};

/**
 * Where each task's card goes in a chat: once, under the reply that started
 * it. That is Handoff's first message at or after the task's creation (the
 * `create_task` call runs in the turn that then answers); `replies` are only
 * Handoff's messages, oldest first. Later replies that just mention the task
 * get no card of their own (their HND-n stays a link). A task whose reply
 * isn't posted yet is `pending` (shown at the end, where the reply arrives).
 * Each list keeps the tasks oldest first.
 */
export const placeTasks = <T extends { createdAt: number }>(
  replies: readonly { id: string; time: number }[],
  tasks: readonly T[]
): { after: Map<string, T[]>; pending: T[] } => {
  const after = new Map<string, T[]>();
  const pending: T[] = [];
  const sorted = [...tasks].sort((a, b) => a.createdAt - b.createdAt);
  for (const task of sorted) {
    const reply = replies.find((entry) => entry.time >= task.createdAt);
    if (reply === undefined) {
      pending.push(task);
      continue;
    }
    const list = after.get(reply.id);
    if (list) {
      list.push(task);
    } else {
      after.set(reply.id, [task]);
    }
  }
  return { after, pending };
};

/** A chat's last message as one plain line: links keep only their label. */
export const recentPreview = (text: string | null | undefined): string =>
  text ? chatPreview(text.replace(MARKDOWN_LINK, "$<label>")) : "";
