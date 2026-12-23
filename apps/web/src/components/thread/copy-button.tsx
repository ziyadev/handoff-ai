import { Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Icon } from "#/components/ui/icon.tsx";

const COPIED_MS = 1500;

/**
 * Hidden by colour, not `opacity`: a thread has hundreds of these, and rows
 * pass under a resting pointer while it scrolls. Opacity would give each a
 * compositing effect and lay the row out again when it shows.
 */
const SHOWN =
  "border-transparent text-transparent group-data-hovered/copy:border-border group-data-hovered/copy:bg-background group-data-hovered/copy:text-fg-3 hover:text-foreground! focus-visible:border-border focus-visible:bg-background focus-visible:text-fg-3 [@media(hover:none)]:border-border [@media(hover:none)]:bg-background [@media(hover:none)]:text-fg-3";

/** How long the pointer rests on a message before its button shows. */
const REST_MS = 60;
const GROUP = "[data-copy-group]";

const enclosingGroups = (target: EventTarget | null) => {
  const groups = new Set<Element>();
  let group = target instanceof Element ? target.closest(GROUP) : null;
  while (group) {
    groups.add(group);
    group = group.parentElement?.closest(GROUP) ?? null;
  }
  return groups;
};

/**
 * Marks the groups under the pointer once it rests there. `:hover` would
 * restyle and repaint every message that passes under it during a scroll.
 */
const watchPointer = () => {
  let marked = new Set<Element>();
  let timer: number | undefined;
  document.addEventListener(
    "pointerover",
    ({ target }) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const groups = enclosingGroups(target);
        for (const group of marked) {
          group.toggleAttribute("data-hovered", groups.has(group));
        }
        for (const group of groups) {
          group.toggleAttribute("data-hovered", true);
        }
        marked = groups;
      }, REST_MS);
    },
    { passive: true }
  );
};

let watching = false;
/** One listener for the page, from the first copy button on. */
const watchPointerOnce = () => {
  if (!watching) {
    watching = true;
    watchPointer();
  }
};

/**
 * Quiet copy control for text in the thread. It shows while its
 * `group/copy` (with `data-copy-group`) is hovered or focused, and always where there is no hover (touch).
 */
export const CopyButton = ({
  className,
  label,
  text,
}: {
  className?: string;
  label: string;
  text: string;
}) => {
  const [copied, setCopied] = useState(false);
  useEffect(watchPointerOnce, []);
  useEffect(() => {
    if (copied) {
      const timer = window.setTimeout(() => setCopied(false), COPIED_MS);
      return () => window.clearTimeout(timer);
    }
  }, [copied]);
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      toast.error("Couldn't copy. Select the text instead.");
    }
  }, [text]);
  return (
    <button
      aria-label={copied ? "Copied" : label}
      className={cn(
        "grid size-6 place-items-center rounded-md border outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
        SHOWN,
        copied && "text-green bg-background border-border",
        className
      )}
      onClick={copy}
      type="button"
    >
      <Icon
        aria-hidden="true"
        className={cn("size-3", copied && "text-green")}
        icon={copied ? Tick02Icon : Copy01Icon}
      />
    </button>
  );
};
