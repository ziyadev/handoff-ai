import { Alert02Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ChangeEvent, KeyboardEvent } from "react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "#/components/ui/icon.tsx";
import type { SaveStatus } from "#/lib/autosave.ts";

// Text you edit where you read it (DESIGN.md 5.16 title recipe): it looks
// like text until hovered or focused, saves on blur or Enter, and Esc puts
// back what is saved. Used for names and one-line purposes in the peek and on
// the profiles. No form, no Save button.

/** The quiet "Saving… / Saved" next to whatever saves itself. */
export const SaveState = ({
  className,
  status,
}: {
  className?: string;
  status: SaveStatus;
}) => {
  const text = {
    idle: "",
    saving: "Saving…",
    saved: "Saved",
    error: "Couldn't save",
  }[status];
  return (
    <span
      aria-live="polite"
      className={cn(
        "inline-flex h-5 items-center gap-1 text-xs transition-opacity duration-300",
        status === "error" ? "text-red" : "text-fg-3",
        status === "idle" ? "opacity-0" : "opacity-100",
        className
      )}
      data-save-state={status}
    >
      {status === "saved" ? (
        <Icon aria-hidden="true" className="size-3" icon={Tick02Icon} />
      ) : null}
      {status === "error" ? (
        <Icon aria-hidden="true" className="size-3" icon={Alert02Icon} />
      ) : null}
      {text}
    </span>
  );
};

/** Grows a textarea with its text (WebKit has no `field-sizing`). */
export const useAutoGrow = (value: string) => {
  const ref = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measures whenever the text changes.
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) {
      return;
    }
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight}px`;
  }, [value]);
  return ref;
};

/** Looks like text; reads as a field on hover and focus. */
export const INLINE_FIELD =
  "w-full resize-none rounded-md border-0 bg-transparent px-1.5 -mx-1.5 py-0.5 outline-none transition-[background,box-shadow] placeholder:text-fg-3 hover:bg-surface-2 focus:bg-surface-2 focus:shadow-[0_0_0_1px_var(--border-strong)] read-only:hover:bg-transparent read-only:cursor-default disabled:opacity-100";

interface InlineTextProps {
  /** Accessible name ("Agent name"). */
  ariaLabel: string;
  className?: string;
  maxLength?: number;
  /** Wraps onto more lines (a purpose); Enter still saves. */
  multiline?: boolean;
  /** Saves the new text; rejects to put the saved text back. */
  onSave: (next: string) => Promise<void>;
  placeholder?: string;
  readOnly?: boolean;
  /** An empty value is not saved (a name). */
  required?: boolean;
  value: string;
}

const isEnter = (event: KeyboardEvent) =>
  event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing;

export const InlineText = ({
  ariaLabel,
  className,
  maxLength,
  multiline = false,
  onSave,
  placeholder,
  readOnly = false,
  required = false,
  value,
}: InlineTextProps) => {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);
  const [saving, setSaving] = useState(false);
  // The saved text changed (here or elsewhere) and nobody is typing: show it.
  const [seen, setSeen] = useState(value);
  if (seen !== value && !focused && !saving) {
    setSeen(value);
    setDraft(value);
  }
  const ref = useAutoGrow(multiline ? draft : "");
  // Esc: the blur that follows must not save what was typed.
  const discarding = useRef<boolean>(false);

  const commit = useCallback(async () => {
    const next = draft.trim();
    if (next === value.trim() || (required && next === "")) {
      setDraft(value);
      return;
    }
    setSaving(true);
    try {
      await onSave(next);
      setDraft(next);
    } catch {
      setDraft(value);
    } finally {
      setSaving(false);
    }
  }, [draft, onSave, required, value]);

  const change = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) =>
      setDraft(
        multiline
          ? event.target.value.replaceAll("\n", " ")
          : event.target.value
      ),
    [multiline]
  );
  const focus = useCallback(() => setFocused(true), []);
  const blur = useCallback(() => {
    setFocused(false);
    if (discarding.current) {
      discarding.current = false;
      return;
    }
    commit().catch(() => undefined);
  }, [commit]);
  const keyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
      if (isEnter(event)) {
        event.preventDefault();
        event.currentTarget.blur();
        return;
      }
      if (event.key === "Escape") {
        // Esc puts the saved text back and leaves the field; the panel
        // around it stays open (agent-peek-host.tsx), a second Esc closes it.
        discarding.current = true;
        setDraft(value);
        const field = event.currentTarget;
        requestAnimationFrame(() => field.blur());
      }
    },
    [value]
  );

  const shared = {
    "aria-label": ariaLabel,
    className: cn(INLINE_FIELD, className),
    "data-inline-edit": "",
    maxLength,
    onBlur: blur,
    onChange: change,
    onFocus: focus,
    onKeyDown: keyDown,
    placeholder,
    readOnly,
    spellCheck: multiline,
    value: draft,
  };
  if (multiline) {
    return <textarea {...shared} ref={ref} rows={1} />;
  }
  return <input {...shared} type="text" />;
};
