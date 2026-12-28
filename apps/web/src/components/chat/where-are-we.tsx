import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useCallback, useId } from "react";
import { Collapse } from "#/components/ui/collapse.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { CardStatus, ChatOverview } from "#/lib/task-cards.ts";
import { taskCardId } from "#/lib/task-cards.ts";

// "Where are we?": a summary pinned at the top of a Home chat with several
// tasks, built from their cards (never written by a model). One line each,
// what needs the person first; a click scrolls to the task's card.

const DOT: Record<CardStatus, string> = {
  "needs-you": "bg-amber",
  ready: "bg-green",
  working: "bg-blue",
  done: "bg-fg-4",
  stopped: "bg-fg-4",
};

const scrollToCard = (key: string) => {
  document
    .querySelector(`#${CSS.escape(taskCardId(key))}`)
    ?.scrollIntoView({ behavior: "smooth", block: "center" });
};

const OverviewLine = ({ line }: { line: ChatOverview["lines"][number] }) => {
  const go = useCallback(() => scrollToCard(line.key), [line.key]);
  return (
    <li>
      <button
        className="hover:bg-surface-2 focus-visible:ring-ring flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-1 text-left text-sm outline-none focus-visible:ring-2"
        onClick={go}
        type="button"
      >
        <span
          aria-hidden="true"
          className={cn(
            "mt-[7px] size-1.5 shrink-0 rounded-full",
            DOT[line.status]
          )}
        />
        <span className="text-fg-2 min-w-0 flex-1">{line.text}</span>
      </button>
    </li>
  );
};

export const WhereAreWe = ({
  onToggle,
  open,
  overview,
}: {
  onToggle: () => void;
  open: boolean;
  overview: ChatOverview;
}) => {
  const id = useId();
  return (
    <section
      aria-label="Where are we?"
      className="bg-background/95 shadow-card sticky top-14 z-[5] mb-3 rounded-xl border backdrop-blur"
      data-where-are-we=""
    >
      <button
        aria-controls={id}
        aria-expanded={open}
        className="focus-visible:ring-ring flex w-full min-w-0 items-center gap-2 rounded-xl px-3.5 py-2.5 text-left outline-none focus-visible:ring-2"
        onClick={onToggle}
        type="button"
      >
        <span className="text-sm font-medium">Where are we?</span>
        <span className="text-fg-2 min-w-0 flex-1 truncate text-sm">
          {overview.headline}
        </span>
        <Icon
          aria-hidden="true"
          className={cn(
            "text-fg-3 ease-out-quint size-3.5 transition-transform duration-200",
            open && "rotate-90"
          )}
          icon={ArrowRight01Icon}
        />
      </button>
      <Collapse id={id} open={open}>
        <div className="min-h-0 overflow-hidden">
          <ul className="flex flex-col px-1.5 pb-2">
            {overview.lines.map((line) => (
              <OverviewLine key={line.key} line={line} />
            ))}
          </ul>
        </div>
      </Collapse>
    </section>
  );
};
