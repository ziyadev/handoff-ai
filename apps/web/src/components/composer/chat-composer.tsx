import type { PermissionMode } from "@handoff/backend/convex/threadModel";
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
  ComposerFooter,
  ComposerFrame,
  ComposerHeader,
  ComposerSubmit,
  ComposerTextarea,
} from "#/components/composer/composer-frame.tsx";
import type { ContextUsage } from "#/components/composer/context-ring.tsx";
import { ContextRing } from "#/components/composer/context-ring.tsx";
import { PermissionModePicker } from "#/components/composer/permission-mode-picker.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";

// Textarea padding (pt-3.5 + pb-1.5) added to the line-based min/max heights.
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
  /** Defaults to "has non-blank text". */
  canSubmit?: boolean;
  className?: string;
  /**
   * Context-window usage; shows the ring next to send (sessions). With a
   * `footer`, render the ring there instead.
   */
  contextUsage?: ContextUsage;
  /**
   * Sunken strip docked under the card (permission mode, context ring, key
   * hint). When set, the card keeps only tools and send: no picker, no hint.
   */
  footer?: ReactNode;
  /** Context chips (`<li>`s: attachments, mentions); the header collapses when empty. */
  header?: ReactNode;
  label: string;
  /** Lines before the textarea scrolls; defaults to 40% of the viewport. */
  maxLines?: number;
  /** Minimum lines; defaults to one, so the empty composer stays compact. */
  minLines?: number;
  /** New text and caret position (for `@` mention lookups). */
  onChange: (value: string, caret: number) => void;
  /** Files pasted into the textarea or dropped on the frame. */
  onFiles?: (files: File[]) => void;
  /** Runs before the built-in keys; return true when it handled the key. */
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  /** Runs before the built-in paste (files); return true when it handled it. */
  onPaste?: (event: ClipboardEvent<HTMLTextAreaElement>) => boolean;
  /**
   * Set while the agent works and nothing is typed: the send button becomes
   * Stop (the caller also wires Esc).
   */
  onStop?: () => void;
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
  /** Sunken strip docked behind the top edge (recipients, who is driving). */
  tray?: ReactNode;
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

interface KeyHintProps {
  action: string;
  className?: string;
}

// Small key pills (smaller than the 18px default) so "⇧ ↵" never runs together.
const KEY = "h-4 min-w-4 px-1 text-[11px] border-b";

/** Faint "↵ send · ⇧ ↵ new line" reminder; hidden on phones (the send tooltip has it). */
export const ComposerKeyHint = ({ action, className }: KeyHintProps) => (
  <span
    aria-hidden="true"
    className={cn(
      // The pickers come first: the hint (also in the send tooltip) only
      // shows when the strip has room to spare, so no picker gets cut to
      // "No fol…" in the default window.
      "text-fg-3 text-2xs inline-flex items-center gap-1 whitespace-nowrap max-sm:hidden @max-[54rem]/strip:hidden",
      className
    )}
  >
    <Kbd className={KEY}>↵</Kbd>
    <span>{action}</span>
    <span className="text-fg-4 px-0.5">·</span>
    <span className="inline-flex items-center gap-0.5">
      <Kbd className={KEY}>⇧</Kbd>
      <Kbd className={KEY}>↵</Kbd>
    </span>
    <span>new line</span>
  </span>
);

interface ComposerStripProps {
  /** Verb for the key hint ("send", "hand off"). */
  action: string;
  /** Extra left controls after the permission mode (e.g. the model picker). */
  children?: ReactNode;
  contextUsage?: ContextUsage;
  onPermissionModeChange?: (mode: PermissionMode | null) => void;
  /** Permission mode picker; omitted = no picker (the mode doesn't apply). */
  permissionMode?: PermissionMode;
  /** The lead's default mode (enables the picker's "Use default" item). */
  permissionModeDefault?: PermissionMode;
  /** Shows the permission-mode picker disabled with this tooltip. */
  permissionModeDisabledReason?: string;
  /** True when the mode was picked on this thread (not the lead's default). */
  permissionModeOverridden?: boolean;
}

/**
 * Standard content of the docked footer strip: permission mode (labelled,
 * when given) and any extra settings on the left; context ring and key hint
 * on the right.
 */
export const ComposerStrip = ({
  action,
  children,
  contextUsage,
  onPermissionModeChange,
  permissionMode,
  permissionModeDefault,
  permissionModeDisabledReason,
  permissionModeOverridden,
}: ComposerStripProps) => (
  <>
    {permissionMode ? (
      <PermissionModePicker
        defaultMode={permissionModeDefault}
        disabledReason={permissionModeDisabledReason}
        onChange={onPermissionModeChange}
        overridden={permissionModeOverridden}
        size="strip"
        value={permissionMode}
      />
    ) : null}
    {children}
    <span className="ml-auto flex items-center gap-2 pr-1.5">
      {contextUsage ? (
        <ContextRing
          className="hover:bg-surface-2 size-6"
          usage={contextUsage}
        />
      ) : null}
      <ComposerKeyHint action={action} />
    </span>
  </>
);

/**
 * The chat composer shell (DESIGN.md 12 Composer) for thread replies and
 * session driving: one elevated card with a one-line auto-growing textarea,
 * quiet tools and send, plus slots for a docked tray and footer strip,
 * context chips and a floating list.
 */
export const ChatComposer = ({
  action,
  canSubmit,
  className,
  contextUsage,
  footer,
  header,
  label,
  maxLines,
  minLines,
  onChange,
  onFiles,
  onKeyDown,
  onPaste,
  onStop,
  onSubmit,
  overlay,
  placeholder,
  sending = false,
  submitLabel,
  textareaProps,
  textareaRef,
  tools,
  tray,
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

  const handlePaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      if (onPaste?.(event)) {
        return;
      }
      const pasted = Array.from(event.clipboardData.files);
      if (onFiles && pasted.length > 0) {
        event.preventDefault();
        onFiles(pasted);
      }
    },
    [onFiles, onPaste]
  );

  return (
    <div className={cn("relative", className)}>
      {overlay}
      <ComposerFrame footer={footer} onFiles={onFiles} tray={tray}>
        <ComposerHeader className="px-2.5 pt-2.5 pb-0" open={Boolean(header)}>
          {header}
        </ComposerHeader>
        <ComposerTextarea
          {...textareaProps}
          aria-label={label}
          className="max-h-[40vh] min-h-[calc(1lh+20px)] px-3.5 pt-3.5 pb-1.5 leading-[1.45]"
          // Arabic or Hebrew typing reads right to left.
          dir="auto"
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={placeholder}
          ref={textareaRef}
          style={lineStyle(minLines, maxLines)}
          value={value}
        />
        <ComposerFooter className="min-h-0 gap-0.5 px-2 pt-0.5 pb-2">
          {tools}
          <ComposerSubmit
            action={action}
            contextUsage={footer ? undefined : contextUsage}
            disabled={!ready}
            hint={
              ready && !footer ? (
                <ComposerKeyHint
                  action={action}
                  className="mr-1.5 opacity-0 transition-opacity duration-140 group-has-[textarea:focus]/composer:opacity-100"
                />
              ) : null
            }
            label={submitLabel}
            loading={sending}
            onClick={submit}
            onStop={onStop}
          />
        </ComposerFooter>
      </ComposerFrame>
    </div>
  );
};
