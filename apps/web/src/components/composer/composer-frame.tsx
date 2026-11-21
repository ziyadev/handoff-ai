import { cn } from "cn";
import { ArrowUpIcon, PaperclipIcon, PlusIcon, XIcon } from "lucide-react";
import type { ChangeEvent, ComponentProps, MouseEvent, ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ContextUsage } from "#/components/composer/context-ring.tsx";
import { ContextRing } from "#/components/composer/context-ring.tsx";
import { PermissionModePicker } from "#/components/composer/permission-mode-picker.tsx";
import type { ComposerAttachment } from "#/components/composer/use-attachments.ts";
import {
  fileExtension,
  formatBytes,
} from "#/components/composer/use-attachments.ts";
import { Button } from "#/components/ui/button.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";

// The rich composer (DESIGN.md 12 Composer): a frame inside a frame. The outer
// `surface-2` frame holds a dynamic header (context chips) and a footer
// (pickers + send); the inner `background` body holds the textarea.

// Keeps focus in the textarea when a frame control is clicked.
export const keepFocus = (event: MouseEvent) => event.preventDefault();

const INTERACTIVE =
  "button,a,input,select,textarea,label,[role=button],[role=combobox],[role=menuitem],[role=option],[contenteditable]";

const hasFiles = (event: DragEvent) =>
  Array.from(event.dataTransfer?.types ?? []).includes("Files");

interface ComposerFrameProps {
  children: ReactNode;
  className?: string;
  /** Files dropped anywhere on the frame. */
  onFiles?: (files: File[]) => void;
}

export const ComposerFrame = ({
  children,
  className,
  onFiles,
}: ComposerFrameProps) => {
  const [dragging, setDragging] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const onFilesRef = useRef(onFiles);

  useEffect(() => {
    onFilesRef.current = onFiles;
  }, [onFiles]);

  // Native listeners: drag-and-drop is a pointer shortcut for the attach
  // button, so the frame stays a plain container for assistive tech.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) {
      return;
    }
    // dragenter/dragleave fire for every child; count them to know when we left.
    let depth = 0;
    const accepts = (event: DragEvent) =>
      Boolean(onFilesRef.current) && hasFiles(event);
    const enter = (event: DragEvent) => {
      if (!accepts(event)) {
        return;
      }
      event.preventDefault();
      depth += 1;
      setDragging(true);
    };
    const over = (event: DragEvent) => {
      if (!accepts(event)) {
        return;
      }
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "copy";
      }
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) {
        setDragging(false);
      }
    };
    const drop = (event: DragEvent) => {
      if (!accepts(event)) {
        return;
      }
      event.preventDefault();
      depth = 0;
      setDragging(false);
      onFilesRef.current?.(Array.from(event.dataTransfer?.files ?? []));
    };
    // A click on the frame's padding or empty footer space focuses the textarea,
    // so a click that lands just after a layout shift still ends up typing there.
    const focusTextarea = (event: globalThis.MouseEvent) => {
      const { target } = event;
      if (!(target instanceof Element) || target.closest(INTERACTIVE)) {
        return;
      }
      frame.querySelector("textarea")?.focus();
    };
    frame.addEventListener("click", focusTextarea);
    frame.addEventListener("dragenter", enter);
    frame.addEventListener("dragover", over);
    frame.addEventListener("dragleave", leave);
    frame.addEventListener("drop", drop);
    return () => {
      frame.removeEventListener("click", focusTextarea);
      frame.removeEventListener("dragenter", enter);
      frame.removeEventListener("dragover", over);
      frame.removeEventListener("dragleave", leave);
      frame.removeEventListener("drop", drop);
    };
  }, []);

  return (
    <div
      className={cn(
        "bg-surface-2 border-border relative flex flex-col rounded-2xl border p-1 transition-[border-color,box-shadow]",
        "focus-within:border-border-strong focus-within:shadow-[0_6px_20px_-12px_rgba(0,0,0,0.25)]",
        className
      )}
      data-dragging={dragging || undefined}
      data-slot="composer"
      ref={frameRef}
    >
      {children}
      {dragging ? (
        <div
          aria-hidden="true"
          className="border-brand-line bg-brand-soft text-primary animate-pop-in pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-2xl border-[1.5px] border-dashed backdrop-blur-[1px]"
        >
          <span className="bg-background flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-medium">
            <PaperclipIcon className="size-3.5" />
            Drop files to attach
          </span>
        </div>
      ) : null}
    </div>
  );
};

