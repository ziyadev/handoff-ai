import {
  Add01Icon,
  ArrowUp02Icon,
  Attachment01Icon,
  Cancel01Icon,
  Loading03Icon,
  StopIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ChangeEvent, ComponentProps, MouseEvent, ReactNode } from "react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ContextUsage } from "#/components/composer/context-ring.tsx";
import { ContextRing } from "#/components/composer/context-ring.tsx";
import type { ComposerAttachment } from "#/components/composer/use-attachments.ts";
import {
  fileExtension,
  formatBytes,
} from "#/components/composer/use-attachments.ts";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import { prefersReducedMotion } from "#/hooks/use-stick-to-bottom.ts";

// The rich composer (DESIGN.md 12 Composer): one elevated `popover` card with
// a hairline ring and a soft drop (textarea, tools, send), optionally docked
// between a sunken tray above (recipients, references) and a sunken footer
// strip below (mode, model, context, key hint). Home, threads and sessions
// all share it.

// Keeps focus in the textarea when a frame control is clicked.
export const keepFocus = (event: MouseEvent) => event.preventDefault();

const INTERACTIVE =
  "button,a,input,select,textarea,label,[role=button],[role=combobox],[role=menuitem],[role=option],[contenteditable]";

const hasFiles = (event: DragEvent) =>
  Array.from(event.dataTransfer?.types ?? []).includes("Files");

// The hairline is an inset ring (not a border) so the fill reaches the edge;
// focus only brightens it to `border-strong`, never a halo around the card.
const FRAME = cn(
  "bg-popover rounded-2xl transition-shadow duration-140 ease-[cubic-bezier(0.23,1,0.32,1)]",
  "shadow-[0_4px_20px_rgb(0_0_0/0.035),inset_0_0_0_1px_var(--border)]",
  "focus-within:shadow-[0_4px_20px_rgb(0_0_0/0.05),inset_0_0_0_1px_var(--border-strong)]",
  "dark:shadow-[0_6px_24px_-8px_rgb(0_0_0/0.5),inset_0_0_0_1px_var(--border)]",
  "dark:focus-within:shadow-[0_6px_24px_-8px_rgb(0_0_0/0.55),inset_0_0_0_1px_var(--border-strong)]"
);

interface ComposerFrameProps {
  children: ReactNode;
  /** Outer classes (placed on the dock when a tray or footer is docked). */
  className?: string;
  /**
   * Slim sunken strip docked under the bottom edge (mode, context, key hint).
   * The card overlaps its top so it reads as a tab behind it.
   */
  footer?: ReactNode;
  /** Files dropped anywhere on the frame. */
  onFiles?: (files: File[]) => void;
  /**
   * Slim sunken strip docked behind the top edge (mentioned recipients). The
   * card overlaps its bottom so it reads as a tab behind it. Pass `null` to
   * collapse it (animated); leave it undefined when there is never a tray.
   */
  tray?: ReactNode;
}

// Shared look of the docked strips: sunken fill and the card's inset hairline.
const STRIP =
  "bg-sunken text-fg-3 text-xs shadow-[inset_0_0_0_1px_var(--border)]";

interface ComposerTrayProps {
  children: ReactNode;
}

/**
 * ~30px visible strip; its last 12px sit under the card's rounded top. It
 * grows and fades in when it has content and collapses (keeping the last
 * content while it closes) when it has none.
 */
const ComposerTray = ({ children }: ComposerTrayProps) => {
  const open = Boolean(children);
  const [shown, setShown] = useState<ReactNode>(children);

  useEffect(() => {
    if (children) {
      setShown(children);
    }
  }, [children]);

  return (
    <div
      aria-hidden={!open}
      className={cn(
        "grid transition-[grid-template-rows,opacity,margin] duration-160 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-opacity",
        open
          ? "-mb-3 grid-rows-[1fr] opacity-100"
          : "mb-0 grid-rows-[0fr] opacity-0"
      )}
      data-slot="composer-tray"
      inert={!open}
    >
      <div className="min-h-0 overflow-hidden">
        <div className={cn(STRIP, "rounded-t-2xl px-3 pb-3")}>
          <div className="flex h-7.5 min-w-0 items-center gap-1.5">
            {children || shown}
          </div>
        </div>
      </div>
    </div>
  );
};

