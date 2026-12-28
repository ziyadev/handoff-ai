import type { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import type { FormQuestion } from "#/lib/ask-form.ts";
import { actorParticipant } from "#/lib/inbox.ts";
import type { Participant } from "#/lib/thread-types.ts";
import { formatAgoAt, threadParam } from "#/lib/threads.ts";

/**
 * One "needs you" row (Home's panel, from `api.inbox.needsInput`; the Inbox
 * badge counts the same set). Kept apart from home-cards.ts so it loads
 * without the app's queries.
 */
export type NeedsYouKind =
  | "approval"
  | "request"
  | "mention"
  | "pr"
  | "failure"
  | "assignment"
  | "connection";

export interface NeedsYouItem {
  /** The ask's timeline entry (a form's answers name it). */
  activityId?: string;
  /** Pending approval: the approval's timeline row (Approve / Deny act on it). */
  approvalId?: string;
  /** Pending approval: its yes button, phrased for what it does ("Yes, add it"). */
  approveLabel?: string;
  /** A workspace-change approval: the capability approving it needs. */
  capability?: string;
  /** An ask's quick replies (one click answers it). */
  choices?: readonly string[];
  from: Participant;
  fromName: string;
  id: string;
  /** A form's own words. */
  intro?: string;
  kind: NeedsYouKind;
  link: { hash?: string; threadId: string };
  pr?: { additions: number; deletions: number; number: number };
  /** A form's questions (answered in a small dialog). */
  questions?: readonly FormQuestion[];
  text: string;
  /** The thread's Convex id (a reply goes there). */
  threadDocId: Id<"threads">;
  threadKey: string;
  threadTitle: string;
  time: string;
  /** Not seen yet. */
  unread: boolean;
}

export type NeedsInputItem = FunctionReturnType<
  typeof api.inbox.needsInput
>[number];

export const toNeedsYou = (
  item: NeedsInputItem,
  now: number
): NeedsYouItem => ({
  id: item._id,
  kind: item.kind,
  from: actorParticipant(item.actor),
  fromName: item.actor.name,
  // An approval reads as its plain question (approvalPlain.ts).
  text: item.headline ?? item.title,
  threadKey: item.threadKey,
  threadTitle: item.threadTitle,
  threadDocId: item.threadId,
  link: {
    threadId: threadParam(item.threadKey),
    hash: item.activityId ? `activity-${item.activityId}` : undefined,
  },
  ...(item.kind === "approval" && item.activityId
    ? { approvalId: item.activityId }
    : {}),
  ...(item.capability ? { capability: item.capability } : {}),
  ...(item.approveLabel ? { approveLabel: item.approveLabel } : {}),
  ...(item.choices ? { choices: item.choices } : {}),
  ...(item.questions
    ? {
        questions: item.questions,
        activityId: item.activityId,
        intro: item.intro ?? item.title,
      }
    : {}),
  time: formatAgoAt(item.createdAt, now),
  unread: item.unread,
});
