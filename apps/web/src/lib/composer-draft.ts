// The Home composer's text while the user is away at GitHub to connect a
// repository: leaving the page would lose it. Kept per person, and dropped when
// they sign out: the next person in this tab must not see it.

const DRAFT_KEY = "handoff:composer-draft";

const draftKey = (userId: string) => `${DRAFT_KEY}:${userId}`;

export const saveComposerDraft = (userId: string, text: string): void => {
  try {
    if (text.trim()) {
      sessionStorage.setItem(draftKey(userId), text);
    }
  } catch {
    // Storage is off (private window): the text just isn't kept.
  }
};

/** Reads the saved text once. */
export const takeComposerDraft = (userId: string): string => {
  try {
    const text = sessionStorage.getItem(draftKey(userId)) ?? "";
    sessionStorage.removeItem(draftKey(userId));
    return text;
  } catch {
    return "";
  }
};

/** The Home chat's per-chat drafts (chat/composer/composer-logic.ts). */
const CHAT_DRAFT_PREFIX = "handoff:chat-draft";

/** Drops every saved text in this tab (signing out, deleting the account). */
export const clearComposerDrafts = (): void => {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(CHAT_DRAFT_PREFIX)) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Storage is off: nothing was saved.
  }
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(DRAFT_KEY)) {
        sessionStorage.removeItem(key);
      }
    }
  } catch {
    // Storage is off: nothing was saved.
  }
};
