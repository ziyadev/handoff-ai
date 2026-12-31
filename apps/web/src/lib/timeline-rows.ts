import type { Activity, MessageActivity } from "#/lib/thread-types.ts";

// Which rows the timeline draws and how they join up: replies being written
// next to the messages they turn into, and messages that share one header.

/** An entry's stable key: an optimistic send keeps it when its real row replaces it. */
export const activityKey = (item: Activity): string =>
  item.clientKey ?? item.id;

// ---- Replies being written ------------------------------------------------------

/** A reply that stopped streaming waits this long for its message. */
export const DRAFT_HOLD_MS = 800;

export interface DraftSlot {
  /** The last entry's key when the reply started; its message comes after. */
  afterKey?: string;
  agentId: string;
  /** When the reply stopped streaming without a message (epoch ms). */
  goneAt?: number;
  /** The row's key, kept by the message that takes its place. */
  key: string;
  /** The message it became. */
  messageId?: string;
  /** The agent's live row still holds the text of the posted message. */
  stale?: boolean;
  startedAt: number;
}

/**
 * The author's first message after the entry keyed `afterKey`. When that
 * entry is gone from the window nothing counts: an older message must never
 * take the reply's place.
 */
const messageAfter = (
  activities: readonly Activity[],
  agentId: string,
  afterKey: string | undefined
): Activity | undefined => {
  const after =
    afterKey === undefined
      ? -1
      : activities.map(activityKey).lastIndexOf(afterKey);
  if (afterKey !== undefined && after === -1) {
    return;
  }
  for (let index = after + 1; index < activities.length; index += 1) {
    const item = activities[index];
    if (item?.type === "message" && item.authorId === agentId) {
      return item;
    }
  }
};

/** A slot after a change: itself when nothing changed, null when it is over. */
const nextSlot = (
  slot: DraftSlot,
  activities: readonly Activity[],
  active: boolean,
  now: number
): DraftSlot | null => {
  if (slot.messageId !== undefined) {
    return slot.stale && !active ? { ...slot, stale: false } : slot;
  }
  const message = messageAfter(activities, slot.agentId, slot.afterKey);
  if (message) {
    return { ...slot, goneAt: undefined, messageId: message.id, stale: true };
  }
  if (active) {
    return slot.goneAt === undefined ? slot : { ...slot, goneAt: undefined };
  }
  if (slot.goneAt === undefined) {
    return { ...slot, goneAt: now };
  }
  return now - slot.goneAt < DRAFT_HOLD_MS ? slot : null;
};

/**
 * The reply rows after a change: one opens when an agent starts writing,
 * becomes its message when that lands, and goes after DRAFT_HOLD_MS when
 * none does. Returns `slots` itself when nothing changed.
 */
export const nextDraftSlots = (
  slots: readonly DraftSlot[],
  {
    activities,
    now,
    writing,
  }: {
    activities: readonly Activity[];
    now: number;
    /** Agents whose reply is streaming in. */
    writing: ReadonlySet<string>;
  }
): readonly DraftSlot[] => {
  const next = slots.flatMap(
    (slot) => nextSlot(slot, activities, writing.has(slot.agentId), now) ?? []
  );
  // Open replies, and posted ones whose text the live row still holds.
  const busy = new Set(
    next
      .filter((slot) => slot.messageId === undefined || slot.stale)
      .map((slot) => slot.agentId)
  );
  const last = activities.at(-1);
  for (const agentId of writing) {
    if (!busy.has(agentId)) {
      next.push({
        agentId,
        afterKey: last ? activityKey(last) : undefined,
        key: `reply:${agentId}:${now}`,
        startedAt: now,
      });
    }
  }
  const same =
    next.length === slots.length &&
    next.every((slot, index) => slot === slots[index]);
  return same ? slots : next;
};

/**
 * After its reply stops streaming, an agent still counts as writing this
 * long: its message lands and its turn wraps up meanwhile, and its "working"
 * row must not flash up under the reply in between.
 */
export const WRITING_LINGER_MS = 2000;

/**
 * Agents writing now, or until WRITING_LINGER_MS after they stopped.
 * `lastWriting` (agent id -> when last seen writing) is updated in place.
 */
export const lingeringWriters = (
  lastWriting: Map<string, number>,
  writingNow: Iterable<string>,
  now: number
): Set<string> => {
  for (const id of writingNow) {
    lastWriting.set(id, now);
  }
  const writers = new Set<string>();
  for (const [id, at] of lastWriting) {
    if (now - at < WRITING_LINGER_MS) {
      writers.add(id);
    } else {
      lastWriting.delete(id);
    }
  }
  return writers;
};

// ---- Who a chat's typing rows may show ---------------------------------------------

/**
 * The agents a chat may show a typing row for: whoever answers it now
 * (`answeringKey`, chats.get) and anyone just written to. Undefined (no
 * limit) until the chat knows who answers.
 */
