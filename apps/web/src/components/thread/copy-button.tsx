import { Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Icon } from "#/components/ui/icon.tsx";

const COPIED_MS = 1500;

/**
 * Quiet copy control for text in the thread. It shows while its `group/copy`
 * is hovered or focused, and always where there is no hover (touch).
 * No fade, and `isolate`: rows pass under a resting pointer while the thread
 * scrolls, and showing the button must not cost a layer or a layout.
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
        "text-fg-3 hover:text-foreground bg-background isolate grid size-6 place-items-center rounded-md border opacity-0 outline-none group-hover/copy:opacity-100 focus-visible:opacity-100 focus-visible:shadow-[0_0_0_2px_var(--ring)] [@media(hover:none)]:opacity-100",
        copied && "opacity-100",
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
