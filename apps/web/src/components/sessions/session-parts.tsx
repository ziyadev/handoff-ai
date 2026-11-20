import { cn } from "cn";
import { BotIcon } from "lucide-react";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import type { SessionSheetData } from "#/components/sessions/session-types.ts";
import type { PipTone } from "#/components/thread/thread-parts.tsx";
import { pipBadgeVariant } from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import type {
  MockSession,
  SessionDriver,
  SessionState,
} from "#/lib/mock-sessions.ts";
import { sessionStateLabel } from "#/lib/mock-sessions.ts";
import type { Viewer } from "#/lib/viewer.ts";
import { isViewerId, useViewer } from "#/lib/viewer.ts";

/** Session states on the shared pip / badge tones (thread-parts `PipTone`). */
export const sessionPipTone: Record<SessionState, PipTone> = {
  running: "working",
  waiting: "attention",
  paused: "idle",
  sleeping: "idle",
  finished: "done",
  failed: "error",
};

/** DESIGN.md 5.9 tinted badge with a leading dot; pulses while running. */
export const SessionStateChip = ({ state }: { state: SessionState }) => (
  <Badge variant={pipBadgeVariant[sessionPipTone[state]]}>
    <span
      aria-hidden="true"
      className={cn(
        "size-1.5 rounded-full bg-current",
        state === "running" && "motion-safe:animate-pulse"
      )}
    />
    {sessionStateLabel[state]}
  </Badge>
);

export const isHumanDriving = (
  driver: SessionDriver
): driver is Extract<SessionDriver, { kind: "human" }> =>
  driver.kind === "human";

/** "Fixer" (agent) or "Maya is driving" (human took over). */
export const DriverLabel = ({
  session,
  className,
}: {
  className?: string;
  session: MockSession;
}) => {
  const { driver } = session;
  const viewer = useViewer();
  if (isHumanDriving(driver)) {
    const you = isViewerId(driver.userId);
    const name = you ? viewer.name : driver.name;
    return (
      <span
        className={cn(
          "text-foreground inline-flex min-w-0 items-center gap-1.5 text-xs font-medium",
          className
        )}
      >
        <UserAvatar
          color={driver.color}
          image={you ? viewer.image : null}
          name={name}
          size={16}
        />
        <span className="truncate">{name.split(" ")[0]} is driving</span>
      </span>
    );
  }
  return (
    <span
      className={cn(
        "text-fg-3 inline-flex min-w-0 items-center gap-1.5 text-xs",
        className
      )}
    >
      <BotIcon
        aria-hidden="true"
        className="size-3 shrink-0"
        strokeWidth={1.8}
      />
      <span className="truncate">Agent driving</span>
    </span>
  );
};

export const isLive = (state: SessionState) =>
  state === "running" || state === "waiting" || state === "paused";

/** Adapts a /sessions mock row for the shared session sheet. */
export const toSessionSheetData = (
  session: MockSession,
  viewer: Viewer
): SessionSheetData => {
  const { driver } = session;
  const ended = session.state === "finished" || session.state === "failed";
  return {
    id: session.id,
    sessionId: session.id,
    agent: session.agent,
    harness: session.harness,
    role: session.role,
    model: session.model,
    cost: session.cost,
    repo: session.repo,
    sandbox: session.sandbox,
    thread: session.thread,
    transcript: session.transcript,
    live: session.state === "running",
    ended,
    canDrive: !ended,
    state: {
      label: sessionStateLabel[session.state],
      tone: sessionPipTone[session.state],
    },
    driver: isHumanDriving(driver)
      ? {
          kind: "human",
          self: isViewerId(driver.userId),
          name: isViewerId(driver.userId) ? viewer.name : driver.name,
          color: driver.color,
          image: isViewerId(driver.userId) ? viewer.image : null,
        }
      : { kind: "agent" },
  };
};