export const chatTypingKeys = (
  answeringKey: string | undefined,
  asked: ReadonlyMap<string, number>
): ReadonlySet<string> | undefined =>
  answeringKey === undefined
    ? undefined
    : new Set([answeringKey, ...asked.keys()]);

/**
 * The typing rows to draw. A row whose reply streams in is drawn by the
 * reply instead (`writing`). A row for an agent outside `only` (the one that
 * just handed the chat over) goes at once: no minimum time on screen and no
 * exit fade, so it never sits next to the new speaker's row.
 */
export const drawnTypingRows = <Row extends { key: string }>(
  rows: readonly Row[],
  writing: ReadonlySet<string>,
  only: ReadonlySet<string> | undefined
): Row[] =>
  rows.filter(
    (row) => !writing.has(row.key) && (only === undefined || only.has(row.key))
  );

/** Events after the viewer's message that end the wait for a reply. */
const ENDS_WAIT = new Set<string>([
  "escalated",
  "stopped",
  "browser-signin",
  "browser-connect",
]);

/**
 * The viewer's last message is still unanswered: nobody wrote or posted
 * after it, and no event since says the turn ended or waits on the viewer. Bookkeeping in
 * between (the message routed, someone joined, a memory saved) doesn't end
 * the wait, so the thinking row doesn't drop when such a row lands.
 */
export const awaitsReply = (
  activities: readonly Activity[],
  viewerId: string
): boolean => {
  for (let index = activities.length - 1; index >= 0; index -= 1) {
    const item = activities[index];
    if (item?.type === "message") {
      return item.authorId === viewerId;
    }
    // Anything else an agent posts (a task card, an approval) answers it.
    if (item?.type !== "event" || ENDS_WAIT.has(item.kind)) {
      return false;
    }
  }
  return false;
};

/**
 * Whether a chat's thinking row holds the slot: the viewer's message waits
 * for a reply (awaitsReply), and it went to whoever answers the chat
 * (`answerer`), not to someone else by @mention (that one's own row shows).
 * A plain follow-up counts: its answerer has no live row until the server
 * starts the turn, so without this the slot would sit empty for that round
 * trip and the live row would then fade in as a second start.
 */
export const awaitsChatReply = (
  activities: readonly Activity[],
  viewerId: string,
  asked: ReadonlyMap<string, number>,
  answerer: string | null | undefined
): boolean =>
  [...asked.keys()].every((key) => key === answerer) &&
  awaitsReply(activities, viewerId);

/**
 * Whether the slot's "thinking" row (the message just sent, nobody's live
 * row up yet) shows: wanted, and neither a live row on screen nor a reply
 * streaming in speaks for whoever answers. It stays until one does, so the
 * slot is never empty between the send and the first word, also while a
 * live row waits out its show delay.
 */
export const showsPendingRow = (
  wanted: boolean,
  rows: readonly { state: "shown" | "exiting" }[],
  speaking: number
): boolean =>
  wanted && speaking === 0 && !rows.some((row) => row.state === "shown");

// ---- Shared headers ---------------------------------------------------------------

/** Messages further apart than this get their own header. */
const SAME_GROUP_MS = 5 * 60 * 1000;

/** Whether `item` continues the message right above it (same author, soon after). */
export const continuesMessage = (
  previous: Activity | undefined,
  item: Pick<MessageActivity, "authorId" | "time">
): boolean =>
  previous?.type === "message" &&
  previous.authorId === item.authorId &&
  item.time - previous.time < SAME_GROUP_MS;

// ---- Entrances ------------------------------------------------------------------

/**
 * Remembers which rows were there, so only ones added at the end ease in:
 * not the first load, nor older ones loaded above.
 */
export const createEntrances = () => {
  const seen = new Map<string, boolean>();
  return (keys: readonly string[]): ReadonlyMap<string, boolean> => {
    const first = seen.size === 0;
    let afterKnown = false;
    for (const key of keys) {
      if (seen.has(key)) {
        afterKnown = true;
      } else {
        seen.set(key, !first && afterKnown);
      }
    }
    return seen;
  };
};

// ---- Who answers ------------------------------------------------------------------

const MENTIONED = /(?:^|\s)@(?<handle>[\w-]+)/gu;

interface Answerer {
  handle: string;
  id: string;
  isLead?: boolean;
  kind: string;
  orchestratorId?: string;
  status: string;
}

/**
 * The orchestrators a message wakes (convex/threads.ts wakeTargets), so they
 * can show as thinking the moment it is sent: the ones it mentions, the
 * owners of the workers it mentions, or the lead when it mentions nobody. A
 * parked thread is answered by its lead only.
 */
export const answerersOf = (
  text: string,
  agents: readonly Answerer[],
  parked: boolean
): string[] => {
  const lead = agents.find(
    (agent) => agent.kind === "orchestrator" && agent.isLead
  );
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const handles = [...text.matchAll(MENTIONED)].map((match) =>
    (match.groups?.handle ?? "").toLowerCase()
  );
  const mentioned = agents.filter((agent) => handles.includes(agent.handle));
  const found = new Set<Answerer | undefined>();
  for (const agent of mentioned) {
    if (agent.kind === "orchestrator") {
      found.add(agent);
      continue;
    }
    const owner = byId.get(agent.orchestratorId ?? "");
    found.add(owner && owner.status !== "paused" ? owner : lead);
  }
  if (handles.length === 0) {
    found.add(lead);
  }
  return [...found].flatMap((agent) =>
    agent && agent.status !== "paused" && (!parked || agent.isLead)
      ? [agent.id]
      : []
  );
};

