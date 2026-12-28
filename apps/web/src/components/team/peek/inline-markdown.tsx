import { cn } from "cn";
import type { ChangeEvent, KeyboardEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Markdown } from "#/components/markdown.tsx";
import { SaveState, useAutoGrow } from "#/components/team/peek/inline-text.tsx";
import { useSaveStatus } from "#/components/team/peek/use-save.ts";
import { Kbd } from "#/components/ui/kbd.tsx";
import { createAutosaver } from "#/lib/autosave.ts";

// Long text (an agent's instructions, what a team owns) shown as Markdown and
// edited in place: click anywhere in it and the same text becomes an
// auto-growing field in the same type. It saves a moment after typing stops
// and when you leave it (blur, Ctrl/⌘+Enter or Esc), and the toast that
// follows can undo the whole edit. No Edit mode, no Save button.

const BODY = "text-base leading-[1.6] [overflow-wrap:anywhere]";

interface InlineMarkdownProps {
  /** Shown when there is no text yet. */
  emptyText: string;
  /** What the text is, for labels and the toast ("Instructions"). */
  label: string;
  /** Lines the field opens with at least. */
  minRows?: number;
  onSave: (next: string) => Promise<void>;
  placeholder?: string;
  readOnly?: boolean;
  value: string;
}

const MAC = /Mac|iPhone|iPad/u;

/** ⌘ on Apple computers, Ctrl elsewhere (the editor only renders in the browser). */
const modKey = () =>
  typeof navigator !== "undefined" && MAC.test(navigator.userAgent)
    ? "⌘"
    : "Ctrl";

const isFinish = (event: KeyboardEvent) =>
  event.key === "Enter" && (event.metaKey || event.ctrlKey);

const Editor = ({
  label,
  minRows,
  onDone,
  onSave,
  placeholder,
  value,
}: {
  label: string;
  minRows: number;
  onDone: () => void;
  onSave: (next: string) => Promise<void>;
  placeholder?: string;
  value: string;
}) => {
  const [draft, setDraft] = useState(value);
  const [status, setStatus] = useSaveStatus();
  const save = useRef(onSave);
  save.current = onSave;
  const [saver] = useState(() =>
    createAutosaver(value, {
      save: (next: string) => save.current(next),
      onStatus: setStatus,
    })
  );
  const ref = useAutoGrow(draft);
  const before = useRef(value);

  useEffect(() => {
    const node = ref.current;
    if (!node) {
      return;
    }
    node.focus();
    // The caret goes where reading stopped: the end.
    node.setSelectionRange(node.value.length, node.value.length);
  }, [ref]);

  // Leaving the page mid-edit still saves.
  useEffect(() => () => void saver.flush().catch(() => undefined), [saver]);

  const change = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      setDraft(event.target.value);
      saver.change(event.target.value);
    },
    [saver]
  );

  const finish = useCallback(async () => {
    saver.change(draft);
    await saver.flush();
    onDone();
    const previous = before.current;
    if (draft.trim() === previous.trim()) {
      return;
    }
    toast.success(`${label} saved`, {
      action: {
        label: "Undo",
        onClick: () => {
          save.current(previous).catch(() => undefined);
        },
      },
    });
  }, [draft, label, onDone, saver]);

  const blur = useCallback(() => {
    finish().catch(() => undefined);
  }, [finish]);
  const keyDown = useCallback((event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isFinish(event) || event.key === "Escape") {
      event.preventDefault();
      event.currentTarget.blur();
    }
  }, []);

  return (
    <div className="flex flex-col gap-1">
      <textarea
        aria-label={label}
        className={cn(
          BODY,
          "bg-surface-2 -mx-2 w-[calc(100%+1rem)] resize-none rounded-lg border-0 px-2 py-1.5 shadow-[0_0_0_1px_var(--border-strong)] outline-none focus:shadow-[0_0_0_1px_var(--ring),0_0_0_4px_var(--brand-soft)]"
        )}
        data-inline-edit=""
        onBlur={blur}
        onChange={change}
        onKeyDown={keyDown}
        placeholder={placeholder}
        ref={ref}
        rows={minRows}
        value={draft}
      />
      <p className="text-fg-3 flex min-h-5 items-center gap-1.5 text-xs">
        <span>Markdown. Saves as you type.</span>
        <span className="max-sm:hidden">
          <Kbd>{modKey()}</Kbd> <Kbd>Enter</Kbd> or <Kbd>Esc</Kbd> when done.
        </span>
        <SaveState className="ml-auto" status={status} />
      </p>
    </div>
  );
};

export const InlineMarkdown = ({
  emptyText,
  label,
  minRows = 4,
  onSave,
  placeholder,
  readOnly = false,
  value,
}: InlineMarkdownProps) => {
  const [editing, setEditing] = useState(false);
  const startEditing = useCallback(() => setEditing(true), []);
  const stopEditing = useCallback(() => setEditing(false), []);

  if (editing && !readOnly) {
    return (
      <Editor
        label={label}
        minRows={minRows}
        onDone={stopEditing}
        onSave={onSave}
        placeholder={placeholder}
        value={value}
      />
    );
  }
  const empty = value.trim() === "";
  return (
    <div
      className={cn(
        "group/inline relative -mx-2 rounded-lg px-2 py-1.5 transition-colors",
        !readOnly && "hover:bg-surface-2"
      )}
    >
      {empty ? (
        <p className="text-fg-3 text-base">{emptyText}</p>
      ) : (
        <Markdown className={BODY} text={value} />
      )}
      {readOnly ? null : (
        // Stretched over the text: a click anywhere in it starts editing.
        <button
          aria-label={`Edit ${label.toLowerCase()}`}
          className="absolute inset-0 rounded-lg outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
          onClick={startEditing}
          type="button"
        />
      )}
    </div>
  );
};
