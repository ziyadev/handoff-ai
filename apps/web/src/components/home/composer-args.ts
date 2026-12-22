import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import {
  DEFAULT_REASONING_EFFORT,
  TITLE_MAX,
} from "@handoff/backend/convex/threadModel";
import type { Effort } from "#/components/composer/model-picker.tsx";
import type { ThreadPriority } from "#/components/threads/priority.tsx";
import type { OrchestratorModelOption } from "#/lib/threads.ts";

// What the Home composer sends, and what it reads out of pasted text. Pure.

const WHITESPACE = /\s+/gu;
/** Titles come from the first line, cut at a word near this length. */
const TITLE_SOFT_MAX = Math.min(TITLE_MAX, 120);

/** Thread title from the composer text: its first line, trimmed to fit. */
export const titleFrom = (text: string): string => {
  const firstLine =
    text
      .split("\n")
      .map((line) => line.replace(WHITESPACE, " ").trim())
      .find((line) => line.length > 0) ?? "";
  if (firstLine.length <= TITLE_SOFT_MAX) {
    return firstLine;
  }
  const cut = firstLine.slice(0, TITLE_SOFT_MAX - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > TITLE_SOFT_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
};

const GITHUB_URL =
  /(?:https?:\/\/(?:www\.)?github\.com\/|git@github\.com:)[\w.-]+\/[\w.-]+[^\s<>()"'`]*/iu;
const TRAILING_PUNCTUATION = /[.,;:!?\]}]+$/u;

/** The first GitHub repository, issue or pull request URL in a text. */
export const githubUrlIn = (text: string): string | undefined =>
  GITHUB_URL.exec(text)?.[0].replace(TRAILING_PUNCTUATION, "");

/** Choices behind "More"; undefined = the default. */
export interface ComposerExtras {
  effort?: Effort;
  model?: OrchestratorModelOption;
  priority: ThreadPriority;
}

export const NO_EXTRAS: ComposerExtras = { priority: "none" };

interface HandOffPick {
  attachmentIds: Id<"threadAttachments">[];
  extras: ComposerExtras;
  orchestratorId: Id<"orchestrators"> | undefined;
  /** Picked in the composer; undefined = the lead's default mode. */
  permissionMode: PermissionMode | undefined;
  /** `null` = none on purpose; undefined = Handoff picks. */
  repositoryId: Id<"repositories"> | null | undefined;
  /** `backlog` parks the thread: nobody is woken until it moves out. */
  status: "backlog" | "todo";
}

/**
 * `api.threads.create` args. The whole text is the brief (the creator's first
 * message) unless the title already says all of it. Model and effort go along
 * only when picked; otherwise the orchestrator runs as configured.
 */
export const threadArgs = (text: string, pick: HandOffPick) => {
  const trimmed = text.trim();
  const title = titleFrom(trimmed);
  const { attachmentIds, extras } = pick;
  const { effort, model } = extras;
  return {
    title,
    brief: trimmed === title ? "" : trimmed,
    repositoryId: pick.repositoryId,
    orchestratorId: pick.orchestratorId,
    modelId: model?.id,
    effort: model?.supportsEffort
      ? (effort ?? DEFAULT_REASONING_EFFORT)
      : undefined,
    permissionMode: pick.permissionMode,
    attachmentIds: attachmentIds.length > 0 ? attachmentIds : undefined,
    status: pick.status,
    priority: extras.priority,
  };
};