// ---- New since the last visit ------------------------------------------------------

const isBy = (item: Activity, id: string) =>
  ("authorId" in item && item.authorId === id) ||
  (item.type === "event" && item.actorId === id);

/** The first entry someone else posted after `seenAt`; none on a first visit. */
export const firstUnseen = (
  activities: readonly Activity[],
  seenAt: number | undefined,
  viewerId: string
): string | undefined =>
  seenAt === undefined
    ? undefined
    : activities.find((item) => item.time > seenAt && !isBy(item, viewerId))
        ?.id;

export const unseenCount = (
  activities: readonly Activity[],
  seenAt: number | undefined,
  viewerId: string
): number =>
  seenAt === undefined
    ? 0
    : activities.filter((item) => item.time > seenAt && !isBy(item, viewerId))
        .length;

// ---- Quiet entries ----------------------------------------------------------------

/** This many bookkeeping entries in a row fold into one line. */
const FOLD_FROM = 3;
/** Events a person should notice (an agent changing its own files included). */
const LOUD_EVENTS = new Set([
  "escalated",
  "plan-finished",
  "stopped",
  "self-update",
  "memory",
  "team-created",
]);

export type QuietActivity = Extract<Activity, { type: "delegation" | "event" }>;

/** Bookkeeping: status changes, links, joins, delegations. */
export const isQuiet = (item: Activity): item is QuietActivity =>
  item.type === "delegation" ||
  (item.type === "event" && !LOUD_EVENTS.has(item.kind));

/**
 * Splits the entries into single ones and runs of quiet ones to fold. A run
 * ends at anything said or asked, at `stands` (an entry that must keep its own
 * row) and at the first new entry, so the "New" line falls between rows.
 */
export const foldQuiet = (
  activities: readonly Activity[],
  stands: (item: Activity) => boolean,
  newId?: string
): (Activity | QuietActivity[])[] => {
  const rows: (Activity | QuietActivity[])[] = [];
  let run: QuietActivity[] = [];
  const close = () => {
    if (run.length >= FOLD_FROM) {
      rows.push(run);
    } else {
      rows.push(...run);
    }
    run = [];
  };
  for (const item of activities) {
    if (item.id === newId) {
      close();
    }
    if (isQuiet(item) && !stands(item)) {
      run.push(item);
    } else {
      close();
      rows.push(item);
    }
  }
  close();
  return rows;
};

/** The viewer's own message `back` steps from the latest (0), for Up in the composer. */
export const sentMessage = (
  activities: readonly Activity[],
  viewerId: string,
  back: number
): string | undefined => {
  let left = back;
  for (let index = activities.length - 1; index >= 0; index -= 1) {
    const item = activities[index];
    if (item?.type === "message" && item.authorId === viewerId) {
      if (left === 0) {
        return item.body;
      }
      left -= 1;
    }
  }
};

/** Entries a thread paints first: more than a tall screen shows. */
const OPENING_ROWS = 20;
/** Entries kept above the one it opens at. */
const OPENING_ROOM = 8;

/** Where the first paint starts: the end of the thread, or above the earliest of `ids`. */
export const openingStart = (
  activities: readonly { id: string }[],
  ids: readonly (string | undefined)[]
): number => {
  let start = activities.length - OPENING_ROWS;
  for (const id of ids) {
    const at = id ? activities.findIndex((item) => item.id === id) : -1;
    if (at !== -1) {
      start = Math.min(start, at - OPENING_ROOM);
    }
  }
  return Math.max(0, start);
};

/** What changes while an agent works, and no entry of the timeline shows. */
const LIVE_FIELDS: ReadonlySet<string> = new Set([
  "activity",
  "activityElapsed",
  "activityStartedAt",
  "cost",
  "lastActive",
  "live",
  "status",
]);

const sameFace = (a: object, b: object): boolean => {
  const before = Object.entries(a).filter(([key]) => !LIVE_FIELDS.has(key));
  const after = new Map(
    Object.entries(b).filter(([key]) => !LIVE_FIELDS.has(key))
  );
  return (
    before.length === after.size &&
    before.every(
      ([key, value]) => after.has(key) && Object.is(after.get(key), value)
    )
  );
};

/** Whether two participant maps hold the same people and agents, whatever they do now. */
export const sameFaces = (
  a: ReadonlyMap<string, object>,
  b: ReadonlyMap<string, object>
): boolean =>
  a.size === b.size &&
  [...a].every(([id, participant]) => {
    const other = b.get(id);
    return (
      other !== undefined &&
      (other === participant || sameFace(participant, other))
    );
  });
