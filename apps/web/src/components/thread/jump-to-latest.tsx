import { ArrowDown02Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";

const unreadText = (count: number, noun: string) =>
  `${count} new ${count === 1 ? noun : `${noun}s`}`;

/**
 * Floats over the bottom-centre of a scroll area (its parent must be
 * `relative`) while the reader is scrolled up; "N new" when items arrived.
 */
export const JumpToLatest = ({
  noun = "message",
  onClick,
  unreadCount,
  visible,
}: {
  /** What the unread items are called ("message" -> "3 new messages"). */
  noun?: string;
  onClick: () => void;
  unreadCount: number;
  visible: boolean;
}) => {
  const unread = unreadCount > 0;
  const label = unread
    ? `${unreadText(unreadCount, noun)}, jump to latest`
    : "Jump to latest";
  return (
    <>
      <span aria-live="polite" className="sr-only" role="status">
        {visible && unread ? unreadText(unreadCount, noun) : ""}
      </span>
      <Button
        aria-label={label}
        className={cn(
          "rounded-pill shadow-pop absolute bottom-3 left-1/2 z-10 -translate-x-1/2 transition-[opacity,translate,background-color] duration-140 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:translate-y-0",
          unread && "gap-1 px-2.5",
          visible
            ? "translate-y-0 opacity-100"
            : "pointer-events-none translate-y-2 opacity-0"
        )}
        inert={!visible}
        onClick={onClick}
        size={unread ? "default" : "icon"}
        type="button"
        variant={unread ? "default" : "secondary"}
      >
        <Icon aria-hidden="true" className="size-3.5" icon={ArrowDown02Icon} />
        {unread ? (
          <span className="tabular-nums">{unreadCount} new</span>
        ) : null}
      </Button>
    </>
  );
};
