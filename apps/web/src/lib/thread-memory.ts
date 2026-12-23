// What this browser remembers about each thread for the signed-in person: the
// unsent message, where they were reading and which panels were open. Kept in
// localStorage, so it survives switching threads, reloads and restarts.

/** Where the reader was when they left, if not at the end. */
export interface ReadingPlace {
  /** When they left (epoch ms). */
  at: number;
  /** The entry at the top of the view. */
  id: string;
  /** How far its top was above the view's top, in px. */
  offset: number;
  /** How far up the timeline had loaded (lib/timeline-window.ts). */
  window: { before: number[]; from?: number };
}

export interface ThreadMemory {
  /** The message being written. */
  draft?: string;
  /** Whether the "In this thread" panel was folded to its rail. */
  panelCollapsed?: boolean;
  place?: ReadingPlace;
  /** The newest entry's time when the reader last had the end in view. */
  seenAt?: number;
  /** The open session sheet (`?session=`). */
  session?: string;
}

interface StoredMemory extends ThreadMemory {
  usedAt: number;
}

type Entries = Record<string, StoredMemory>;

const MAX_THREADS = 100;
const WRITE_DELAY_MS = 250;
/** After this long a thread opens at its newest entry again. */
const PLACE_TTL_MS = 24 * 60 * 60 * 1000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const asText = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

const asPlace = (value: unknown): ReadingPlace | undefined => {
  if (!(isRecord(value) && isRecord(value.window))) {
    return;
  }
  const at = asNumber(value.at);
  const id = asText(value.id);
  const { before } = value.window;
  if (at === undefined || id === undefined || !Array.isArray(before)) {
    return;
  }
  return {
    at,
    id,
    offset: asNumber(value.offset) ?? 0,
    window: {
      before: before.filter((item) => asNumber(item) !== undefined),
      from: asNumber(value.window.from),
    },
  };
};

/** Reads stored entries, dropping anything malformed. */
export const parseMemory = (raw: string | null): Entries => {
  let stored: unknown;
  try {
    stored = JSON.parse(raw ?? "{}");
  } catch {
    return {};
  }
  if (!isRecord(stored)) {
    return {};
  }
  const entries: Entries = {};
  for (const [id, value] of Object.entries(stored)) {
    if (isRecord(value)) {
      entries[id] = {
        draft: asText(value.draft),
        panelCollapsed:
          typeof value.panelCollapsed === "boolean"
            ? value.panelCollapsed
            : undefined,
        place: asPlace(value.place),
        seenAt: asNumber(value.seenAt),
        session: asText(value.session),
        usedAt: asNumber(value.usedAt) ?? 0,
      };
    }
  }
  return entries;
};

/** The most recently used threads; ones with an unsent message go last. */
export const trimMemory = (entries: Entries, max = MAX_THREADS): Entries => {
  const all = Object.entries(entries);
  if (all.length <= max) {
    return entries;
  }
  const worth = ([, entry]: [string, StoredMemory]) =>
    entry.usedAt + (entry.draft ? Number.MAX_SAFE_INTEGER / 2 : 0);
  return Object.fromEntries(
    all.sort((a, b) => worth(b) - worth(a)).slice(0, max)
  );
};

const storageKey = (userId: string) => `handoff:thread-memory:${userId}`;

const readStored = (userId: string): Entries => {
  try {
    return parseMemory(localStorage.getItem(storageKey(userId)));
  } catch {
    // Storage is off (private window): remembered until the page closes.
    return {};
  }
};

const createMemory = (userId: string) => {
  let entries = readStored(userId);
  /** Only the fields set here since the last write, so other tabs keep theirs. */
  const changed = new Map<string, StoredMemory>();
  let timer: number | undefined;
  /** Another tab wrote since `entries` was read. */
  let stale = false;
  const readMerged = (): Entries => {
    const merged = readStored(userId);
    for (const [id, patch] of changed) {
      merged[id] = { ...merged[id], ...patch };
    }
    return merged;
  };
  const current = (): Entries => {
    if (stale) {
      stale = false;
      entries = readMerged();
    }
    return entries;
  };
  const flush = () => {
    window.clearTimeout(timer);
    timer = undefined;
    if (changed.size === 0) {
      return;
    }
    const merged = trimMemory(readMerged());
    try {
      localStorage.setItem(storageKey(userId), JSON.stringify(merged));
      entries = merged;
      stale = false;
      changed.clear();
    } catch {
      // Full or off: kept in memory, the next change tries again.
    }
  };
  window.addEventListener("pagehide", flush);
  window.addEventListener("storage", ({ key }) => {
    // A null key: the whole storage was cleared.
    stale ||= key === null || key === storageKey(userId);
  });
  return {
    get: (threadId: string): ThreadMemory => current()[threadId] ?? {},
    set: (threadId: string, patch: ThreadMemory) => {
      const known = current();
      const used = { ...patch, usedAt: Date.now() };
      entries = { ...known, [threadId]: { ...known[threadId], ...used } };
      changed.set(threadId, { ...changed.get(threadId), ...used });
      timer ??= window.setTimeout(flush, WRITE_DELAY_MS);
    },
  };
};

const memories = new Map<string, ReturnType<typeof createMemory>>();

const memoryOf = (userId: string) => {
  const known = memories.get(userId);
  if (known) {
    return known;
  }
  const created = createMemory(userId);
  memories.set(userId, created);
  return created;
};

export const recallThread = (
  userId: string,
  threadId: string | undefined
): ThreadMemory =>
  threadId && typeof window !== "undefined"
    ? memoryOf(userId).get(threadId)
    : {};

export const rememberThread = (
  userId: string,
  threadId: string | undefined,
  patch: ThreadMemory
): void => {
  if (threadId && typeof window !== "undefined") {
    memoryOf(userId).set(threadId, patch);
  }
};

/** The remembered place, unless the reader has been away for long. */
export const freshPlace = (
  { place }: ThreadMemory,
  now: number
): ReadingPlace | undefined =>
  place && now - place.at < PLACE_TTL_MS ? place : undefined;