interface ComposerDockFooterProps {
  children: ReactNode;
}

/** ~30px visible strip below the card; its first 12px sit under the card. */
const ComposerDockFooter = ({ children }: ComposerDockFooterProps) => (
  <div
    className={cn(STRIP, "@container/strip -mt-3 rounded-b-2xl px-1.5 pt-3")}
    data-slot="composer-dock-footer"
  >
    {/* Too narrow for every picker (a phone): the row scrolls sideways
        instead of running past the card's edge. */}
    <div className="flex h-7.5 min-w-0 scrollbar-none items-center gap-1.5 overflow-x-auto">
      {children}
    </div>
  </div>
);

export const ComposerFrame = ({
  children,
  className,
  footer,
  onFiles,
  tray,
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

  const docked = tray !== undefined || Boolean(footer);
  const frame = (
    <div
      className={cn(
        "group/composer relative flex flex-col",
        FRAME,
        docked ? undefined : className
      )}
      data-dragging={dragging || undefined}
      data-slot="composer"
      ref={frameRef}
    >
      {children}
      {dragging ? (
        <div
          aria-hidden="true"
          className="border-brand-line bg-brand-soft text-brand animate-pop-in pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-2xl border-[1.5px] border-dashed backdrop-blur-[1px]"
        >
          <span className="bg-background flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-medium">
            <Icon className="size-3.5" icon={Attachment01Icon} />
            Drop files to attach
          </span>
        </div>
      ) : null}
    </div>
  );

  if (!docked) {
    return frame;
  }
  return (
    <div className={cn("flex flex-col", className)} data-slot="composer-dock">
      {tray === undefined ? null : <ComposerTray>{tray}</ComposerTray>}
      {frame}
      {footer ? <ComposerDockFooter>{footer}</ComposerDockFooter> : null}
    </div>
  );
};

interface ComposerHeaderProps {
  children?: ReactNode;
  /** Extra classes for the chip list (padding inside the single card). */
  className?: string;
  /** The header collapses (animated) when there is nothing to show. */
  open: boolean;
}

/** Context row above the body: attachments, mentioned threads. */
export const ComposerHeader = ({
  children,
  className,
  open,
}: ComposerHeaderProps) => (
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
        className={cn("flex flex-wrap gap-1.5 px-1 pt-0.5 pb-1.5", className)}
      >
        {children}
      </ul>
    </div>
  </div>
);

const GROW_MS = 140;

/**
 * Eases the textarea between heights as lines come and go (it sizes itself to
 * its text, which CSS can't transition). A new height starts from wherever
 * the last change had got to.
 */
const useGrowth = (value: ComponentProps<"textarea">["value"]) => {
  const ref = useRef<HTMLTextAreaElement>(null);
  const height = useRef<number | undefined>(undefined);
  const growth = useRef<Animation | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the text decides the height
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) {
      return;
    }
    const running = growth.current?.playState === "running";
    const from = running ? node.offsetHeight : height.current;
    if (running) {
      growth.current?.cancel();
    }
    const to = node.offsetHeight;
    const target = height.current;
    height.current = to;
    if (from === undefined || from === to || prefersReducedMotion()) {
      return;
    }
    growth.current = node.animate(
      [{ height: `${from}px` }, { height: `${to}px` }],
      {
        duration: running && target === to ? GROW_MS / 2 : GROW_MS,
        easing: "cubic-bezier(0.23, 1, 0.32, 1)",
      }
    );
  }, [value]);
  return ref;
};

