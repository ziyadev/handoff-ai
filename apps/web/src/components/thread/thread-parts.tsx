import { cn } from "cn";
import type { ReactNode } from "react";
import { Fragment } from "react";
import { AgentAvatar, UserAvatar } from "#/components/entity-avatars.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { harnessHue } from "#/lib/mock-data.ts";
import { LEAD_ID } from "#/lib/mock-orchestrators.ts";
import type { AgentState, Participant } from "#/lib/mock-thread.ts";
import {
  useViewer,
  withViewerHuman,
  withViewerMentions,
} from "#/lib/viewer.ts";

const MENTION = /@(?<handle>[\w-]+)/gu;

export const agentStateLabel: Record<AgentState, string> = {
  working: "Working",
  "needs-you": "Needs you",
  done: "Done",
  error: "Error",
  paused: "Paused",
};

const agentStateVariant = {
  working: "amber",
  "needs-you": "brand",
  done: "green",
  error: "red",
  paused: "default",
} as const;

/** DESIGN.md 5.9 tinted badge with a leading dot; pulses while working. */
export const AgentStateChip = ({
  state,
  className,
}: {
  className?: string;
  state: AgentState;
}) => (
  <Badge className={className} variant={agentStateVariant[state]}>
    <span
      aria-hidden="true"
      className={cn(
        "size-1.5 rounded-full bg-current",
        state === "working" && "animate-pulse"
      )}
    />
    {agentStateLabel[state]}
  </Badge>
);

/** Five tones shared by agent and session states (panel rows, rails, session rows). */
export type PipTone = "working" | "attention" | "done" | "error" | "idle";

export const agentPipTone: Record<AgentState, PipTone> = {
  working: "working",
  "needs-you": "attention",
  done: "done",
  error: "error",
  paused: "idle",
};

const pipColor: Record<PipTone, string> = {
  working: "bg-st-progress motion-safe:animate-pulse",
  attention: "bg-brand",
  done: "bg-green",
  error: "bg-red",
  idle: "bg-fg-4",
};

/** Tinted badge variant for a tone (DESIGN.md 5.9). */
export const pipBadgeVariant = {
  working: "amber",
  attention: "brand",
  done: "green",
  error: "red",
  idle: "default",
} as const satisfies Record<PipTone, string>;

/**
 * An avatar with an 8px status pip at the bottom-right, ringed by the surface
 * behind it (`--pip-ring`, defaults to the background) so it reads as cut out.
 */
export const AvatarWithPip = ({
  children,
  className,
  label,
  tone,
}: {
  children: ReactNode;
  className?: string;
  /** Screen-reader state, e.g. "Working". */
  label?: string;
  tone: PipTone | undefined;
}) => (
  <span className={cn("relative inline-grid shrink-0", className)}>
    {children}
    {tone ? (
      <span
        aria-hidden="true"
        className={cn(
          "absolute -right-[3px] -bottom-[3px] size-2 rounded-full shadow-[0_0_0_2px_var(--pip-ring,var(--background))] transition-[box-shadow]",
          pipColor[tone]
        )}
      />
    ) : null}
    {label ? <span className="sr-only">{label}</span> : null}
  </span>
);

/** Humans are round, agents are rounded squares (DESIGN.md 5.11). */
export const ParticipantAvatar = ({
  participant,
  size = 22,
  className,
}: {
  className?: string;
  participant: Participant | undefined;
  size?: number;
}) => {
  const viewer = useViewer();
  if (!participant) {
    return null;
  }
  if (participant.kind === "human") {
    const human = withViewerHuman(participant, viewer);
    return (
      <UserAvatar
        className={className}
        color={human.color}
        image={human.image}
        name={human.name}
        size={size}
      />
    );
  }
  if (participant.kind === "orchestrator" || !participant.harness) {
    const orchestratorId =
      participant.kind === "orchestrator"
        ? participant.orchestratorId
        : LEAD_ID;
    const lead = orchestratorId === LEAD_ID;
    return (
      <OrchestratorAvatar
        // Rings (header stack) follow the tile's 28% corners.
        className={cn("rounded-[28%]", className)}
        corner={!lead}
        orchestratorId={orchestratorId}
        size={size}
      />
    );
  }
  return (
    <AgentAvatar
      className={className}
      harness={participant.harness}
      hue={harnessHue[participant.harness]}
      size={size}
    />
  );
};

const withMentions = (text: string, keyPrefix: string): ReactNode[] => {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(MENTION)) {
    const start = match.index ?? 0;
    if (start > cursor) {
      parts.push(text.slice(cursor, start));
    }
    parts.push(
      <span
        className="text-brand bg-brand-soft rounded-sm px-[3px] font-medium"
        key={`${keyPrefix}-${start}`}
      >
        {match[0]}
      </span>
    );
    cursor = start + match[0].length;
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
};

/** `@handle` tokens render as DESIGN.md 5.9 mentions, `code` as inline mono. */
export const MessageBody = ({ body }: { body: string }) => {
  const viewer = useViewer();
  // Odd segments sit between backticks.
  const segments = withViewerMentions(body, viewer).split("`");
  return (
    <>
      {segments.map((segment, index) =>
        index % 2 === 1 ? (
          <code
            className="bg-surface-2 rounded-sm px-1 font-mono text-[0.92em] tracking-[-0.01em]"
            // biome-ignore lint/suspicious/noArrayIndexKey: segments of a static string never reorder
            key={index}
          >
            {segment}
          </code>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: segments of a static string never reorder
          <Fragment key={index}>
            {withMentions(segment, String(index))}
          </Fragment>
        )
      )}
    </>
  );
};

/** 11px uppercase eyebrow used for panel and sheet sections. */
export const Eyebrow = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => (
  <h2
    className={cn(
      "text-fg-3 text-2xs flex items-center gap-2 font-semibold tracking-[0.06em] uppercase",
      className
    )}
  >
    {children}
  </h2>
);

export const formatUsd = (value: number) => `$${value.toFixed(2)}`;