interface ComposerHeaderProps {
  children?: ReactNode;
  /** The header collapses (animated) when there is nothing to show. */
  open: boolean;
}

/** Context row above the body: attachments, mentioned threads. */
export const ComposerHeader = ({ children, open }: ComposerHeaderProps) => (
  <div
    aria-hidden={!open}
    className={cn(
      "grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]",
      open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
    )}
    inert={!open}
  >
    <div className="min-h-0 overflow-hidden">
      <ul
        aria-label="Attached context"
        className="flex flex-wrap gap-1.5 px-1 pt-0.5 pb-1.5"
      >
        {children}
      </ul>
    </div>
  </div>
);

export const ComposerBody = ({
  className,
  ...props
}: ComponentProps<"div">) => (
  <div
    className={cn(
      "bg-background relative rounded-xl shadow-[0_1px_2px_rgba(0,0,0,.06),0_0_0_1px_var(--border)] dark:shadow-[0_0_0_1px_var(--border)]",
      className
    )}
    data-slot="composer-body"
    {...props}
  />
);

/** Borderless auto-growing textarea: 3 lines minimum, 10 then it scrolls. */
export const ComposerTextarea = ({
  className,
  ...props
}: ComponentProps<"textarea">) => (
  <textarea
    className={cn(
      "text-md placeholder:text-fg-3 block field-sizing-content max-h-[calc(10lh+12px+8px)] min-h-[calc(3lh+12px+8px)] w-full resize-none bg-transparent px-3.5 pt-3 pb-2 leading-[1.45] outline-none",
      className
    )}
    data-slot="composer-textarea"
    {...props}
  />
);

export const ComposerFooter = ({
  className,
  ...props
}: ComponentProps<"div">) => (
  <div
    className={cn(
      "flex min-h-9 flex-wrap items-center gap-0.5 px-0.5 pt-1",
      className
    )}
    data-slot="composer-footer"
    {...props}
  />
);

interface AttachmentChipProps {
  attachment: ComposerAttachment;
  onRemove: (id: string) => void;
}

/** 40px chip: image thumbnail or a mono extension tile, name + size, remove. */
export const AttachmentChip = ({
  attachment,
  onRemove,
}: AttachmentChipProps) => {
  const { file, id, previewUrl } = attachment;
  const remove = useCallback(() => onRemove(id), [id, onRemove]);

  return (
    <li className="bg-background animate-pop-in group/chip relative flex h-10 max-w-[220px] items-center gap-2 rounded-lg py-1 pr-7 pl-1 shadow-[0_0_0_1px_var(--border)]">
      {previewUrl ? (
        <img
          alt=""
          className="bg-sunken size-8 shrink-0 rounded-md object-cover"
          height={32}
          src={previewUrl}
          width={32}
        />
      ) : (
        <span className="bg-sunken text-fg-2 grid size-8 shrink-0 place-items-center rounded-md font-mono text-[9.5px] tracking-[-0.01em]">
          {fileExtension(file.name)}
        </span>
      )}
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-sm font-medium">{file.name}</span>
        <span className="text-fg-3 text-2xs tabular-nums">
          {formatBytes(file.size)}
        </span>
      </span>
      <button
        aria-label={`Remove ${file.name}`}
        className="text-fg-3 hover:text-foreground hover:bg-surface-2 rounded-pill absolute top-1/2 right-1 grid size-5 -translate-y-1/2 place-items-center outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
        onClick={remove}
        onMouseDown={keepFocus}
        type="button"
      >
        <XIcon className="size-3" />
      </button>
    </li>
  );
};

interface ContextChipProps {
  icon: ReactNode;
  label: string;
  meta?: string;
  onRemove: () => void;
  removeLabel: string;
}

