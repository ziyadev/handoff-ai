import type {
  MentionInput,
  MentionRef,
  MentionType,
} from "@handoff/backend/convex/mentionModel";
import { assignHandles, handlesIn } from "@handoff/backend/convex/mentionModel";

// @-mentions of things in the workspace (an app today; tasks, routines and
// folders later): what the composer's picker lists, the `@handle` each one
// gets, and the typed references a message is sent with (the backend's
// mentionModel.ts stores and checks them). One list per workspace, so the
// composer that inserts `@expenses` and the send that reads it agree.

/** Something a message can mention, as the picker and the chips show it. */
export interface EntityMentionable {
  /** The app's accent (its icon tile). */
  accent?: string;
  /** One line under the name in the picker. */
  detail?: string;
  /** Typed after `@` (unique in the workspace). */
  handle: string;
  /** The app's icon name. */
  icon?: string;
  id: string;
  label: string;
  type: MentionType;
}

/** A message's stored mention (what the chip in the sent message shows). */
export type MessageMention = MentionRef;

/** The fields of an Apps list row the picker reads. */
export interface MentionableApp {
  _id: string;
  app?: { accent: string; description: string; icon: string };
  createdAt: number;
  title: string;
}

/**
 * Each app as a mentionable, in the order given (the Apps list: used last
 * first). Handles are given oldest app first, so an app's handle stays put
 * when a newer one with the same name comes along; `reserved` keeps agents'
 * handles for the agents.
 */
export const appMentionables = (
  apps: readonly MentionableApp[],
  reserved: Iterable<string> = []
): EntityMentionable[] => {
  const oldestFirst = [...apps].sort(
    (a, b) => a.createdAt - b.createdAt || a._id.localeCompare(b._id)
  );
  const handles = new Map(
    assignHandles(
      oldestFirst.map((app) => ({ id: app._id, label: app.title })),
      reserved
    ).map(({ handle, item }) => [item.id, handle])
  );
  return apps.map((app) => ({
    type: "app",
    id: app._id,
    handle: handles.get(app._id) ?? app._id,
    label: app.title,
    ...(app.app
      ? {
          accent: app.app.accent,
          detail: app.app.description,
          icon: app.app.icon,
        }
      : {}),
  }));
};

const WORD_SPLIT = /[\s-]+/u;

/** Matches for `@query`: handle or a word of the name starting with it, then names containing it. */
export const filterEntityMentionables = (
  items: readonly EntityMentionable[],
  query: string,
  limit = 8
): EntityMentionable[] => {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) {
    return items.slice(0, limit);
  }
  const starts: EntityMentionable[] = [];
  const inside: EntityMentionable[] = [];
  for (const item of items) {
    const name = item.label.toLowerCase();
    if (
      item.handle.startsWith(needle) ||
      name.split(WORD_SPLIT).some((word) => word.startsWith(needle))
    ) {
      starts.push(item);
    } else if (name.includes(needle)) {
      inside.push(item);
    }
  }
  return [...starts, ...inside].slice(0, limit);
};

/** The mentionables `@mentioned` in the text, in list order. */
export const mentionedEntities = (
  text: string,
  items: readonly EntityMentionable[]
): EntityMentionable[] => {
  const handles = handlesIn(text);
  return handles.size === 0
    ? []
    : items.filter((item) => handles.has(item.handle));
};

/** What a message is sent with: a typed reference for each `@handle` in it. */
export const mentionInputsIn = (
  text: string,
  items: readonly EntityMentionable[]
): MentionInput[] =>
  mentionedEntities(text, items).map((item) => ({
    type: item.type,
    id: item.id,
    handle: item.handle,
  }));

/** `{ mentions }` for a send, or nothing when the text mentions nothing. */
export const mentionsArg = (
  text: string,
  items: readonly EntityMentionable[]
): { mentions?: MentionInput[] } => {
  const mentions = mentionInputsIn(text, items);
  return mentions.length > 0 ? { mentions } : {};
};