/** Borderless auto-growing textarea: 3 lines minimum, 10 then it scrolls. */
export const ComposerTextarea = ({
  className,
  ref,
  ...props
}: ComponentProps<"textarea">) => {
  const growthRef = useGrowth(props.value);
  const attach = useCallback(
    (node: HTMLTextAreaElement | null) => {
      growthRef.current = node;
      if (typeof ref === "function") {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
    },
    [growthRef, ref]
  );
  return (
    <textarea
      className={cn(
        "text-md placeholder:text-fg-3 block field-sizing-content max-h-[calc(10lh+12px+8px)] min-h-[calc(3lh+12px+8px)] w-full resize-none bg-transparent px-3.5 pt-3 pb-2 leading-[1.45] outline-none",
        className
      )}
      data-slot="composer-textarea"
      dir="auto"
      ref={attach}
      {...props}
    />
  );
};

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

/** The chip's second line: size, upload progress or the upload error. */
const chipDetail = (attachment: ComposerAttachment) => {
  if (attachment.status === "uploading") {
    return "Uploading…";
  }
  if (attachment.status === "error") {
    return attachment.error ?? "Upload failed";
  }
  return formatBytes(attachment.file.size);
};

/** 40px chip: image thumbnail or a mono extension tile, name + size, remove. */
export const AttachmentChip = ({
  attachment,
  onRemove,
}: AttachmentChipProps) => {
  const { file, id, previewUrl, status } = attachment;
  const remove = useCallback(() => onRemove(id), [id, onRemove]);

  return (
    <li
      aria-busy={status === "uploading"}
      className={cn(
        "bg-background animate-pop-in group/chip relative flex h-10 max-w-[220px] items-center gap-2 rounded-lg py-1 pr-7 pl-1 shadow-[0_0_0_1px_var(--border)]",
        status === "error" && "shadow-[0_0_0_1px_var(--red)]"
      )}
    >
      {status === "uploading" ? (
        <span className="bg-background/60 absolute top-1 left-1 z-10 grid size-8 place-items-center rounded-md">
          <Icon
            aria-hidden="true"
            className="text-fg-2 size-4 animate-spin"
            icon={Loading03Icon}
          />
        </span>
      ) : null}
      {previewUrl ? (
        <img
          alt=""
          className="bg-sunken size-8 shrink-0 rounded-md object-cover"
          height={32}
          src={previewUrl}
          width={32}
        />
      ) : (
        <span className="bg-sunken text-fg-2 grid size-8 shrink-0 place-items-center rounded-md font-mono text-[10.5px] tracking-[-0.01em]">
          {fileExtension(file.name)}
        </span>
      )}
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-sm font-medium">{file.name}</span>
        <span
          className={cn(
            "text-2xs truncate tabular-nums",
            status === "error" ? "text-red" : "text-fg-3"
          )}
        >
          {chipDetail(attachment)}
        </span>
      </span>
      <button
        aria-label={`Remove ${file.name}`}
        className="text-fg-3 hover:text-foreground hover:bg-surface-2 rounded-pill absolute top-1/2 right-1 grid size-5 -translate-y-1/2 place-items-center outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
        onClick={remove}
        onMouseDown={keepFocus}
        type="button"
      >
        <Icon className="size-3" icon={Cancel01Icon} />
      </button>
    </li>
  );
};

interface ComposerTrayChipProps {
  icon: ReactNode;
  label: string;
  onRemove: () => void;
  removeLabel: string;
}

/** Compact 20px removable chip for the docked tray (mentions, references). */
export const ComposerTrayChip = ({
  icon,
  label,
  onRemove,
  removeLabel,
}: ComposerTrayChipProps) => (
  <li className="bg-background text-fg-2 animate-pop-in rounded-pill inline-flex h-5 min-w-0 shrink-0 items-center gap-1 pr-0.5 pl-[3px] shadow-[0_0_0_1px_var(--border)]">
    <span className="grid size-3.5 shrink-0 place-items-center overflow-hidden">
      {icon}
    </span>
    <span className="max-w-[160px] truncate">{label}</span>
    <button
      aria-label={removeLabel}
      className="text-fg-3 hover:text-foreground hover:bg-surface-2 grid size-4 shrink-0 place-items-center rounded-full transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
      onClick={onRemove}
      onMouseDown={keepFocus}
      type="button"
    >
      <Icon className="size-2.5" icon={Cancel01Icon} />
    </button>
  </li>
);

interface ComposerToolButtonProps {
  children: ReactNode;
  label: string;
  onClick: () => void;
}

/** Quiet 28px round ghost footer control (attach, mention…) with a tooltip. */
export const ComposerToolButton = ({
  children,
  label,
  onClick,
}: ComposerToolButtonProps) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        aria-label={label}
        className="text-fg-3 hover:text-foreground size-7 rounded-full"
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
        <Icon className="size-4" icon={Add01Icon} />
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
  /** Quiet content before the pickers (e.g. the keyboard hint). */
  hint?: ReactNode;
  /**
   * Set while the agent works: Stop shows, always; Send shows next to it
   * only once there is something to send.
   */
  onStop?: () => void;
}

