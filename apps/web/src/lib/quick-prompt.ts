/**
 * The desktop quick prompt (Alt+Space, the tray icon): a floating window with
 * only the command palette (routes/quick.tsx). Typing either picks a palette
 * command or, when it reads like something to say, asks Handoff: Enter
 * starts a new chat with the text. What is picked runs in the main window
 * (apps/desktop/src-tauri/src/quick.rs hands it over).
 *
 * The ranking below is pure, so it is tested without a window.
 */

/** What the quick prompt hands the main window (`QuickAction` in quick.rs). */
export type QuickAction =
  | { kind: "navigate"; path: string }
  | { kind: "command"; id: string }
  | { kind: "new-chat" };

/** Where the "Ask Handoff: …" entry goes in the list. */
export type AskPlacement = "first" | "last" | "none";

/** Below this, a command only matched a few scattered letters. */
export const STRONG_MATCH = 0.1;
/** This many words read as a sentence, not a command name. */
const SENTENCE_WORDS = 4;
const WORD_GAP = /\s+/u;

/**
 * Where "Ask Handoff" goes: first (Enter asks) when the text reads like a
 * message, a question or a sentence, or no command matches it well; last
 * when a command matches (Enter runs it, the ask is one arrow away); not
 * shown while nothing is typed.
 */
export const askPlacement = (
  text: string,
  bestCommandScore: number
): AskPlacement => {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return "none";
  }
  const words = trimmed.split(WORD_GAP).length;
  if (words >= SENTENCE_WORDS || trimmed.endsWith("?")) {
    return "first";
  }
  return bestCommandScore >= STRONG_MATCH ? "last" : "first";
};

export interface RankedItem<T> {
  item: T;
  score: number;
}

export interface RankedGroup<T> {
  heading: string;
  id: string;
  items: RankedItem<T>[];
}

interface Rankable {
  id: string;
  label: string;
  search?: string;
}

interface RankOptions {
  /** Entries already matched by a search (threads): always kept, on top. */
  preMatched?: (id: string) => boolean;
  /** cmdk's `defaultFilter` in the app; 0 = no match, 1 = exact. */
  score: (value: string, text: string) => number;
}

/**
 * The palette's groups filtered and sorted for `text`: entries by score,
 * groups by their best entry. Nothing typed keeps everything in order.
 */
export const rankGroups = <T extends Rankable>(
  groups: readonly { heading: string; id: string; items: readonly T[] }[],
  text: string,
  { score, preMatched }: RankOptions
): RankedGroup<T>[] => {
  const query = text.trim();
  if (query.length === 0) {
    return groups
      .filter((group) => group.items.length > 0)
      .map((group) => ({
        heading: group.heading,
        id: group.id,
        items: group.items.map((item) => ({ item, score: 1 })),
      }));
  }
  const ranked = groups.map((group) => ({
    heading: group.heading,
    id: group.id,
    items: group.items
      .map((item) => ({
        item,
        score: preMatched?.(item.id)
          ? 1
          : score(`${item.label} ${item.search ?? ""}`, query),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score),
  }));
  return ranked
    .filter((group) => group.items.length > 0)
    .sort((a, b) => (b.items[0]?.score ?? 0) - (a.items[0]?.score ?? 0));
};

/** The best command score among ranked groups, ignoring pre-matched ones. */
export const bestScore = <T extends Rankable>(
  groups: readonly RankedGroup<T>[],
  preMatched?: (id: string) => boolean
): number => {
  let best = 0;
  for (const group of groups) {
    for (const entry of group.items) {
      if (!preMatched?.(entry.item.id) && entry.score > best) {
        best = entry.score;
      }
    }
  }
  return best;
};

interface TauriInternals {
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
}

const tauri = (): TauriInternals | undefined =>
  typeof window === "undefined"
    ? undefined
    : (window as unknown as { __TAURI_INTERNALS__?: TauriInternals })
        .__TAURI_INTERNALS__;

/** Hides the quick prompt window (Esc, a click outside the palette). */
export const hideQuickPrompt = async (): Promise<void> => {
  await tauri()
    ?.invoke("quick_prompt_hide")
    .catch(() => undefined);
};

/**
 * The quick prompt page painted: the shell shows the window only after this,
 * and only when signed in (otherwise the main window comes up instead).
 */
export const reportQuickPromptReady = async (
  signedIn: boolean
): Promise<void> => {
  await tauri()
    ?.invoke("quick_prompt_ready", { signedIn })
    .catch(() => undefined);
};

/** Hides the quick prompt and runs `action` in the main window. */
export const dispatchQuickAction = async (
  action: QuickAction
): Promise<void> => {
  const shell = tauri();
  if (!shell) {
    return;
  }
  await shell.invoke("quick_prompt_dispatch", { action });
};

declare global {
  interface Window {
    /** Set by the main window's app shell; called by quick.rs. */
    __handoffQuickAction?: (action: QuickAction) => void;
    /** Set by the quick prompt page; called by quick.rs each time it shows. */
    __handoffQuickShow?: () => void;
  }
}
