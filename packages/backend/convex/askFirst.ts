// A role's ask-first list: what its workers stop and ask a person about
// before doing (threadModel.askFirstRule). Plain words that fit any kind of
// work (writing, research, video, code), never one tool or field. Pure
// module: the web app imports it too.

export const MAX_ASK_FIRST = 10;
export const ASK_FIRST_ITEM_MAX = 120;

/** What a new role asks a person about first. */
export const DEFAULT_ASK_FIRST: readonly string[] = [
  "spending money",
  "deleting things",
  "sending anything to people outside",
];
