import { cn } from "cn";
import type { ChangeEvent, FormEvent, KeyboardEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "#/components/ui/button.tsx";

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/u.test(navigator.platform);

interface CommentComposerProps {
  autoFocus?: boolean;
  className?: string;
  /** Prefilled text (editing a draft). */
  initial?: string;
  onCancel: () => void;
  onSubmit: (body: string) => void;
  placeholder?: string;
  submitLabel?: string;
}

/**
 * Inline review comment box (DESIGN.md composer recipe, scaled down): a
 * surface-2 frame around a lighter text well, ⌘↵ adds, Esc cancels.
 */
export const CommentComposer = ({
  autoFocus = true,
  className,
  initial = "",
  onCancel,
  onSubmit,
  placeholder = "Leave a comment",
  submitLabel = "Add comment",
}: CommentComposerProps) => {
  const [body, setBody] = useState(initial);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const empty = body.trim().length === 0;

  useEffect(() => {
    if (!autoFocus) {
      return;
    }
    // After the annotation slot is laid out, so focus doesn't jump the scroll.
    const frame = requestAnimationFrame(() => {
      const node = textareaRef.current;
      node?.focus({ preventScroll: true });
      node?.setSelectionRange(node.value.length, node.value.length);
    });
    return () => cancelAnimationFrame(frame);
  }, [autoFocus]);

  const submit = useCallback(() => {
    const text = body.trim();
    if (text) {
      onSubmit(text);
    }
  }, [body, onSubmit]);

  const onFormSubmit = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      submit();
    },
    [submit]
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        submit();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }
    },
    [onCancel, submit]
  );

  const onChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => setBody(event.target.value),
    []
  );

  return (
    <form
      className={cn(
        "bg-surface-2 focus-within:border-border-strong rounded-lg border p-1 transition-colors",
        className
      )}
      onSubmit={onFormSubmit}
    >
      <div className="bg-background ring-border rounded-md ring-1">
        <textarea
          aria-label={placeholder}
          className="placeholder:text-fg-3 block [field-sizing:content] max-h-[10lh] min-h-[3lh] w-full resize-none bg-transparent px-2.5 pt-2 pb-1.5 text-base leading-[1.45] outline-none"
          onChange={onChange}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          ref={textareaRef}
          value={body}
        />
      </div>
      <div className="flex min-h-8 items-center gap-1 pt-1 pl-1.5">
        <span className="text-fg-3 hidden text-xs sm:inline">
          <kbd>{IS_MAC ? "⌘" : "Ctrl"}</kbd> <kbd>↵</kbd> to add
        </span>
        <Button
          className="ml-auto"
          onClick={onCancel}
          size="sm"
          type="button"
          variant="ghost"
        >
          Cancel
        </Button>
        <Button disabled={empty} size="sm" type="submit">
          {submitLabel}
        </Button>
      </div>
    </form>
  );
};
