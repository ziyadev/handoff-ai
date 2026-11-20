import { cn } from "cn";
import type {
  ChangeEvent,
  ClipboardEvent,
  ComponentProps,
  CSSProperties,
  KeyboardEvent,
  ReactNode,
  Ref,
} from "react";
import { useCallback } from "react";
import {
  ComposerBody,
  ComposerFooter,
  ComposerFrame,
  ComposerHeader,
  ComposerSubmit,
  ComposerTextarea,
} from "#/components/composer/composer-frame.tsx";
import type { ContextUsage } from "#/components/composer/context-ring.tsx";

// Textarea padding (pt-3 + pb-2) added to the line-based min/max heights.
const TEXTAREA_PADDING = "20px";

type TextareaExtras = Omit<
  ComponentProps<"textarea">,
  | "aria-label"
  | "className"
  | "onChange"
  | "onKeyDown"
  | "onPaste"
  | "placeholder"
  | "ref"
  | "value"
>;

export interface ChatComposerProps {
  /** Verb for the `↵` shortcut in the send tooltip ("send", "hand off"). */
  action: string;
  /** Slim strip inside the frame, above the text (e.g. "Dana is driving Fixer"). */
  banner?: ReactNode;
  /** Defaults to "has non-blank text". */
  canSubmit?: boolean;
  className?: string;
  /** Context-window usage; shows the ring next to send (threads, sessions). */
  contextUsage?: ContextUsage;
  /** Context chips (`<li>`s: attachments, mentions); the header collapses when empty. */
  header?: ReactNode;
  label: string;
  /** Lines before the textarea scrolls; defaults to the Home composer's 10. */
  maxLines?: number;
  /** Minimum lines; defaults to the Home composer's 3. */
  minLines?: number;
  /** New text and caret position (for `@` mention lookups). */
  onChange: (value: string, caret: number) => void;
  /** Files pasted into the textarea or dropped on the frame. */
  onFiles?: (files: File[]) => void;
  /** Runs before the built-in keys; return true when it handled the key. */
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  onSubmit: () => void;
  /** Floating layer anchored to the frame (mention list), rendered above it. */
  overlay?: ReactNode;
  placeholder: string;
  sending?: boolean;
  submitLabel: string;
  textareaProps?: TextareaExtras;
  textareaRef?: Ref<HTMLTextAreaElement>;
  /** Left footer controls (attach, mention…). */
  tools?: ReactNode;
  value: string;
}

const lineStyle = (
  minLines: number | undefined,
  maxLines: number | undefined
): CSSProperties | undefined => {
  if (minLines === undefined && maxLines === undefined) {
    return;
  }
  return {
    minHeight:
      minLines === undefined
        ? undefined
        : `calc(${minLines}lh + ${TEXTAREA_PADDING})`,
    maxHeight:
      maxLines === undefined
        ? undefined
        : `calc(${maxLines}lh + ${TEXTAREA_PADDING})`,
  };
};

/**
 * The chat composer shell (DESIGN.md 12 Composer) for thread replies and
 * session driving: the same frame, body, footer and send as Home, with slots
 * for a banner, context chips, tools and a floating list.
 */
export const ChatComposer = ({
  action,
  banner,
  canSubmit,
  className,
  contextUsage,
  header,
  label,
  maxLines,
  minLines,
  onChange,
  onFiles,
  onKeyDown,
  onSubmit,
  overlay,
  placeholder,
  sending = false,
  submitLabel,
  textareaProps,
  textareaRef,
  tools,
  value,
}: ChatComposerProps) => {
  const ready = canSubmit ?? value.trim().length > 0;

  const submit = useCallback(() => {
    if (ready && !sending) {
      onSubmit();
    }
  }, [onSubmit, ready, sending]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      // Never act on keys that confirm an IME composition.
      if (event.nativeEvent.isComposing) {
        return;
      }
      if (onKeyDown?.(event)) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.currentTarget.blur();
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        submit();
      }
    },
    [onKeyDown, submit]
  );

  const handleChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) =>
      onChange(event.target.value, event.target.selectionStart),
    [onChange]
  );

  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const pasted = Array.from(event.clipboardData.files);
      if (onFiles && pasted.length > 0) {
        event.preventDefault();
        onFiles(pasted);
      }
    },
    [onFiles]
  );

  return (
    <div className={cn("relative", className)}>
      {overlay}
      <ComposerFrame onFiles={onFiles}>
        {banner ? (
          <div className="bg-brand-soft animate-pop-in mb-1 flex min-h-8 items-center gap-2 rounded-xl py-1 pr-1 pl-2 text-sm">
            {banner}
          </div>
        ) : null}
        <ComposerHeader open={Boolean(header)}>{header}</ComposerHeader>
        <ComposerBody>
          <ComposerTextarea
            {...textareaProps}
            aria-label={label}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            onPaste={onPaste}
            placeholder={placeholder}
            ref={textareaRef}
            style={lineStyle(minLines, maxLines)}
            value={value}
          />
        </ComposerBody>
        <ComposerFooter>
          {tools}
          <ComposerSubmit
            action={action}
            contextUsage={contextUsage}
            disabled={!ready}
            label={submitLabel}
            loading={sending}
            onClick={submit}
          />
        </ComposerFooter>
      </ComposerFrame>
    </div>
  );
};
