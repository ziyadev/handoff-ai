import { ArrowRight01Icon, ArrowRight02Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import { Collapse } from "#/components/ui/collapse.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { Participant } from "#/lib/thread-types.ts";
import type { QuietActivity } from "#/lib/timeline-rows.ts";

// Bookkeeping in the timeline (status changes, links, delegations) as single
// muted lines, so the conversation around it reads like a chat. A line with
// more to it opens in place; a run of them folds into one.

export const LINE =
  "text-fg-3 flex min-h-7 w-full items-center gap-2.5 py-0.5 text-left text-sm";

/** An icon and one line of text, cut to fit; opens `children` when there are any. */
export const QuietLine = ({
  at,
  children,
  icon,
  text,
}: {
  at: string;
  children?: ReactNode;
  icon: AppIcon;
  text: ReactNode;
}) => {
  const id = useId();
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((current) => !current), []);
  const line = (
    <>
      <span className="grid w-6 shrink-0 place-items-center">
        <Icon aria-hidden="true" className="text-fg-4 size-3.5" icon={icon} />
      </span>
      <span
        className={cn(
          "min-w-0",
          children ? "truncate" : "[overflow-wrap:anywhere]"
        )}
      >
        {text}
      </span>
      <time className="text-fg-3 shrink-0 text-xs tabular-nums">{at}</time>
      {children ? (
        <Icon
          aria-hidden="true"
          className={cn(
            "text-fg-4 ease-out-quint size-3 shrink-0 transition-transform duration-200",
            open && "rotate-90"
          )}
          icon={ArrowRight01Icon}
        />
      ) : null}
    </>
  );
  if (!children) {
    return <div className={LINE}>{line}</div>;
  }
  return (
    <div>
      <button
        aria-controls={id}
        aria-expanded={open}
        className={cn(
          LINE,
          "hover:text-fg-2 rounded-md transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
        )}
        onClick={toggle}
        type="button"
      >
        {line}
      </button>
      <Collapse className="pt-1 pb-2 pl-[34px]" id={id} open={open}>
        {children}
      </Collapse>
    </div>
  );
};

const MAX_NAMES = 2;

/** "4 updates · delegated to Fixer and Tester", from what the run holds. */
export const runText = (
  items: readonly QuietActivity[],
  byId: ReadonlyMap<string, Participant>
): string => {
  const names = [
    ...new Set(
      items.flatMap((item) =>
        item.type === "delegation" ? (byId.get(item.toId)?.name ?? []) : []
      )
    ),
  ];
  const count = `${items.length} updates`;
  if (names.length === 0) {
    return count;
  }
  const more = names.length - MAX_NAMES;
  const shown = names.slice(0, MAX_NAMES);
  return more > 0
    ? `${count} · delegated to ${shown.join(", ")} and ${more} more`
    : `${count} · delegated to ${shown.join(" and ")}`;
};

/** "Handoff → Fixer: what it was asked to do". */
export const DelegationText = ({
  from,
  summary,
  to,
}: {
  from: string;
  summary: ReactNode;
  to: string;
}) => (
  <>
    <span className="text-fg-2 font-medium">{from}</span>
    <Icon
      aria-label="delegated to"
      className="text-fg-4 mx-1 inline size-3 align-[-1px]"
      icon={ArrowRight02Icon}
    />
    <span className="text-fg-2 font-medium">{to}</span>
    {": "}
    {summary}
  </>
);
