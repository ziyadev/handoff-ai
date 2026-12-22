// The Home composer's text while the user is away at GitHub to connect a
// repository: leaving the page would lose it.

const DRAFT_KEY = "handoff:composer-draft";

export const saveComposerDraft = (text: string): void => {
  try {
    if (text.trim()) {
      sessionStorage.setItem(DRAFT_KEY, text);
    }
  } catch {
    // Storage is off (private window): the text just isn't kept.
  }
};

/** Reads the saved text once. */
export const takeComposerDraft = (): string => {
  try {
    const text = sessionStorage.getItem(DRAFT_KEY) ?? "";
    sessionStorage.removeItem(DRAFT_KEY);
    return text;
  } catch {
    return "";
  }
};
