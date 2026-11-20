import type { PointerEvent } from "react";
import { useCallback } from "react";

// Keys a phone keyboard lacks, under the viewer's shell while they drive:
// Esc, Tab, a sticky Ctrl (applies to the next key typed) and ↑ / ↓ history.

export interface MobileKey {
  label: string;
  /** Spoken name, when the label is a glyph. */
  name?: string;
  sequence: string;
}

export const MOBILE_KEYS: MobileKey[] = [
  { label: "Esc", sequence: "\u001B" },
  { label: "Tab", sequence: "\t" },
  { label: "↑", name: "Previous command", sequence: "\u001B[A" },
  { label: "↓", name: "Next command", sequence: "\u001B[B" },
];

const CTRL_OFFSET = 64;
const CTRL_FIRST = 64; // "@"
const CTRL_LAST = 95; // "_"

/** `c` → Ctrl+C (U+0003); undefined for keys without a control code. */
export const toControl = (data: string): string | undefined => {
  if (data.length !== 1) {
    return;
  }
  const code = data.toUpperCase().codePointAt(0) ?? 0;
  return code >= CTRL_FIRST && code <= CTRL_LAST
    ? String.fromCodePoint(code - CTRL_OFFSET)
    : undefined;
};

const keyClass =
  "bg-background text-fg-2 active:bg-surface-3 inline-flex h-8 min-w-11 shrink-0 items-center justify-center rounded-md border px-2.5 font-mono text-xs font-medium transition-colors aria-pressed:border-brand-line aria-pressed:bg-brand-soft aria-pressed:text-brand";

/** Keeps focus (and the on-screen keyboard) in the terminal while tapping. */
const keepFocus = (event: PointerEvent) => event.preventDefault();

const KeyButton = ({
  keyDef,
  onKey,
}: {
  keyDef: MobileKey;
  onKey: (sequence: string) => void;
}) => {
  const press = useCallback(() => onKey(keyDef.sequence), [keyDef, onKey]);
  return (
    <button
      aria-label={keyDef.name}
      className={keyClass}
      onClick={press}
      onPointerDown={keepFocus}
      type="button"
    >
      {keyDef.label}
    </button>
  );
};

interface MobileKeyRowProps {
  ctrl: boolean;
  onKey: (sequence: string) => void;
  onToggleCtrl: () => void;
}

export const MobileKeyRow = ({
  ctrl,
  onKey,
  onToggleCtrl,
}: MobileKeyRowProps) => (
  <div
    aria-label="Terminal keys"
    className="bg-background flex shrink-0 scrollbar-none gap-1.5 overflow-x-auto border-t px-3 py-2"
    role="toolbar"
  >
    {MOBILE_KEYS.slice(0, 2).map((keyDef) => (
      <KeyButton key={keyDef.label} keyDef={keyDef} onKey={onKey} />
    ))}
    <button
      aria-pressed={ctrl}
      className={keyClass}
      onClick={onToggleCtrl}
      onPointerDown={keepFocus}
      type="button"
    >
      Ctrl
    </button>
    {MOBILE_KEYS.slice(2).map((keyDef) => (
      <KeyButton key={keyDef.label} keyDef={keyDef} onKey={onKey} />
    ))}
  </div>
);
