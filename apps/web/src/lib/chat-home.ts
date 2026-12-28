// Pure helpers of the Home chat's page: the suggestions under the empty
// composer, short durations, and where each task's card sits in a chat.

import type { TeamTemplateId } from "@handoff/backend/convex/teamTemplateModel";
import { TEAM_TEMPLATES } from "@handoff/backend/convex/teamTemplateModel";
import { CHAT_SUGGESTIONS, chatPreview } from "./chats.ts";

const SECOND_MS = 1000;
const MINUTE_S = 60;
const HOUR_S = 3600;
const MAX_SUGGESTIONS = 4;
const MAX_RESERVED_IDEAS = 2;
const MARKDOWN_LINK = /\[(?<label>[^\]\n]+)\]\([^)\s]*\)/gu;

export type SuggestionKind =
  | "changes"
  | "tests"
  | "explain"
  | "needs"
  | "running"
  | "idea";

export interface ChatSuggestion {
  /** `new-team`: opens New team (prefilled with `text`) instead of the composer. */
  action?: "new-team";
  /** The line under the title (a folder name, a count). */
  detail: string;
  id: string;
  kind: SuggestionKind;
  /** The folder the chat should look at, when it is about one. */
  repositoryId?: string;
  /** A starter for this kind of work (its icon). */
  template?: TeamTemplateId;
  /** What it fills the composer with. */
  text: string;
  title: string;
}

export interface SuggestionFolder {
  _id: string;
  /** A git repository (false: a plain folder, no history or tests). */
  code?: boolean;
  name: string;
}

interface SuggestionInput {
  /** Recent folders first. */
  folders: readonly SuggestionFolder[];
  /** Items waiting on the person. */
  needsYou: number;
  /** onboarding's "Something else" (offers to draft a team for it). */
  otherWork?: string;
  /** Agent sessions working now. */
  running: number;
  /** The kinds of work picked in onboarding, first pick first. */
  works?: readonly TeamTemplateId[];
}

const RUNNING_IDEA = "What's running?";

const genericSuggestions = (): ChatSuggestion[] =>
  CHAT_SUGGESTIONS.map((suggestion) => ({
    id: `idea-${suggestion.label}`,
    kind: "idea",
    title: suggestion.label,
    detail: suggestion.detail,
    text: suggestion.text,
  }));

const starterIdea = (
  work: TeamTemplateId,
  index: number
): ChatSuggestion | undefined => {
  const starter = TEAM_TEMPLATES[work].starters[index];
  return starter
    ? {
        id: `idea-${work}-${starter.title}`,
        kind: "idea",
        template: work,
        title: starter.title,
        detail: starter.detail,
        text: starter.text,
      }
    : undefined;
};

/** Each team's first idea, then their second ones, and so on. */
const teamIdeas = (works: readonly TeamTemplateId[]): ChatSuggestion[] => {
  const ideas: ChatSuggestion[] = [];
  const most = Math.max(
    0,
    ...works.map((work) => TEAM_TEMPLATES[work].starters.length)
  );
  for (let index = 0; index < most; index += 1) {
    for (const work of works) {
      const idea = starterIdea(work, index);
      if (idea) {
        ideas.push(idea);
      }
    }
  }
  return ideas;
};

const CLIP_OTHER = 48;

/** "Set up a team for …": New team, prefilled with what they wrote. */
const setUpTeamIdea = (otherWork: string | undefined): ChatSuggestion => {
  const other = otherWork?.trim() ?? "";
  if (other) {
    const clipped =
      other.length > CLIP_OTHER ? `${other.slice(0, CLIP_OTHER - 1)}…` : other;
    return {
      id: "new-team-other",
      kind: "idea",
      action: "new-team",
      title: "Set up a team for it",
      detail: clipped,
      text: other,
    };
  }
  return {
    id: "new-team",
    kind: "idea",
    action: "new-team",
    title: "Set up a team for your work",
    detail: "Support, sales, content and more",
    text: "",
  };
};

/**
 * The ideas for the person's kinds of work, then "What's running?". With no
 * kind picked: setting up a team first, then the general ideas.
 */
const ideasFor = (
  works: readonly TeamTemplateId[],
  otherWork: string | undefined
): ChatSuggestion[] => {
  const general = genericSuggestions();
  const running = general.filter((idea) => idea.title === RUNNING_IDEA);
  const own = otherWork?.trim() ? [setUpTeamIdea(otherWork)] : [];
  if (works.length === 0) {
    return [
      setUpTeamIdea(otherWork),
      ...general.filter((idea) => idea.title !== RUNNING_IDEA),
      ...running,
    ];
  }
  return [...teamIdeas(works), ...own, ...running];
};

/**
 * Code ideas (history, tests) fit people who build software: they picked
 * that kind of work, or picked none (a developer who skipped it).
 */
const buildsSoftware = (works: readonly TeamTemplateId[]): boolean =>
  works.length === 0 || works.includes("software");

/**
 * What to suggest about the most recent folder: history and tests for a git
 * repository of someone who builds software, else what's in it.
 */
const firstFolderIdeas = (
  folder: SuggestionFolder,
  works: readonly TeamTemplateId[]
): ChatSuggestion[] => {
  if (folder.code === false || !buildsSoftware(works)) {
    return [
      {
        id: `explain-${folder._id}`,
        kind: "explain",
        title: `Summarize what's in ${folder.name}`,
        detail: folder.name,
        repositoryId: folder._id,
        text: `Take a look at ${folder.name} and summarize what's in it.`,
      },
    ];
  }
  return [
    {
      id: `changes-${folder._id}`,
      kind: "changes",
      title: `Summarize what changed in ${folder.name}`,
      detail: folder.name,
      repositoryId: folder._id,
      text: `Summarize what changed recently in ${folder.name}.`,
    },
    {
      id: `tests-${folder._id}`,
      kind: "tests",
      title: `Fix failing tests in ${folder.name}`,
      detail: folder.name,
      repositoryId: folder._id,
      text: `Run the tests in ${folder.name} and fix whatever fails.`,
    },
  ];
};

/**
 * Up to four starters tied to what the person has: their folders (history
 * and tests only for git repositories), what waits on them, what runs, and
 * ideas for their kind of work. A new workspace gets those ideas alone.
 */
export const homeSuggestions = ({
  folders,
  needsYou,
  otherWork,
  running,
  works = [],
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
    picks.push(...firstFolderIdeas(first, works));
  }
  if (second) {
    picks.push(
      buildsSoftware(works)
        ? {
            id: `explain-${second._id}`,
            kind: "explain",
            title: `Explain how ${second.name} is put together`,
            detail: second.name,
            repositoryId: second._id,
            text: `Take a look at ${second.name} and tell me how it's put together.`,
          }
        : {
            id: `explain-${second._id}`,
            kind: "explain",
            title: `Summarize what's in ${second.name}`,
            detail: second.name,
            repositoryId: second._id,
            text: `Take a look at ${second.name} and summarize what's in it.`,
          }
    );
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
  const ideas = ideasFor(works, otherWork).filter(
    (idea) => !(idea.title === RUNNING_IDEA && running > 0)
  );
  // Ideas for the person's own work always keep a place (two at most).
  const reserved = Math.min(
    ideas.length,
    MAX_RESERVED_IDEAS,
    Math.max(1, works.length)
  );
  const context = picks.slice(0, MAX_SUGGESTIONS - reserved);
  return [...context, ...ideas].slice(0, MAX_SUGGESTIONS);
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