/**
 * Right end of the footer: optional context ring, send. The permission mode
 * lives in the docked footer strip (ComposerStrip).
 */
export const ComposerSubmit = ({
  action,
  contextUsage,
  hint,
  onStop,
  ...send
}: ComposerSubmitProps) => (
  <span className="ml-auto flex items-center gap-1 pl-2">
    {hint}
    {contextUsage ? <ContextRing usage={contextUsage} /> : null}
    {onStop ? <StopButton onClick={onStop} /> : null}
    {onStop && send.disabled ? null : (
      <SendButton {...send} shortcut={`↵ ${action} · ⇧↵ new line`} />
    )}
  </span>
);

/** The send disc while the agent works: a square that stops it (Esc). */
export const StopButton = ({ onClick }: { onClick: () => void }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        aria-label="Stop"
        className="ease-out-quint animate-in fade-in-0 zoom-in-90 relative size-8 rounded-full p-0 transition-[background-color,scale] duration-180 active:scale-[0.92] motion-reduce:animate-none [&_svg]:size-3.5"
        data-slot="composer-stop"
        onClick={onClick}
        onMouseDown={keepFocus}
      >
        <Icon icon={StopIcon} />
      </Button>
    </TooltipTrigger>
    <TooltipContent>
      Stop
      <span className="text-fg-inv/70 ml-1.5 font-mono">Esc</span>
    </TooltipContent>
  </Tooltip>
);

// Empty: a muted `surface-3` disc on the popover card. Ready: the filled primary disc. Sending: primary.
const sendState = (disabled: boolean, loading: boolean) => {
  if (loading) {
    return "disabled:opacity-80";
  }
  if (disabled) {
    return "disabled:bg-surface-3 disabled:text-fg-3 disabled:opacity-100 disabled:shadow-none";
  }
};

/** 32px circular send; muted while empty, primary when ready, spinner while sending. */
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
        className={cn(
          "ease-out-quint [&_svg]:ease-out-quint relative size-8 rounded-full p-0 transition-[background-color,color,scale,box-shadow] duration-180 active:scale-[0.92] motion-reduce:scale-100 [&_svg]:size-4 [&_svg]:opacity-100 [&_svg]:transition-transform [&_svg]:duration-180",
          disabled && !loading && "scale-[0.94] [&_svg]:translate-y-px",
          sendState(disabled, loading)
        )}
        disabled={disabled || loading}
        onClick={onClick}
        onMouseDown={keepFocus}
      >
        {loading ? (
          <span className="border-primary-foreground size-3.5 animate-spin rounded-full border-2 border-r-transparent" />
        ) : (
          <Icon icon={ArrowUp02Icon} />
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
