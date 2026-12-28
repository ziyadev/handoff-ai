import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";

// The Home chat's living task cards and its "Where are we?" summary
// (`packages/backend/convex/taskCards.ts`): one card per task, built from
// the task's data, that updates in place.

type ForChat = NonNullable<FunctionReturnType<typeof api.taskCards.forChat>>;

export type TaskCardData = ForChat["cards"][number];
export type ChatOverview = ForChat["overview"];
export type CardStatus = TaskCardData["status"];

export const taskCardsQuery = (chatId: Id<"threads"> | undefined) =>
  convexQuery(api.taskCards.forChat, chatId ? { chatId } : "skip");

/** The DOM id of a task's card (the summary's rows scroll to it). */
export const taskCardId = (key: string): string => `task-card-${key}`;

/** "What's happening?", "where are we", "what should I do": the summary opens. */
const ASKS_WHERE =
  /\b(?:what(?:'s| is) (?:happening|going on|next)|where (?:are we|we are)|what (?:should|do) i do|what did (?:he|it|you|they) do|i don'?t understand|status\b|any updates?)/iu;

export const asksWhereWeAre = (text: string | undefined): boolean =>
  Boolean(text && ASKS_WHERE.test(text));
