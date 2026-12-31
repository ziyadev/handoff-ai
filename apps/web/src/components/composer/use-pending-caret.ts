import type { RefObject } from "react";
import { useCallback, useLayoutEffect, useRef } from "react";

// Putting the caret after text the composer inserted itself (a picked
// `@handle`, a `/command`). It must land in the same commit as the new
// value, before the browser handles the next key: placed later (a timeout
// or the next frame), a key typed in between goes in at the end of the text
// and the late caret then jumps back in front of it, so the next keys land
// in the wrong place.

interface PendingCaret {
  caret: number;
  /** The value the caret belongs to: placed only once the textarea has it. */
  text: string;
}

/**
 * `placeCaret(text, caret)` after setting the composer's text to `text`:
 * the caret goes there (and focus to the textarea) as React commits it.
 */
export const usePendingCaret = (
  textareaRef: RefObject<HTMLTextAreaElement | null>
): ((text: string, caret: number) => void) => {
  const pending = useRef<PendingCaret | null>(null);

  // Every commit: the textarea holds the new value once React has written it.
  useLayoutEffect(() => {
    const field = textareaRef.current;
    const want = pending.current;
    if (!(field && want) || field.value !== want.text) {
      return;
    }
    pending.current = null;
    if (document.activeElement !== field) {
      field.focus();
    }
    field.setSelectionRange(want.caret, want.caret);
  });

  return useCallback(
    (text: string, caret: number) => {
      const field = textareaRef.current;
      if (field && field.value === text) {
        // Nothing to commit (the same text): place it now.
        field.focus();
        field.setSelectionRange(caret, caret);
        return;
      }
      pending.current = { text, caret };
    },
    [textareaRef]
  );
};
