import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { Fragment, useCallback } from "react";
import { Icon } from "#/components/ui/icon.tsx";
import { deepTrails } from "#/lib/delegation-path.ts";
import type { AgentParticipant, AgentState } from "#/lib/thread-types.ts";

// Breadcrumbs of who handed work to whom on a thread run by a hierarchy:
// "Riyadh Shop Manager → Marketing → Posters → Poster Designer", one line
// per deepest live branch, each name opening that agent like a row does.
// Nothing on a flat thread (lead and specialists only).

const STATE_TEXT: Partial<Record<AgentState, string>> = {
  working: "Working",
  "needs-you": "Needs you",
};

const STATE_DOT: Partial<Record<AgentState, string>> = {
  working: "bg-st-progress motion-safe:animate-pulse",
  "needs-you": "bg-brand",
};

const TrailName = ({
  agent,
  last,
  onOpen,
}: {
  agent: AgentParticipant;
  last: boolean;
  onOpen: (agent: AgentParticipant) => void;
}) => {
  const open = useCallback(() => onOpen(agent), [agent, onOpen]);
  return (
    <button
      className={cn(
        "hover:text-foreground max-w-[150px] truncate rounded outline-none hover:underline focus-visible:shadow-[0_0_0_2px_var(--ring)]",
        last ? "text-foreground font-medium" : "text-fg-3"
      )}
      onClick={open}
      title={agent.name}
      type="button"
    >
      {agent.name}
    </button>
  );
};

export const DelegationTrails = ({
  agents,
  onOpen,
}: {
  agents: readonly AgentParticipant[];
  onOpen: (agent: AgentParticipant) => void;
}) => {
  const trails = deepTrails(agents);
  if (trails.length === 0) {
    return null;
  }
  return (
    <ul
      aria-label="Who handed work to whom"
      className="mb-2 flex flex-col gap-1 px-4"
    >
      {trails.map((trail) => {
        const last = trail.at(-1);
        const state = last ? STATE_TEXT[last.status] : undefined;
        return (
          <li
            className="text-2xs flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5"
            key={trail.map((agent) => agent.id).join(">")}
          >
            {trail.map((agent, index) => (
              <Fragment key={agent.id}>
                {index > 0 ? (
                  <Icon
                    aria-label="handed to"
                    className="text-fg-4 size-3 shrink-0"
                    icon={ArrowRight01Icon}
                  />
                ) : null}
                <TrailName
                  agent={agent}
                  last={index === trail.length - 1}
                  onOpen={onOpen}
                />
              </Fragment>
            ))}
            {state && last ? (
              <span className="text-fg-2 ml-1 inline-flex items-center gap-1">
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 rounded-full",
                    STATE_DOT[last.status]
                  )}
                />
                {state}
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
};
