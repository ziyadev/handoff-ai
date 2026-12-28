import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  FlashIcon,
  RepeatIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useRoutineActions } from "#/components/routines/routine-actions.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { routineLinkOf } from "#/lib/inbox.ts";
import type { RoutineRow } from "#/lib/routines.ts";

// A routine an agent set up in a chat (create_routine), as one plain
// approval under the reply: what happens, when, and "Yes, turn it on". After
// the yes it closes to one line. DESIGN.md: a bordered card, the brand only
// on the line around what waits for the person.

const FOCUS_RING = "outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]";

const Fact = ({
  icon,
  label,
  text,
}: {
  icon: AppIcon;
  label: string;
  text: string;
}) => (
  <li className="flex min-w-0 items-start gap-2 text-sm leading-[1.5]">
    <Icon
      aria-hidden="true"
      className="text-fg-3 mt-[3px] size-3.5 shrink-0"
      icon={icon}
    />
    <span className="min-w-0 [overflow-wrap:anywhere]">
      <span className="text-fg-3">{label}: </span>
      {text}
    </span>
  </li>
);

const waitsForYes = (routine: RoutineRow): boolean =>
  routine.status !== "active" && routine.pauseReason === "awaiting_approval";

const RoutineProposalCard = ({ routine }: { routine: RoutineRow }) => {
  const { pending, resume, remove } = useRoutineActions(routine);
  const waiting = waitsForYes(routine);
  const headline = `Turn on “${routine.name}”?`;
  if (!waiting) {
    const on = routine.status === "active";
    return (
      <section
        aria-label={routine.name}
        className="bg-card flex min-h-9 items-center gap-2 rounded-xl border px-3 py-1.5 text-sm"
        data-testid="routine-proposal"
      >
        <Icon
          aria-hidden="true"
          className={cn("size-3.5 shrink-0", on ? "text-green" : "text-fg-4")}
          icon={on ? CheckmarkCircle02Icon : RepeatIcon}
        />
        <span aria-live="polite" className="shrink-0 font-medium">
          {on ? "On" : "Off"}
        </span>
        <span className="text-fg-2 min-w-0 flex-1 truncate">
          {routine.name}
        </span>
        <Link
          className={cn(
            "text-fg-3 hover:text-foreground flex items-center gap-1 rounded-sm text-xs font-medium",
            FOCUS_RING
          )}
          {...routineLinkOf(routine._id)}
        >
          Open
          <Icon aria-hidden="true" className="size-3" icon={ArrowRight01Icon} />
        </Link>
      </section>
    );
  }
  return (
    <section
      aria-label={headline}
      className="border-brand-line flex flex-col gap-2.5 rounded-xl border bg-[color-mix(in_srgb,var(--brand)_3.5%,transparent)] px-3.5 py-3"
      data-testid="routine-proposal"
    >
      <div className="flex flex-col gap-1">
        <p className="text-fg-3 text-2xs font-semibold tracking-[0.06em] uppercase">
          Handoff asks for your OK
        </p>
        <h3 className="text-base font-semibold">{headline}</h3>
      </div>
      <ul className="flex flex-col gap-1">
        <Fact
          icon={Clock01Icon}
          label="When"
          text={routine.when ?? routine.whenPreview ?? "On its schedule"}
        />
        <Fact icon={FlashIcon} label="Handoff will" text={routine.prompt} />
      </ul>
      {routine.whenPreview ? (
        <p className="text-fg-3 text-xs">{routine.whenPreview}</p>
      ) : null}
      {routine.canEdit ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button disabled={pending} onClick={resume} size="sm">
            Yes, turn it on
          </Button>
          <Button disabled={pending} onClick={remove} size="sm" variant="ghost">
            Not now
          </Button>
          <Link
            className={cn(
              "text-fg-3 hover:text-foreground ml-auto rounded-sm text-xs font-medium",
              FOCUS_RING
            )}
            {...routineLinkOf(routine._id)}
          >
            Change something…
          </Link>
        </div>
      ) : (
        <p className="text-fg-3 text-xs">
          Only {routine.ownerName} can turn it on.
        </p>
      )}
    </section>
  );
};

/** The routines an agent set up in this chat, each as one card. */
export const RoutineProposals = ({
  threadId,
}: {
  threadId: Id<"threads"> | undefined;
}) => {
  const { data } = useQuery({
    ...convexQuery(api.routines.proposedIn, threadId ? { threadId } : "skip"),
  });
  if (!data || data.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-2 py-2.5">
      {data.map((routine) => (
        <RoutineProposalCard key={routine._id} routine={routine} />
      ))}
    </div>
  );
};