/** 40px chip for a referenced thread or agent, same shape as attachments. */
export const ContextChip = ({
  icon,
  label,
  meta,
  onRemove,
  removeLabel,
}: ContextChipProps) => (
  <li className="bg-background animate-pop-in relative flex h-10 max-w-[240px] items-center gap-2 rounded-lg py-1 pr-7 pl-1 shadow-[0_0_0_1px_var(--border)]">
    <span className="bg-sunken grid size-8 shrink-0 place-items-center rounded-md">
      {icon}
    </span>
    <span className="flex min-w-0 flex-col leading-tight">
      <span className="truncate text-sm font-medium">{label}</span>
      {meta ? (
        <span className="text-fg-3 text-2xs font-mono">{meta}</span>
      ) : null}
    </span>
    <button
      aria-label={removeLabel}
      className="text-fg-3 hover:text-foreground hover:bg-surface-2 rounded-pill absolute top-1/2 right-1 grid size-5 -translate-y-1/2 place-items-center outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
      onClick={onRemove}
      onMouseDown={keepFocus}
      type="button"
    >
      <XIcon className="size-3" />
    </button>
  </li>
);

interface ComposerToolButtonProps {
  children: ReactNode;
  label: string;
  onClick: () => void;
}

/** Ghost round `icon-sm` footer control (attach, mention…) with a tooltip. */
export const ComposerToolButton = ({
  children,
  label,
  onClick,
}: ComposerToolButtonProps) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        aria-label={label}
        className="rounded-full"
        onClick={onClick}
        onMouseDown={keepFocus}
        size="icon-sm"
        variant="ghost"
      >
        {children}
      </Button>
    </TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
);

interface AttachButtonProps {
  accept?: string;
  onFiles: (files: File[]) => void;
}

/** `+` icon button that opens the file chooser (the keyboard path to attach). */
export const AttachButton = ({ accept, onFiles }: AttachButtonProps) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const open = useCallback(() => inputRef.current?.click(), []);
  const onChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(event.target.files ?? []);
      if (files.length > 0) {
        onFiles(files);
      }
      event.target.value = "";
    },
    [onFiles]
  );

  return (
    <>
      <ComposerToolButton label="Attach files" onClick={open}>
        <PlusIcon className="size-4" />
      </ComposerToolButton>
      <input
        accept={accept}
        aria-hidden="true"
        className="hidden"
        data-slot="composer-file-input"
        multiple
        onChange={onChange}
        ref={inputRef}
        tabIndex={-1}
        type="file"
      />
    </>
  );
};

interface SendButtonProps {
  disabled: boolean;
  label: string;
  loading?: boolean;
  onClick: () => void;
  /** Keyboard hint shown in the tooltip, e.g. "↵ send · ⇧↵ new line". */
  shortcut?: string;
}

interface ComposerSubmitProps extends Omit<SendButtonProps, "shortcut"> {
  /** Verb for the ↵ shortcut in the send tooltip, e.g. "hand off" or "send". */
  action: string;
  /** Thread/session context usage; shows the ring next to send. */
  contextUsage?: ContextUsage;
  /** Hides the permission-mode picker (it is on by default). */
  hidePermissionMode?: boolean;
  /** Shows the permission-mode picker disabled with this tooltip. */
  permissionModeDisabledReason?: string;
}

/** Right end of the footer: permission mode, optional context ring, send. */
export const ComposerSubmit = ({
  action,
  contextUsage,
  hidePermissionMode = false,
  permissionModeDisabledReason,
  ...send
}: ComposerSubmitProps) => (
  <span className="ml-auto flex items-center gap-1 pl-2">
    {hidePermissionMode ? null : (
      <PermissionModePicker disabledReason={permissionModeDisabledReason} />
    )}
    {contextUsage ? <ContextRing usage={contextUsage} /> : null}
    <SendButton {...send} shortcut={`↵ ${action} · ⇧↵ new line`} />
  </span>
);

/** 30px circular primary send; spinner while sending (DESIGN.md 5.1 loading). */
export const SendButton = ({
  disabled,
  label,
  loading = false,
  onClick,
  shortcut,
}: SendButtonProps) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        aria-busy={loading || undefined}
        aria-label={label}
        className="relative size-7.5 rounded-full p-0 [&_svg]:size-4"
        disabled={disabled || loading}
        onClick={onClick}
        onMouseDown={keepFocus}
      >
        {loading ? (
          <span className="border-primary-foreground size-3.5 animate-spin rounded-full border-2 border-r-transparent" />
        ) : (
          <ArrowUpIcon strokeWidth={2.2} />
        )}
      </Button>
    </TooltipTrigger>
    <TooltipContent>
      {label}
      {shortcut ? (
        <span className="text-fg-inv/70 ml-1.5 font-mono">{shortcut}</span>
      ) : null}
    </TooltipContent>
  </Tooltip>
);
